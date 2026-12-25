import { test as plain, type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, setPose, switchEngine } from './helpers'

/**
 * レイヤパネル: 見出し「レイヤ」・既定（EOxCloudless 2025 と地形だけオン）・EOx のオン/オフ（3 エンジン）・
 * 地形のオン/オフ（3 次元の標高と、標高の取得が 0 m になること）・高度つき KML が地形の切り替えで描き直されること。
 * 既定の確認だけは、E2E 用の既定の上書き（fixtures.ts）なしで行う
 */
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

const debug = (page: Page, key: string) => page.evaluate((k) => (window as any).__kmlEarthPro.debug?.[k]?.(), key)
const box = (page: Page, name: string | RegExp) => page.getByRole('checkbox', { name })
/** 地表の標高。MapLibre は groundHeight が常に 0（project が高さを使わない）ので、地図の queryTerrainElevation（地形オフなら null → 0） */
const groundAt = (page: Page, id: string, lng: number, lat: number) =>
  page.evaluate(
    ([e, x, y]) => {
      const dbg = (window as any).__kmlEarthPro
      if (e === '2d-maplibre') return dbg.debug['maplibre-map']().queryTerrainElevation([x, y]) ?? 0
      return dbg.camera.getState().access[e as string].groundHeight(x, y)
    },
    [id, lng, lat] as const,
  ) as Promise<number>

/** MapLibre の地図が読み込まれ、debug の窓口が登録されるまで待つ（外部のスタイル・タイルの読み込みが遅いと、3 秒では足りない） */
const waitForMapLibre = (page: Page) => expect.poll(async () => !!(await debug(page, 'maplibre-map')), { timeout: 90_000, intervals: [1000] }).toBe(true)

/** EOx の表示状態（エンジンごとの debug フック） */
const eoxShown = async (page: Page, id: string) =>
  id === '2d-maplibre' ? (await debug(page, 'maplibre')).eox === 'visible' : id === '3d-navara' ? await debug(page, 'navara-eox') : await debug(page, 'cesium-eox')

plain('既定: 見出しは「レイヤ」。EOxCloudless 2025 と地形だけオン、OpenFreeMap・PLATEAU・建物はオフ。MapLibre は EOx だけが見える', async ({ page }) => {
  plain.setTimeout(120_000)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'レイヤ', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'レイヤー' })).toHaveCount(0)
  await expect(box(page, /EOxCloudless 2025/)).toBeChecked()
  await expect(box(page, /地形/)).toBeChecked()
  await expect(box(page, /OpenFreeMap/)).not.toBeChecked()
  await expect(box(page, /PLATEAU/)).not.toBeChecked()
  await expect(box(page, /建物（全世界）/)).not.toBeChecked()
  // 並び: 上から PLATEAU・建物（全世界）・OpenFreeMap・EOxCloudless 2025・地形（下から 地形・EOx・OpenFreeMap・建物・PLATEAU の重なり）
  await expect(page.locator('.layer-list > li label')).toHaveText([/PLATEAU 建築物/, /建物（全世界）/, /OpenFreeMap/, /Mapterhorn Imagery/, /EOxCloudless 2025/, /地形/])
  // 補足情報は、ⓘ を押すまで出ない
  const note = page.locator('.layer-note', { hasText: 'CC BY-NC-SA 4.0' })
  await expect(note).toBeHidden()
  await page.getByRole('button', { name: 'EOxCloudless 2025 の情報' }).click()
  await expect(note).toBeVisible()
  await page.getByRole('button', { name: 'EOxCloudless 2025 の情報' }).click()
  await expect(note).toBeHidden()
  // MapLibre の背景（地球の外側）は黒 #000000。その後ろに、星の canvas が敷かれる
  expect(await page.locator('.map-view-canvas').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(0, 0, 0)')
  await expect(page.locator('.map-starfield')).toHaveCount(1)
  await expect.poll(async () => (await debug(page, 'maplibre'))?.eox, { timeout: 60_000 }).toBe('visible')
  const ml = await debug(page, 'maplibre')
  expect(ml.base.every((v: string) => v === 'none')).toBe(true) // OpenFreeMap のレイヤは、すべて隠れている
  expect(ml.terrain).toBe(true)
  expect(ml.hillshade).toBe('visible')
  // 建物（全世界）をオンにすると、OpenFreeMap がオフのままでも、MapLibre の 3 次元の建物（building・building-3d）だけが出る
  await box(page, /建物（全世界）/).check()
  await expect.poll(async () => (await debug(page, 'maplibre')).buildings.every((v: string) => v === 'visible')).toBe(true)
  const withBuildings = await debug(page, 'maplibre')
  expect(withBuildings.base.filter((v: string) => v === 'visible')).toHaveLength(withBuildings.buildings.length)
  await box(page, /建物（全世界）/).uncheck()
  await expect.poll(async () => (await debug(page, 'maplibre')).base.every((v: string) => v === 'none')).toBe(true)
})

