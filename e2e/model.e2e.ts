import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { dropBytes, dropText, poseOf, setPose, switchEngine } from './helpers'

/**
 * 「追加 ▸ 3Dモデル」（KML の <Model>）。テスト用モデル（scripts/gen-test-models.mjs）は、北へ赤い腕・東へ緑の腕・上へ青い柱。
 * 真上（北が上）から撮った画面で、赤が原点の上、緑が右に出ることを、3 エンジン・GLB と COLLADA で確かめる
 */

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

const AT = { lng: 139.75, lat: 35.68 }
const DOC = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>M</name></Document></kml>'

test.use({ screenshot: 'only-on-failure' })

// 色を画素で確かめるため、基図などは出さない
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).__KMLEARTHPRO_LAYER_DEFAULTS__ = { eox: false, imagery: false, basemap: false, plateau: false, globalBuildings: false }
  })
})

const models = (page: Page) => page.evaluate(() => ((window as any).__kmlEarthPro.debug.models?.() ?? []) as { id: string; msl: number; geom: any }[])
const entries = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().entries.map((e: any) => ({ name: e.name, files: Object.keys(e.files ?? {}), doc: e.doc })))
const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const field = async (page: Page, label: string | RegExp, value: string) => {
  const f = dialog(page).getByLabel(label)
  await f.fill(value)
  await f.press('Enter')
}

/** 画面の赤・緑・青の画素の重心（原点の画面座標からの差。px）と画素数 */
async function arms(page: Page, engine: string) {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ({ shot, engine, at }) => {
      const access = (window as any).__kmlEarthPro.camera.getState().access[engine]
      const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0 && !c.classList.contains('map-starfield'))!
      const rect = canvas.getBoundingClientRect()
      const ground = (await access.groundHeight?.(at.lng, at.lat)) ?? 0
      const [ox, oy] = access.project(at.lng, at.lat, ground)
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const k = img.width / window.innerWidth
      const d = ctx.getImageData(0, 0, img.width, img.height).data
      const sum = { red: [0, 0, 0], green: [0, 0, 0], blue: [0, 0, 0] }
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const px = x / k - rect.left, py = y / k - rect.top
          if (px < 0 || py < 0 || px > rect.width || py > rect.height || Math.hypot(px - ox, py - oy) > 260) continue
          const i = (y * img.width + x) * 4
          const [R, G, B] = [d[i], d[i + 1], d[i + 2]]
          // Navara は色がくすむので、色相の優勢で判定する（helpers.ts と同じ）
          const key = R > G + 50 && R > B + 50 ? 'red' : G > R + 30 && G > B + 40 ? 'green' : B > R + 50 && B > G + 30 ? 'blue' : null
          if (!key) continue
          sum[key][0] += px - ox
          sum[key][1] += py - oy
          sum[key][2]++
        }
      }
      return Object.fromEntries(Object.entries(sum).map(([key, [x, y, n]]) => [key, { x: n ? x / n : 0, y: n ? y / n : 0, n }])) as Record<'red' | 'green' | 'blue', { x: number; y: number; n: number }>
    },
    { shot, engine, at: AT },
  )
}

/** 腕が、期待の向き（画面の上下左右）に出るまで待つ */
async function expectArms(page: Page, engine: string, red: [number, number], green: [number, number]) {
  await expect
    .poll(
      async () => {
        const a = await arms(page, engine)
        const ok = (p: { x: number; y: number; n: number }, [dx, dy]: [number, number]) => p.n > 100 && p.x * dx + p.y * dy > 30 && Math.abs(p.x * dy - p.y * dx) < 25
        return ok(a.red, red) && ok(a.green, green) ? 'ok' : JSON.stringify(a)
      },
      { timeout: 60_000, intervals: [1500] },
    )
    .toBe('ok')
}

async function open(page: Page, eng: (typeof ENGINES)[number]) {
  await page.goto('')
  await page.waitForTimeout(3000)
  if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
  await dropText(page, 'M.kml', DOC)
  await page.waitForTimeout(2000)
}

const lookDown = async (page: Page, engine: string) => {
  await setPose(page, engine, { lng: AT.lng, lat: AT.lat, height: 900, heading: 0, pitch: -90, roll: 0 })
  await page.waitForTimeout(5000)
}

async function addModel(page: Page, file: string) {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: '3Dモデル', exact: true }).click()
  await expect(dialog(page)).toContainText('新しい 3D モデル')
  await expect(dialog(page).getByRole('button', { name: 'OK' })).toBeDisabled()
  await dialog(page).getByTestId('model-files').setInputFiles(file)
  await field(page, '緯度', String(AT.lat))
  await field(page, '経度', String(AT.lng))
  await expect.poll(() => models(page).then((m) => m.map((x) => x.id)), { timeout: 60_000 }).toEqual(['draft'])
}

