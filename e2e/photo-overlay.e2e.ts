import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { countOverlayPixels, dropText, poseOf, settle, setPose } from './helpers'

/**
 * PhotoOverlay: 地図に、位置のマーカーが出て（3 エンジン）、クリックすると、写真の視点へ飛び、写真ビューアーが開く。
 * 矩形は、視体積の縦横比で重ねて表示。球（全周）は、WebGL で、ドラッグで見回せる。
 * 見た目は、3 色（赤・青・緑）の画像の画素で確かめる（fixtures/kml/valid/15-photooverlay.kml）
 */
const FIXTURE = readFileSync('fixtures/kml/valid/15-photooverlay.kml', 'utf8')
const RECT = { lng: 139.701, lat: 35.691 } // 矩形の写真の位置（Point）

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

const viewer = (page: Page) => page.getByTestId('photo-viewer')

/** 閉じたあと・読み込んだあと: 地点を真上から見下ろし、地点のマーカーが、地図の中央に来る */
async function expectLookingDown(page: Page, engine: string, point: { lng: number; lat: number } = RECT) {
  const offCenter = async () => {
    const pose = await poseOf(page, engine)
    const pt = await markerAt(page, engine, point)
    const r = await page.locator('.map-area').boundingBox()
    // 高度も見る（移動前の、地球全体の表示でも、地点が中央の近くに来ることがある）
    if (!pose || !pt || !r || Math.abs(pose.pitch + 90) > 3 || pose.height > 2000) return 9999
    return Math.hypot(pt.x - (r.x + r.width / 2), pt.y - (r.y + r.height / 2))
  }
  await expect.poll(offCenter, { timeout: 40_000, intervals: [1000], message: '地点を真上から中央に' }).toBeLessThan(30)
  await settle(page, engine)
}

/** CesiumJS の、選択の強調（kmlPath を持つ GeoJSON の地物）の、円とピンの数 */
const highlightMarks = (page: Page) =>
  page.evaluate(() => {
    const v = (window as any).__kmlEarthPro.debug['cesium-viewer']()
    const es = Array.from({ length: v.dataSources.length }, (_, i) => v.dataSources.get(i).entities.values)
      .flat()
      .filter((e: any) => e.properties?.hasProperty('kmlPath'))
    return { rings: es.filter((e: any) => e.point).length, pins: es.filter((e: any) => e.billboard).length }
  })

async function load(page: Page) {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'photos.kml', FIXTURE)
  await page.waitForTimeout(4000)
}

/** 地図のマーカー（写真の位置）の画面座標（ページ座標）。エンジンの project で求める */
const markerAt = (page: Page, engine: string, p: { lng: number; lat: number }) =>
  page.evaluate(
    async ([e, lng, lat]) => {
      const a = (window as any).__kmlEarthPro.camera.getState().access[e]
      const xy = a.project(lng, lat, 0)
      const r = document.querySelector('.map-area')!.getBoundingClientRect()
      return xy ? { x: r.left + xy[0], y: r.top + xy[1] } : null
    },
    [engine, p.lng, p.lat] as const,
  )

for (const eng of ENGINES) {
  test(`${eng.label}: 写真のマーカーをクリックすると、写真の視点へ飛び、ビューアーが開く。閉じる・Esc・もう一度クリックで開き直せる`, async ({ page }) => {
    test.setTimeout(300_000)
    await load(page)
    if (eng.id !== '2d-maplibre') {
      await page.getByText(eng.label, { exact: false }).first().click()
      await page.waitForTimeout(7000)
    }
    // 真上から、2 枚の写真の位置が見える所へ
    await setPose(page, eng.id, { lng: 139.7055, lat: 35.6905, height: 2500, heading: 0, pitch: -90, roll: 0 })
    await page.waitForTimeout(5000)
    await expect(viewer(page)).toHaveCount(0)
    let pt: { x: number; y: number } | null = null
    await expect.poll(async () => ((pt = await markerAt(page, eng.id, RECT)), !!pt), { timeout: 60_000, intervals: [1500] }).toBe(true)
    await page.mouse.click(pt!.x, pt!.y)
    await expect(viewer(page)).toBeVisible({ timeout: 20_000 })
    await expect(viewer(page)).toHaveAttribute('data-shape', 'rectangle')
    // 視点の移動中は透明。着いたら現れる（現れた時点で、写真の視点にいる）
    await expect(viewer(page)).toHaveAttribute('data-phase', 'flying')
    await expect(viewer(page)).toHaveCSS('opacity', '0')
    await expect(viewer(page)).toHaveAttribute('data-phase', 'shown', { timeout: 30_000 })
    const landed = (await poseOf(page, eng.id))!
    expect(Math.abs(((landed.heading - 30 + 540) % 360) - 180), '現れた時点で、写真の向き').toBeLessThan(8)
    await expect(viewer(page)).toHaveCSS('opacity', '1')
    // 写真が読み込まれ、視体積（±30° × ±20°）の縦横比で出る
    const img = page.getByTestId('photo-image')
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    const b = (await img.boundingBox())!
    expect(b.width / b.height, '縦横比 = tan30 / tan20').toBeCloseTo(Math.tan((30 * Math.PI) / 180) / Math.tan((20 * Math.PI) / 180), 1)
    await settle(page, eng.id) // 飛行（アニメーション）が終わるまで待つ。途中で姿勢を置くと、飛行が上書きする
    // 濃さのスライダー
    await page.getByLabel('写真の濃さ').fill('0.5')
    await expect(img).toHaveCSS('opacity', '0.5')
    // 閉じる → もう一度クリックで開き直す → Esc で閉じる
    await viewer(page).getByRole('button', { name: '閉じる' }).click()
    await expect(viewer(page)).toHaveCount(0)
    await expectLookingDown(page, eng.id)
    // 離れた所へ移してから、もう一度クリックする
    await setPose(page, eng.id, { lng: 139.7055, lat: 35.6905, height: 2500, heading: 0, pitch: -90, roll: 0 })
    await page.waitForTimeout(4000)
    pt = await markerAt(page, eng.id, RECT)
    await page.mouse.click(pt!.x, pt!.y)
    await expect(viewer(page)).toBeVisible({ timeout: 20_000 })
    await expect(viewer(page)).toHaveAttribute('data-phase', 'shown', { timeout: 30_000 })
    await page.keyboard.press('Escape')
    await expect(viewer(page)).toHaveCount(0)
    await expectLookingDown(page, eng.id)
  })
}