for (const eng of ENGINES) {
  test(`${eng.label}: EOxCloudless 2025 のチェックで、画像が隠れ・戻る`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    else await waitForMapLibre(page)
    await expect.poll(() => eoxShown(page, eng.id), { timeout: 60_000 }).toBe(false) // 従来の既定（fixtures）では、オフ
    await box(page, /EOxCloudless 2025/).check()
    await expect.poll(() => eoxShown(page, eng.id)).toBe(true)
    await box(page, /EOxCloudless 2025/).uncheck()
    await expect.poll(() => eoxShown(page, eng.id)).toBe(false)
    await box(page, /EOxCloudless 2025/).check()
    await expect.poll(() => eoxShown(page, eng.id)).toBe(true)
  })

  test(`${eng.label}: 地形のチェックで、標高の取得が 0 m になり、戻すと元の値`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    else await waitForMapLibre(page)
    await setPose(page, eng.id, { lng: 138.73, lat: 35.36, height: 30000, heading: 0, pitch: -89.9 })
    // 富士山の山頂付近（標高 3,700 m 級）。地形が読み込まれるのを待つ
    await expect.poll(() => groundAt(page, eng.id, 138.7278, 35.3606), { timeout: 90_000 }).toBeGreaterThan(2500)
    const on = await groundAt(page, eng.id, 138.7278, 35.3606)
    if (eng.id === '2d-maplibre') {
      expect((await debug(page, 'maplibre')).terrain).toBe(true)
    }
    await box(page, /地形/).uncheck()
    await expect.poll(async () => Math.abs(await groundAt(page, eng.id, 138.7278, 35.3606)), { timeout: 30_000 }).toBeLessThan(1)
    if (eng.id === '2d-maplibre') {
      const ml = await debug(page, 'maplibre')
      expect(ml.terrain).toBe(false)
      expect(ml.hillshade).toBe('none')
    }
    if (eng.id === '3d-cesium') {
      // 楕円体の地形プロバイダーに差し替わる（地球の表面の高さが 0 m）
      await expect
        .poll(() => page.evaluate(() => (window as any).__kmlEarthPro.debug['cesium-viewer']().scene.terrainProvider.constructor.name), { timeout: 30_000 })
        .toBe('EllipsoidTerrainProvider')
    }
    await box(page, /地形/).check()
    await expect.poll(() => groundAt(page, eng.id, 138.7278, 35.3606), { timeout: 60_000 }).toBeGreaterThan(on - 200)
  })
}