for (const eng of ENGINES) {
  for (const ext of ['glb', 'dae']) {
    test(`${eng.label}: 3Dモデル（.${ext}）を追加すると、北・東の腕が正しい向きに描かれる`, async ({ page }, info) => {
      test.setTimeout(300_000)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await open(page, eng)
      await lookDown(page, eng.id)
      await addModel(page, `fixtures/models/compass.${ext}`)
      await expect(dialog(page).getByRole('alert')).toHaveCount(0)
      await expectArms(page, eng.id, [0, -1], [1, 0]) // 赤 = 北（上）、緑 = 東（右）
      await page.screenshot({ path: info.outputPath('north.png') })

      await field(page, /heading/, '90') // 時計回りに 90°: 赤は右、緑は下
      await expectArms(page, eng.id, [1, 0], [0, 1])

      await dialog(page).getByRole('button', { name: 'OK' }).click()
      await expect.poll(() => models(page).then((m) => m.map((x) => x.geom.heading + ':' + (x.id !== 'draft'))), { timeout: 60_000 }).toEqual(['90:true'])
      await expectArms(page, eng.id, [1, 0], [0, 1])
      const saved = (await entries(page)).find((e: any) => e.name === 'M')!
      expect(saved.files).toEqual([`models/compass/compass.${ext}`])
      expect(errors).toEqual([])
    })
  }
}

test('MapLibre: 地図のクリックと方位ハンドルで位置合わせし、KMZ 保存 → 読み直しで同じモデルになる。チェックを外すと消える', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page, ENGINES[0])
  await lookDown(page, '2d-maplibre')
  await addModel(page, 'fixtures/models/compass.glb')

  // 地図のクリックで移動（右はダイアログがあるので、左上寄り）
  const area = (await page.locator('.map-area').boundingBox())!
  await page.mouse.click(area.x + area.width * 0.5 - 150, area.y + area.height * 0.5 - 80)
  await expect.poll(async () => (await models(page))[0]?.geom.coordinates[0], { timeout: 30_000 }).toBeLessThan(AT.lng - 2e-4)
  // 元に戻す
  await dialog(page).getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(async () => (await models(page))[0]?.geom.coordinates[0]).toBeCloseTo(AT.lng, 5)

  // 方位ハンドルを、原点の真右へ → heading ≒ 90
  await page.waitForTimeout(1000)
  const point = (await page.getByTestId('model-point').boundingBox())!
  const head = (await page.getByTestId('model-heading').boundingBox())!
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2)
  await page.mouse.down()
  await page.mouse.move(point.x + point.width / 2 + 100, point.y + point.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await models(page))[0]?.geom.heading, { timeout: 30_000 }).toBeGreaterThan(80)
  expect((await models(page))[0].geom.heading).toBeLessThan(100)
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  await expect(dialog(page)).toHaveCount(0)

  await page.locator('.kml-name').first().click({ button: 'right' })
  const downloading = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '場所をKMZ保存...' }).click()
  const bytes = readFileSync((await (await downloading).path())!)
  const before = (await models(page))[0].geom

  await page.reload()
  await page.waitForTimeout(3000)
  await dropBytes(page, 'M.kmz', bytes)
  await expect.poll(() => models(page).then((m) => m.length), { timeout: 60_000 }).toBe(1)
  expect((await models(page))[0].geom).toEqual(before)

  await page.locator('.kml-visible').first().uncheck()
  await expect.poll(() => models(page).then((m) => m.length)).toBe(0)
  expect(await poseOf(page, '2d-maplibre')).not.toBeNull()
})

for (const eng of ENGINES.slice(1)) {
  test(`${eng.label}: 高さのあるモデルのハンドルは、原点の高さに出て、ドラッグしても飛ばない`, async ({ page }) => {
    test.setTimeout(300_000)
    await open(page, eng)
    await setPose(page, eng.id, { lng: AT.lng, lat: AT.lat - 0.012, height: 1100, heading: 0, pitch: -30, roll: 0 })
    await page.waitForTimeout(5000)
    await addModel(page, 'fixtures/models/compass.glb')
    await dialog(page).getByLabel('高度モード').selectOption('absolute')
    await field(page, '高度（m）', '400')
    // 高度の変更が、描画に反映されるのを待つ
    await expect.poll(() => models(page).then((m) => (m[0] as any).ellipsoid), { timeout: 30_000 }).toBeGreaterThan(400)
    // ハンドルと、楕円体高（標高 400 m + ジオイド高）の点の投影との差（px）
    const gap = () =>
      page.evaluate(([engine]) => {
        const w = window as any
        const m = w.__kmlEarthPro.debug.models().find((x: any) => x.id === 'draft')
        const [lng, lat] = m.geom.coordinates
        const [x, y] = w.__kmlEarthPro.camera.getState().access[engine].project(lng, lat, m.ellipsoid)
        const area = document.querySelector('.map-area')!.getBoundingClientRect()
        const h = document.querySelector('[data-testid="model-point"]')!.getBoundingClientRect()
        return Math.hypot(h.x + h.width / 2 - area.x - x, h.y + h.height / 2 - area.y - y)
      }, [eng.id] as const)
    await expect.poll(gap, { timeout: 30_000 }).toBeLessThan(3)

    const box = (await page.getByTestId('model-point').boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 60, from.y, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => models(page).then((m) => m[0].geom.coordinates[0]), { timeout: 30_000 }).toBeLessThan(AT.lng - 1e-4)
    await page.waitForTimeout(3000)
    const after = (await page.getByTestId('model-point').boundingBox())!
    // 横へ 60 px 動かしたら、ハンドルもほぼその位置にある（高さの分だけ奥や手前へ飛ばない）
    expect(Math.abs(after.x + after.width / 2 - (from.x - 60))).toBeLessThan(20)
    expect(Math.abs(after.y + after.height / 2 - from.y)).toBeLessThan(20)
  })
}