test('球（全周）の写真: WebGL で、ドラッグで見回せ、ホイールで拡大縮小できる。写真の中心（赤と青の境）が、最初に見える', async ({ page }) => {
  test.setTimeout(240_000)
  await load(page)
  // 2 枚目（球）を選ぶ（マーカーの位置は、ほかの写真と離れているので、選択をストアから行う）
  await page.evaluate(() => {
    const s = (window as any).__kmlEarthPro.debug['kml-store']()
    s.select({ id: s.entries[0].id, path: [1] })
  })
  await expect(viewer(page)).toBeVisible({ timeout: 20_000 })
  await expect(viewer(page)).toHaveAttribute('data-shape', 'sphere')
  await expect(viewer(page)).toHaveAttribute('data-phase', 'shown', { timeout: 30_000 })
  const canvas = page.getByTestId('photo-pano')
  await expect(canvas).toBeVisible()
  const st = () => page.evaluate(() => (window as any).__kmlEarthPro.debug['photo-viewer']())
  await expect.poll(async () => (await st())?.shape).toBe('sphere')
  expect(await st()).toMatchObject({ yaw: 0, pitch: 0, fov: 70 })
  await page.waitForTimeout(800)
  // 中心 = 画像の中心 = 赤（左半分）と青（右半分）の境。左右に、同じくらい見える
  let px = await countOverlayPixels(page)
  expect(px.red, '左は赤').toBeGreaterThan(20_000)
  expect(px.blue, '右は青').toBeGreaterThan(20_000)
  expect(px.red / px.blue).toBeGreaterThan(0.6)
  expect(px.red / px.blue).toBeLessThan(1.7)
  // 左へドラッグ → 右（方位が増える側）が見える。数回で、青の領域へ
  const box = (await canvas.boundingBox())!
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(cx + 300, cy)
    await page.mouse.down()
    await page.mouse.move(cx - 300, cy, { steps: 8 })
    await page.mouse.up()
  }
  const after = await st()
  expect(after.yaw, '右（正の方位）へ、約 110° 回った（青の領域 = 方位 56〜162°）').toBeGreaterThan(85)
  expect(after.yaw).toBeLessThan(150)
  await page.waitForTimeout(500)
  px = await countOverlayPixels(page)
  expect(px.blue, '青が見える').toBeGreaterThan(100_000)
  expect(px.red, '赤は、もう見えない').toBeLessThan(2_000)
  // ホイール: 視野が変わる（奥へ回す = 拡大 = fov が減る）
  const fov0 = (await st()).fov
  await page.mouse.move(cx, cy)
  await page.mouse.wheel(0, -300)
  await expect.poll(async () => (await st()).fov).toBeLessThan(fov0)
  // Esc で閉じる
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
})

