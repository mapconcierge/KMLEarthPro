import { expect, test } from './fixtures'
import { poseOf } from './helpers'

/**
 * 観光ツアー: 国 ▸ 都市の一覧から飛ぶと、南側から北を見たあと、北側へ回り込んで南を見る。
 * ステータスバーはカメラの位置を追い、LookAt を 1 回のクリックでコピーできる。3 エンジン共通
 */
const ENGINES = [
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const
// メキシコシティは標高が高い（約 2,240 m）。注視点の高さを足していないと、画面の中心からずれる
const CITY = { country: 'メキシコ', name: 'メキシコシティ', lng: -99.1332, lat: 19.4326 }

for (const engine of ENGINES) {
  test(`${engine.label}: 2 つの視点・カメラ座標・LookAt のコピー`, async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('')
    await page.getByRole('button', { name: new RegExp(engine.label) }).click()
    await page.getByRole('button', { name: '観光ツアー' }).click()
    await page.getByRole('button', { name: new RegExp(`${CITY.country}\\s*1`) }).click()
    const city = page.getByRole('button', { name: CITY.name, exact: true })
    await expect(city).toBeEnabled({ timeout: 90_000 })
    await page.waitForTimeout(5000)

    await city.click()
    // 南側: 北向きで、カメラは注視点の南
    await page.waitForTimeout(6000)
    const south = (await poseOf(page, engine.id))!
    expect(Math.abs(((south.heading + 180) % 360) - 180)).toBeLessThan(1)
    expect(south.lat).toBeLessThan(CITY.lat)
    await page.screenshot({ path: info.outputPath('south.png') })

    // 北側: 南向き
    await expect.poll(async () => Math.abs((await poseOf(page, engine.id))!.heading - 180), { timeout: 30_000 }).toBeLessThan(1)
    await page.waitForTimeout(3000)
    const north = (await poseOf(page, engine.id))!
    expect(north.lat).toBeGreaterThan(CITY.lat)
    expect(Math.abs(north.lng - CITY.lng)).toBeLessThan(0.002)
    await page.screenshot({ path: info.outputPath('north.png') })

    // カメラ座標の表示は、いまのカメラと一致する
    await expect(page.getByTestId('camera-latlon')).toHaveText(`Lat,Lon(°): ${north.lat.toFixed(6)},${north.lng.toFixed(6)}`)
    await expect(page.getByTestId('camera-msl')).toHaveText(/標高: -?[\d,]+\.\d m（EGM2008 N=-?\d+\.\d m）/, { timeout: 30_000 })

    // LookAt: 注視点は画面の中心（都市の座標の近く）。標高と距離が地表に合う
    await page.getByRole('button', { name: 'LookAt コピー' }).click()
    await expect(page.getByRole('button', { name: 'コピーしました' })).toBeVisible({ timeout: 15_000 })
    const text = await page.evaluate(() => navigator.clipboard.readText())
    console.log(engine.id, text, await page.getByTestId('camera-msl').textContent(), await page.getByTestId('camera-height').textContent())
    const value = (tag: string) => Number(text.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))![1])
    expect(text).toMatch(/^<LookAt><longitude>.*<\/altitudeMode><\/LookAt>$/)
    expect(Math.abs(value('longitude') - CITY.lng)).toBeLessThan(0.003)
    expect(Math.abs(value('latitude') - CITY.lat)).toBeLessThan(0.003)
    expect(Math.abs(value('heading') - 180)).toBeLessThan(2)
    expect(Math.abs(value('tilt') - 55)).toBeLessThan(3)
    expect(value('altitude')).toBeGreaterThan(2100)
    expect(value('altitude')).toBeLessThan(2400)
    // 北側は、南側（約 2615 m）の半分の距離
    expect(Math.abs(value('range') - 1308) / 1308).toBeLessThan(0.1)
  })
}

// ミラノ（北側へ回らないという報告があった）と、富士山（地表が高く、急な地形）
for (const engine of ENGINES) {
  for (const spot of [{ country: 'イタリア', name: 'ミラノ', lat: 45.464 }, { country: '日本', name: '富士山', lat: 35.362806 }]) {
    test(`${engine.label}: ${spot.name}は、サイドバーを回しても北側の視点まで行く`, async ({ page }, info) => {
      await page.goto('')
      await page.getByRole('button', { name: new RegExp(engine.label) }).click()
      await page.getByRole('button', { name: '観光ツアー' }).click()
      await page.getByRole('button', { name: new RegExp(`${spot.country}\\s*\\d`) }).click()
      const button = page.getByRole('button', { name: spot.name, exact: true })
      await expect(button).toBeEnabled({ timeout: 90_000 })
      await page.waitForTimeout(5000)
      await button.click()
      await page.waitForTimeout(1000)
      await page.locator('.sidebar-nav').hover()
      await page.mouse.wheel(0, 200)
      await page.waitForTimeout(5000)
      const south = (await poseOf(page, engine.id))!
      expect(south.lat).toBeLessThan(spot.lat)
      await page.screenshot({ path: info.outputPath('south.png') })
      await expect.poll(async () => Math.abs((await poseOf(page, engine.id))!.heading - 180), { timeout: 30_000 }).toBeLessThan(1)
      await page.waitForTimeout(4000)
      const north = (await poseOf(page, engine.id))!
      // 南側・北側とも、計算どおりの距離（南 約 2142 m・北 約 1071 m）にある
      expect((spot.lat - south.lat) * 110_540 / 2142).toBeCloseTo(1, 1)
      expect((north.lat - spot.lat) * 110_540 / 1071).toBeCloseTo(1, 1)
      await page.screenshot({ path: info.outputPath('north.png') })
    })
  }
}

test('巡回はランダムな順で、停止すると回り込みも止まる', async ({ page }) => {
  await page.goto('')
  await page.getByRole('button', { name: /Navara 3D/ }).click()
  await page.getByRole('button', { name: '観光ツアー' }).click()
  const tour = page.getByRole('button', { name: '▶ 巡回' })
  await expect(tour).toBeEnabled({ timeout: 90_000 })
  await tour.click()
  // 今いる都市の国が開き、その都市が選ばれる
  await expect(page.locator('.place-name.active')).toBeVisible()
  await page.waitForTimeout(8000)
  await page.getByRole('button', { name: '■ 停止' }).click()
  // 停止の直前に置いた視点が、描画に反映されるのを待つ
  await page.waitForTimeout(500)
  const stopped = (await poseOf(page, '3d-navara'))!
  await page.waitForTimeout(3000)
  const later = (await poseOf(page, '3d-navara'))!
  expect(Math.abs(later.heading - stopped.heading)).toBeLessThan(0.5)
})
