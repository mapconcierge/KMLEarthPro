import { expect, test } from './fixtures'
import { dropText, poseOf } from './helpers'

/** gx:Tour の再生・一時停止・停止。3 エンジン共通で、指定の視点に着くことを確かめる */
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

// 東京駅の付近。真下を見る視点にして、カメラの真下が注視点になるようにする
const look = (lng: number, lat: number) => `<LookAt><longitude>${lng}</longitude><latitude>${lat}</latitude><heading>0</heading><tilt>0</tilt><range>3000</range></LookAt>`
const flyTo = (lng: number, lat: number, s: number) => `<gx:FlyTo><gx:duration>${s}</gx:duration>${look(lng, lat)}</gx:FlyTo>`
const KML = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
<gx:Tour><name>テストツアー</name><gx:Playlist>
${flyTo(139.76, 35.68, 1)}<gx:Wait><gx:duration>1</gx:duration></gx:Wait>
<gx:TourControl><gx:playMode>pause</gx:playMode></gx:TourControl>
${flyTo(139.80, 35.70, 4)}
</gx:Playlist></gx:Tour></Document></kml>`

for (const engine of ENGINES) {
  test(`${engine.label}: ツアーを再生・一時停止・停止する`, async ({ page }) => {
    await page.goto('./')
    await page.getByRole('button', { name: new RegExp(engine.label) }).click()
    await page.waitForFunction((e) => (window as any).__kmlEarthPro?.camera.getState().access[e]?.get(), engine.id, { timeout: 90_000 })
    await dropText(page, 'tour.kml', KML)
    await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
    await page.waitForTimeout(3000)
    const at = async (lng: number, lat: number) => {
      await expect
        .poll(async () => {
          const p = (await poseOf(page, engine.id))!
          return Math.max(Math.abs(p.lng - lng), Math.abs(p.lat - lat))
        }, { timeout: 30_000 })
        .toBeLessThan(0.001)
    }
    const item = page.getByRole('button', { name: /テストツアー/ })
    const player = page.getByRole('group', { name: 'ツアー' })
    await item.click()
    // TourControl で止まる
    await expect(player.getByRole('button', { name: '再生' })).toBeEnabled({ timeout: 60_000 })
    await expect(player.locator('output')).toHaveText('0:02 / 0:06')
    await at(139.76, 35.68)

    // 続きを再生して、途中で一時停止すると、カメラは動かない
    await player.getByRole('button', { name: '再生' }).click()
    await page.waitForTimeout(1500)
    await player.getByRole('button', { name: '一時停止' }).click()
    await page.waitForTimeout(1500)
    const held = (await poseOf(page, engine.id))!
    await page.waitForTimeout(1500)
    const still = (await poseOf(page, engine.id))!
    expect(still.lng).toBeCloseTo(held.lng, 6)
    expect(held.lng).toBeGreaterThan(139.761)
    expect(held.lng).toBeLessThan(139.799)

    await player.getByRole('button', { name: '再生' }).click()
    await expect(player.locator('output')).toHaveText('0:06 / 0:06', { timeout: 30_000 })
    await at(139.8, 35.7)

    // 最後まで行ったあとの再生は、最初から。停止すると閉じる
    await player.getByRole('button', { name: '再生' }).click()
    await expect(player.locator('output')).toHaveText('0:02 / 0:06', { timeout: 60_000 })
    await at(139.76, 35.68)
    await player.getByRole('button', { name: '再生' }).click()
    await player.getByRole('button', { name: '停止', exact: true }).click()
    await expect(player).toHaveCount(0)
    const stopped = (await poseOf(page, engine.id))!
    await page.waitForTimeout(2000)
    expect((await poseOf(page, engine.id))!.lng).toBeCloseTo(stopped.lng, 5)
  })
}

test('再生中に地図を操作すると一時停止し、ツアーのあるレイヤを消すと閉じる', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'tour.kml', KML.replace('<gx:duration>1</gx:duration>', '<gx:duration>30</gx:duration>'))
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  await page.waitForTimeout(3000)
  await page.getByRole('button', { name: /テストツアー/ }).click()
  const player = page.getByRole('group', { name: 'ツアー' })
  await expect(player.getByRole('button', { name: '一時停止' })).toBeVisible()
  const area = (await page.locator('.map-area').boundingBox())!
  await page.mouse.click(area.x + area.width * 0.8, area.y + area.height * 0.5)
  await expect(player.getByRole('button', { name: '再生' })).toBeVisible()

  page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /テストツアー/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '削除' }).click()
  await expect(player).toHaveCount(0)
})
