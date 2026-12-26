import { expect, test } from './fixtures'
import { readFileSync } from 'node:fs'
import { dropText, poseOf, setPose, settle } from './helpers'

/** 地形（MapLibre の DEM）の読み込み前にエンジンを切り替えても、地表の高さとジオイド高を含めたカメラが引き継がれる */
test('地形の読み込み前に CesiumJS へ切り替えても、高さがずれない', async ({ page }) => {
  // MapLibre の地形タイルを遅らせる（切替の時点で未読み込みにする）
  await page.route('https://tiles.mapterhorn.com/**/*.webp', async (route) => {
    await new Promise((r) => setTimeout(r, 8000))
    await route.continue().catch(() => {})
  })
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get())
  const before = await poseOf(page, '2d-maplibre')
  await page.getByText('CesiumJS', { exact: false }).first().click()
  // 期待値: 地表の楕円体高（DEM を直接読む）+ 中心までの距離。初期表示は真下向きなので、そのまま足せる
  const expected = await page.evaluate(async (p) => {
    const geoid = await import('/KMLEarthPro/src/adapters/geoid.ts' as string)
    return { ground: (await geoid.terrainHeight(p.lng, p.lat)) as number, n: (await geoid.geoidHeight(p.lng, p.lat)) as number }
  }, before)
  expect(expected.n, '東京付近のジオイド高').toBeGreaterThan(30)
  await expect
    .poll(async () => (await poseOf(page, '3d-cesium'))?.height ?? 0, { timeout: 60_000, intervals: [1000] })
    .toBeGreaterThan(0)
  await page.waitForTimeout(5000)
  const after = await poseOf(page, '3d-cesium')
  console.log('before', before.height, 'after', after.height, expected)
  // 読み込み前の高さは、地表を 0 m としたもの。引き継ぎ後は、地表の楕円体高の分だけ高くなる
  expect(Math.abs(after.height - before.height - expected.ground)).toBeLessThan(2)
})

/** CesiumJS の地形の読み込みが遅くても、開いた後に読み込んだ KML の視点（自動で飛ぶ）は、地表の高さを含む */
test('CesiumJS の地形の読み込みが遅くても、KML の視点が地表の高さの分だけ低くならない', async ({ page }) => {
  await page.route('https://terrain.reearth.land/cesium-mesh/**/layer.json', async (route) => {
    await new Promise((r) => setTimeout(r, 6000))
    await route.continue().catch(() => {})
  })
  await page.goto('./')
  await page.locator('.map-view').waitFor()
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.waitForFunction(() => (window as any).__kmlEarthPro.camera.getState().access['3d-cesium'])
  await dropText(page, 'quad.kml', readFileSync('fixtures/kml/gx/01-groundoverlay-latlonquad.kml', 'utf8'))
  await page.waitForTimeout(15_000) // 地形の読み込みと、自動で飛ぶアニメーション（3 秒）の後
  const after = await poseOf(page, '3d-cesium')
  expect(after.lng).toBeCloseTo(139.763, 3)
  // 視点までの距離（約 616 m）+ 地表の楕円体高（約 40 m）
  expect(Math.abs(after.height - 656)).toBeLessThan(5)
})

// KML の視点（quad の位置）から離れた所へ動かしてから切り替える
for (const [id, label] of [['3d-cesium', 'CesiumJS'], ['3d-navara', 'Navara 3D']]) {
  test(`${label} を初めて開いても、読み込み済みの KML へ飛ばず、引き継いだカメラを保つ。開いた後に読み込んだ KML へは飛ぶ`, async ({ page }) => {
    const kml = readFileSync('fixtures/kml/gx/01-groundoverlay-latlonquad.kml', 'utf8')
    await page.goto('./')
    await page.locator('.map-view').waitFor()
    await dropText(page, 'quad.kml', kml)
    await settle(page, '2d-maplibre')
    const moved = { lng: 139.70, lat: 35.66, height: 3000, heading: 30, pitch: -60, roll: 0 }
    await setPose(page, '2d-maplibre', moved)
    await settle(page, '2d-maplibre')
    const before = await poseOf(page, '2d-maplibre')
    await page.getByText(label, { exact: false }).first().click()
    await page.waitForTimeout(15_000) // 初期化・KML の描画と、飛ぶ場合のアニメーションの後
    const after = await poseOf(page, id)
    expect(Math.abs(after.lng - before.lng)).toBeLessThan(1e-3)
    expect(Math.abs(after.lat - before.lat)).toBeLessThan(1e-3)
    expect(Math.abs(after.height - before.height) / before.height).toBeLessThan(0.01)
    expect(Math.abs(after.heading - before.heading)).toBeLessThan(1)
    // 開いた後に読み込んだ KML（別の場所）へは、今まで通り飛ぶ
    await dropText(page, 'far.kml', '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><LookAt><longitude>135.5</longitude><latitude>34.7</latitude><range>2000</range></LookAt><Point><coordinates>135.5,34.7</coordinates></Point></Placemark></kml>')
    await expect.poll(async () => Math.abs(((await poseOf(page, id))?.lng ?? 0) - 135.5), { timeout: 30_000, intervals: [1000] }).toBeLessThan(0.05)
  })
}
