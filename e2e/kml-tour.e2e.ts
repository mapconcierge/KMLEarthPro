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
    await expect(player.getByRole('button', { name: '再生', exact: true })).toBeEnabled({ timeout: 60_000 })
    await expect(player.locator('output')).toHaveText('0:02 / 0:06')
    await at(139.76, 35.68)

    // 続きを再生して、途中で一時停止すると、カメラは動かない
    await player.getByRole('button', { name: '再生', exact: true }).click()
    await page.waitForTimeout(1500)
    await player.getByRole('button', { name: '一時停止' }).click()
    await page.waitForTimeout(1500)
    const held = (await poseOf(page, engine.id))!
    await page.waitForTimeout(1500)
    const still = (await poseOf(page, engine.id))!
    expect(still.lng).toBeCloseTo(held.lng, 6)
    expect(held.lng).toBeGreaterThan(139.761)
    expect(held.lng).toBeLessThan(139.799)

    await player.getByRole('button', { name: '再生', exact: true }).click()
    await expect(player.locator('output')).toHaveText('0:06 / 0:06', { timeout: 30_000 })
    await at(139.8, 35.7)

    // 最後まで行ったあとの再生は、最初から。停止すると閉じる
    await player.getByRole('button', { name: '再生', exact: true }).click()
    await expect(player.locator('output')).toHaveText('0:02 / 0:06', { timeout: 60_000 })
    await at(139.76, 35.68)
    await player.getByRole('button', { name: '再生', exact: true }).click()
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
  await expect(player.getByRole('button', { name: '再生', exact: true })).toBeVisible()

  page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /テストツアー/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '削除' }).click()
  await expect(player).toHaveCount(0)
})

test('ツアーのパネルを移動・最小化できて、再読み込みしても保たれる', async ({ page }) => {
  const open = async () => {
    await page.goto('./')
    await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
    await dropText(page, 'tour.kml', KML.replace('<gx:duration>1</gx:duration>', '<gx:duration>60</gx:duration>'))
    await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
    await page.waitForTimeout(3000)
    await page.getByRole('button', { name: /テストツアー/ }).click()
  }
  await open()
  const player = page.getByRole('group', { name: 'ツアー' })
  const grip = player.getByRole('button', { name: 'ツアーを移動' })
  const pause = player.getByRole('button', { name: '一時停止' })
  const box = async () => (await player.boundingBox())!
  const area = (await page.locator('.map-area').boundingBox())!
  await expect(pause).toBeVisible()
  const home = await box()
  const drag = async (x: number, y: number) => {
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2 + x, g.y + g.height / 2 + y, { steps: 5 })
    await page.mouse.up()
  }

  await drag(-60, 200)
  expect((await box()).x).toBeCloseTo(home.x - 60, 0)
  expect((await box()).y).toBeCloseTo(home.y + 200, 0)
  // 動かしても、再生は止まらない
  await expect(pause).toBeVisible()

  // 地図の外へは出ない
  await drag(-3000, -3000)
  expect((await box()).x).toBeCloseTo(area.x, 0)
  expect((await box()).y).toBeCloseTo(area.y, 0)
  await grip.press('ArrowRight')
  await grip.press('ArrowDown')
  expect((await box()).x).toBeCloseTo(area.x + 16, 0)

  // 最小化しても操作でき、状態と位置は再読み込みの後も同じ
  await player.getByRole('button', { name: 'ツアーを最小化' }).click()
  await expect(player.locator('progress')).toHaveCount(0)
  expect((await box()).width).toBeLessThan(260)
  await pause.click()
  await expect(player.getByRole('button', { name: '再生', exact: true })).toBeVisible()
  await open()
  await expect(player.getByRole('button', { name: 'ツアーを開く' })).toBeVisible()
  expect((await box()).x).toBeCloseTo(area.x + 16, 0)
  expect((await box()).y).toBeCloseTo(area.y + 16, 0)

  await player.getByRole('button', { name: 'ツアーを開く' }).click()
  await expect(player.locator('progress')).toBeVisible()
  await grip.dblclick()
  await expect.poll(async () => Math.round((await box()).x)).toBe(Math.round(home.x))
  await expect.poll(async () => Math.round((await box()).y)).toBe(Math.round(home.y))
})