// ---- 高度つきの KML は、地形の切り替えで描き直され、見えている地球（平ら／標高つき）に合わせて高さが変わる ----
const POLY = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>H</name><LookAt><longitude>138.79</longitude><latitude>35.35</latitude><range>9000</range></LookAt>
<Placemark><name>p</name><Style><PolyStyle><color>ff0000ff</color></PolyStyle></Style><Polygon><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>138.78,35.34,300 138.80,35.34,300 138.80,35.36,300 138.78,35.36,300 138.78,35.34,300</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`

for (const eng of [
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const) {
  test(`${eng.label}: 地形をオフにすると、地表からの高さの面も平らな地球に合わせて描き直される（視点は動かない）`, async ({ page }) => {
    test.setTimeout(300_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'H.kml', POLY)
    await page.waitForTimeout(12_000)
    await setPose(page, eng.id, { lng: 138.79, lat: 35.2, height: 14000, heading: 0, pitch: -50 })
    await page.waitForTimeout(9000)
    // 赤い面の画素の重心 y と、期待する位置（面の中心を、標高 h + 300 m で project した y）
    const measure = async () => {
      const shot = (await page.screenshot()).toString('base64')
      return page.evaluate(
        async ([shot, id]) => {
          const a = (window as any).__kmlEarthPro.camera.getState().access[id as string]
          const rect = document.querySelector('.map-area')!.getBoundingClientRect()
          const img = new Image()
          img.src = 'data:image/png;base64,' + shot
          await img.decode()
          const c = document.createElement('canvas')
          c.width = img.width
          c.height = img.height
          const g = c.getContext('2d')!
          g.drawImage(img, 0, 0)
          const k = img.width / window.innerWidth
          const d = g.getImageData(Math.round(rect.left * k), Math.round(rect.top * k), Math.round(rect.width * k), Math.round(rect.height * k)).data
          const w = Math.round(rect.width * k)
          let sum = 0
          let n = 0
          for (let i = 0; i < d.length; i += 4) if (d[i] > 170 && d[i + 1] < 120 && d[i + 2] < 120) {
            sum += Math.floor(i / 4 / w) / k
            n++
          }
          const h = await a.groundHeight(138.79, 35.35)
          const p = a.project(138.79, 35.35, h + 300)
          return { y: n > 200 ? sum / n : null, expect: p ? p[1] : null, ground: h }
        },
        [shot, eng.id] as const,
      )
    }
    const poseBefore = await page.evaluate((id) => (window as any).__kmlEarthPro.camera.getState().access[id].get(), eng.id)
    const on = await measure()
    expect(on.y, '地形オンで、面が描かれている').not.toBeNull()
    expect(on.ground).toBeGreaterThan(300)
    await box(page, /地形/).uncheck()
    await page.waitForTimeout(12_000)
    const off = await measure()
    expect(off.y, '地形オフで、面が描き直されている').not.toBeNull()
    expect(Math.abs(off.ground)).toBeLessThan(1)
    // どちらの状態でも、面は「その地点の地表（標高 or 0 m）+ 300 m」の位置に描かれる
    expect(Math.abs(on.y! - on.expect!)).toBeLessThan(40)
    expect(Math.abs(off.y! - off.expect!)).toBeLessThan(40)
    // 描き直しで、視点は動かない
    const poseAfter = await page.evaluate((id) => (window as any).__kmlEarthPro.camera.getState().access[id].get(), eng.id)
    expect(Math.abs(poseAfter.lat - poseBefore.lat)).toBeLessThan(0.01)
    expect(Math.abs(poseAfter.height - poseBefore.height)).toBeLessThan(500)
  })
}

// Mapterhorn Imagery: 既定はオフ。オンでタイルを読み、オフで隠れる
for (const eng of [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
]) {
  plain(`${eng.label}: Mapterhorn Imagery は既定でオフ。オンにするとタイルを読み、オフで隠れる`, async ({ page }, info) => {
    const loaded: string[] = []
    const requested: string[] = []
    page.context().on('request', (r) => { if (r.url().includes('tiles.mapterhorn.com/imagery/')) requested.push(r.url()) })
    page.context().on('response', (r) => { if (r.url().includes('tiles.mapterhorn.com/imagery/') && r.status() === 200) loaded.push(r.url()) })
    const shown = async () =>
      eng.id === '2d-maplibre' ? (await debug(page, 'maplibre'))?.imagery === 'visible' : await debug(page, eng.id === '3d-navara' ? 'navara-imagery-mapterhorn' : 'cesium-imagery-mapterhorn')
    await page.goto('')
    await page.getByRole('button', { name: new RegExp(eng.label) }).click()
    await expect.poll(async () => (await shown()) === false, { timeout: 90_000 }).toBe(true)
    await page.waitForTimeout(5000)
    // Navara は、非表示のレイヤーでも最初の低ズーム（z0・z1 の 5 枚）を読む。ほかの 2 エンジンは読まない
    expect(requested.length, 'オフの間はタイルをほとんど取りに行かない').toBeLessThanOrEqual(eng.id === '3d-navara' ? 5 : 0)
    await box(page, /Mapterhorn Imagery/).check()
    await expect.poll(shown).toBe(true)
    await expect.poll(() => loaded.length, { timeout: 60_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(8000)
    await page.screenshot({ path: info.outputPath('imagery.png') })
    await box(page, /Mapterhorn Imagery/).uncheck()
    await expect.poll(shown).toBe(false)
  })
}