test('CesiumJS: 地点のアイコン画像が読めないときは、丸を出す', async ({ page }) => {
  test.setTimeout(240_000)
  await page.route('https://example.invalid/**', (r) => r.abort())
  await page.goto('/')
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.waitForTimeout(7000)
  await page.evaluate(() => {
    const kml = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><PhotoOverlay><name>p</name><Style><IconStyle><Icon><href>https://example.invalid/i.png</href></Icon></IconStyle></Style><Point><coordinates>139.7,35.69</coordinates></Point></PhotoOverlay></kml>'
    const dt = new DataTransfer()
    dt.items.add(new File([kml], 'p.kml'))
    document.querySelector('.cesium-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  // 画面の中央付近に、黄色い丸が描かれている
  await page.waitForTimeout(3000)
  await setPose(page, '3d-cesium', { lng: 139.7, lat: 35.69, height: 800, heading: 0, pitch: -90, roll: 0 })
  await expect.poll(async () => (await countOverlayPixels(page)).yellow, { timeout: 30_000, intervals: [1000] }).toBeGreaterThan(40)
})

// Issue #65: 読み込み直後は、写真の Camera（水平向き）ではなく、撮影地点を真上から見る
for (const eng of ENGINES) {
  test(`${eng.label}: 読み込むと撮影地点が画面の中央に来て、クリックすると撮影地点へ近づいてから写真が出る`, async ({ page }) => {
    test.setTimeout(300_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') {
      await page.getByText(eng.label, { exact: false }).first().click()
      await page.waitForTimeout(7000)
    }
    const kml = readFileSync('sampledata/PhotoOverlay/sphere/gigapan_76564.kml', 'utf8')
    await page.evaluate((t) => {
      const dt = new DataTransfer()
      dt.items.add(new File([t], 'g.kml'))
      document.querySelector('.map-view, .navara-view, .cesium-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, kml)
    const point = { lng: 141.932421, lat: 39.35353 }
    await expectLookingDown(page, eng.id, point)
    await expect(viewer(page)).toHaveCount(0)
    // マーカーをクリック → 写真が現れた時点で、撮影地点に近づいている。
    // Navara・CesiumJS は、撮影地点の地上の目線（Camera は水平向き・地上 6 m）。MapLibre は、真上から見たまま近づく
    const before = (await poseOf(page, eng.id))!
    const pt = (await markerAt(page, eng.id, point))!
    await page.mouse.click(pt.x, pt.y)
    const away = (p: { lng: number; lat: number }) => Math.hypot((p.lng - point.lng) * 111_320 * Math.cos((point.lat * Math.PI) / 180), (p.lat - point.lat) * 110_540)
    let farthest = 0
    let tilted = 0
    await expect
      .poll(
        async () => {
          const p = (await poseOf(page, eng.id))!
          farthest = Math.max(farthest, away(p))
          tilted = Math.max(tilted, Math.abs(p.pitch + 90))
          return viewer(page).getAttribute('data-phase')
        },
        { timeout: 30_000, intervals: [100] },
      )
      .toBe('shown')
    const pose = (await poseOf(page, eng.id))!
    expect(away(pose), '撮影地点からの水平距離（m）').toBeLessThan(50)
    if (eng.id === '2d-maplibre') {
      expect(farthest, '移動の途中も、地点の真上にいる（m）').toBeLessThan(10)
      expect(tilted, '移動の途中も、直下視のまま（度）').toBeLessThan(3)
      expect(pose.height, '近づいている（m）').toBeLessThan(before.height - 200)
    } else expect(pose.height, 'カメラの高さ（m）').toBeLessThan(150)
    // CesiumJS: 選択中の地点の強調は、ピンではなく円（Issue #68）
    if (eng.id === '3d-cesium') expect(await highlightMarks(page)).toEqual({ rings: 1, pins: 0 })
    await viewer(page).getByRole('button', { name: '閉じる' }).click()
    await expectLookingDown(page, eng.id, point)
  })
}

// Issue #68: CesiumJS の、選択中の点の強調は、他のエンジンと同じ円。円が重なっても、目印をもう一度クリックできる
test('CesiumJS: 選択した目印は円で強調し、もう一度クリックしても選択が続く', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.waitForTimeout(7000)
  await dropText(page, 'p.kml', '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>p</name><Point><coordinates>139.701,35.691,0</coordinates></Point></Placemark></kml>')
  await page.waitForTimeout(6000)
  await setPose(page, '3d-cesium', { lng: 139.701, lat: 35.691, height: 2500, heading: 0, pitch: -90, roll: 0 })
  await page.waitForTimeout(5000)
  const selection = () => page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().selection?.path.join('/') ?? null)
  const click = async () => {
    const pt = (await markerAt(page, '3d-cesium', { lng: 139.701, lat: 35.691 }))!
    await page.mouse.click(pt.x, pt.y)
    await page.waitForTimeout(2000)
  }
  await click()
  expect(await selection()).not.toBeNull()
  await expect.poll(() => highlightMarks(page)).toEqual({ rings: 1, pins: 0 })
  const first = await selection()
  await click()
  expect(await selection()).toBe(first)
  await expect.poll(() => highlightMarks(page)).toEqual({ rings: 1, pins: 0 })
})
