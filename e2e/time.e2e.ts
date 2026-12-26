import { test, expect, type Page } from '@playwright/test'
import { dropText } from './helpers'

/**
 * 時間スライダー: 同じ場所・同じ名前の時系列（赤 = 1990、黄 = 2010）が入れ替わり、時刻の無い地物（緑）は残る。
 * 地図画像（紫、1990）と画面固定の画像（1990）も消える。3 エンジン
 */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGP4z/CfJMQwqmFUw/DVAAAg0/4QF5nKuAAAAABJRU5ErkJggg=='
const square = (w: number, s: number, size = 0.02, z?: number) => [[w, s], [w + size, s], [w + size, s + size], [w, s + size], [w, s]].map((p) => (z === undefined ? p : [...p, z]).join(',')).join(' ')
const polygon = (color: string, w: number, time: string, extrude = false) =>
  `<Placemark><name>s</name>${time}<Style><PolyStyle><color>${color}</color><outline>0</outline></PolyStyle></Style><Polygon>${extrude ? '<extrude>1</extrude><altitudeMode>relativeToGround</altitudeMode>' : ''}<outerBoundaryIs><LinearRing><coordinates>${square(w, 35, 0.02, extrude ? 100 : undefined)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
const when = (w: string) => `<TimeStamp><when>${w}</when></TimeStamp>`
const kml = (extrude: boolean) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>t</name>
<LookAt><longitude>139.02</longitude><latitude>35.01</latitude><range>12000</range></LookAt>
${polygon('ff0000ff', 138.99, when('1990'), extrude)}${polygon('ff00ffff', 138.99, when('2010'), extrude)}${polygon('ff00ff00', 139.03, '', extrude)}
<GroundOverlay>${when('1990')}<Icon><href>${PNG}</href></Icon><LatLonBox><north>35.045</north><south>35.025</south><east>139.03</east><west>139.01</west></LatLonBox></GroundOverlay>
<ScreenOverlay>${when('1990')}<Icon><href>${PNG}</href></Icon><overlayXY x="1" y="1" xunits="fraction" yunits="fraction"/><screenXY x="1" y="1" xunits="fraction" yunits="fraction"/><size x="16" y="16" xunits="pixels" yunits="pixels"/></ScreenOverlay>
</Document></kml>`

test.use({ screenshot: 'only-on-failure' })

async function expectRange(page: Page, start: string, end: string) {
  await expect(page.getByLabel('開始の日時')).toHaveValue(start)
  await expect(page.getByLabel('終了の日時')).toHaveValue(end)
}

/** 地図の中ほどの、赤・黄・緑・紫の画素数 */
async function colors(page: Page) {
  const box = (await page.locator('.map-area').boundingBox())!
  // スライダーと右上の画面固定の画像を除く
  const shot = (await page.screenshot({ clip: { x: box.x + 40, y: box.y + 60, width: box.width - 80, height: box.height - 180 } })).toString('base64')
  return page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, img.width, img.height).data
    const n = { red: 0, yellow: 0, green: 0, magenta: 0 }
    for (let i = 0; i < d.length; i += 4) {
      const [R, G, B] = [d[i], d[i + 1], d[i + 2]]
      if (R > G + 50 && R > B + 50) n.red++
      else if (G > R + 30 && G > B + 40) n.green++
      else if (R > B + 60 && G > B + 60) n.yellow++
      else if (R > G + 50 && B > G + 50) n.magenta++
    }
    return n
  }, shot)
}

const seen = (page: Page) => colors(page).then((n) => Object.entries(n).filter(([, v]) => v > 500).map(([k]) => k).sort())

for (const [engine, extrude] of ['MapLibre GL JS', 'Navara 3D', 'CesiumJS'].flatMap((e) => [[e, false], [e, true]] as const)) {
  test(`${engine}: 時間の範囲で、表示する地物が変わる${extrude ? '（押し出し）' : ''}`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.addInitScript(() => {
      ;(window as any).__KMLEARTHPRO_LAYER_DEFAULTS__ = { eox: false, imagery: false, basemap: false, plateau: false, globalBuildings: false, terrain: false }
    })
    await page.goto('./')
    await page.waitForFunction(() => (window as any).__kmlEarthPro)
    await page.getByRole('button', { name: new RegExp(engine) }).click()
    await page.waitForTimeout(3000)
    await dropText(page, 't.kml', kml(extrude))

    const slider = page.getByRole('group', { name: '時間', exact: true })
    // 既定は、最初の時刻から 1 日未満
    await expectRange(page, '1990-01-01 00:00:00', '1990-01-01 23:59:59')
    const poll = () => expect.poll(() => seen(page), { timeout: 90_000, intervals: [2000] })
    await poll().toEqual(['green', 'magenta', 'red'])
    await slider.getByRole('button', { name: '全期間' }).click()
    // 全期間では何も隠さない（赤は黄に隠れることがある）
    await poll().toEqual(expect.arrayContaining(['green', 'magenta']))
    await expect(page.locator('.screen-overlays img')).toHaveCount(1)

    await slider.getByRole('slider', { name: '開始' }).fill('600')
    await poll().toEqual(['green', 'yellow'])
    await expect(page.locator('.screen-overlays img')).toHaveCount(0)

    await slider.getByRole('slider', { name: '開始' }).fill('0')
    await slider.getByRole('slider', { name: '終了' }).fill('20')
    await poll().toEqual(['green', 'magenta', 'red'])
    await expect(page.locator('.screen-overlays img')).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('early.png') })

    await slider.getByRole('button', { name: '全期間' }).click()
    await poll().toEqual(expect.arrayContaining(['green', 'magenta']))

    // 再生すると、窓が終わりへ進み、黄が残る
    await slider.getByRole('button', { name: '再生' }).click()
    await expect(slider.getByRole('button', { name: '再生' })).toBeVisible({ timeout: 60_000 })
    await poll().toEqual(['green', 'yellow'])
  })
}

test('MapLibre: 高度つきの地物が上限を超えても、時間を絞った中から描く', async ({ page }) => {
  const line = (year: number, i: number) => `<Placemark>${when(String(year))}<LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>139,${35 + i / 10000},50 139.01,${35 + i / 10000},50</coordinates></LineString></Placemark>`
  const body = Array.from({ length: 500 }, (_, i) => line(1990, i)).join('') + line(2010, 600) + line(2010, 601)
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'many.kml', `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`)
  const count = () => page.evaluate(() => (window as any).__kmlEarthPro.debug['maplibre-elevated']().count as number)
  // 既定の期間（1990 年の最初の 1 日）では 500 本、全期間でも上限の 500 本
  await expect.poll(count).toBe(500)
  const time = page.getByRole('group', { name: '時間', exact: true })
  await time.getByRole('slider', { name: '終了' }).fill('1000')
  await time.getByRole('slider', { name: '開始' }).fill('600')
  await expect.poll(count).toBe(2)
  await page.getByRole('button', { name: '全期間' }).click()
  await expect.poll(count).toBe(500)
})

test('期間を選んだまま文書を隠しても、表示と絞り込みが食い違わない', async ({ page }) => {
  const one = (year: number) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>y${year}</name><Placemark>${when(String(year))}<Point><coordinates>139,35</coordinates></Point></Placemark><Placemark>${when(String(year + 1))}<Point><coordinates>139,35.1</coordinates></Point></Placemark></Document></kml>`
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'y1990.kml', one(1990))
  await dropText(page, 'y2010.kml', one(2010))
  const slider = page.getByRole('group', { name: '時間', exact: true })
  await page.getByRole('button', { name: '全期間' }).click()
  await expectRange(page, '1990-01-01 00:00:00', '2011-12-31 23:59:59')
  await slider.getByRole('slider', { name: '終了' }).fill('30')
  await page.getByRole('checkbox', { name: /y1990.*を表示/ }).uncheck()
  // 選んでいた 1990 年は残らないので、残った文書の既定の期間になる
  await expectRange(page, '2010-01-01 00:00:00', '2010-01-01 23:59:59')
  await expect(slider.getByRole('button', { name: '全期間' })).toBeEnabled()
})

test('期間を、日時まで手入力できる', async ({ page }) => {
  const stamp = (w: string, lat: number) => `<Placemark>${when(w)}<Point><coordinates>139,${lat}</coordinates></Point></Placemark>`
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'h.kml', `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${stamp('2020-05-01T09:00:00Z', 35)}${stamp('2020-05-01T18:30:00Z', 35.1)}</Document></kml>`)
  // 1 日に満たないデータは、はじめから全部
  await expectRange(page, '2020-05-01 09:00:00', '2020-05-01 18:30:00')
  const start = page.getByLabel('開始の日時')
  const end = page.getByLabel('終了の日時')
  const all = page.getByRole('button', { name: '全期間' })

  // 1 文字ずつ打っても、途中では反映せず、Enter で反映する（地図のショートカットにも取られない）
  await start.fill('')
  await start.pressSequentially('2020-05-01 12:15:30')
  await expect(all).toBeDisabled()
  await start.press('Enter')
  await expect(start).toHaveValue('2020-05-01 12:15:30')
  await expect(all).toBeEnabled()

  await end.fill('2020-05-01 15:00')
  await end.blur()
  await expect(end).toHaveValue('2020-05-01 15:00:59')

  // 読めない値は赤くして、離れると元に戻る
  await end.fill('2020-02-30')
  await expect(end).toHaveAttribute('aria-invalid', 'true')
  await end.blur()
  await expect(end).toHaveValue('2020-05-01 15:00:59')

  // 範囲外の値は、範囲の端になる。端まで広げると全期間
  await end.fill('2030')
  await end.press('Enter')
  await expect(end).toHaveValue('2020-05-01 18:30:00')
  await start.fill('2000')
  await start.press('Enter')
  await expectRange(page, '2020-05-01 09:00:00', '2020-05-01 18:30:00')
  await expect(all).toBeDisabled()
})

test('CesiumJS: 標準の時計とタイムラインは出さない', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await page.getByRole('button', { name: /CesiumJS/ }).click()
  await expect(page.locator('.cesium-widget canvas')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.cesium-viewer-timelineContainer, .cesium-viewer-animationContainer')).toHaveCount(0)
})

test('時間のオプション: タイムゾーン・前後の期間・速さと繰り返し再生', async ({ page }) => {
  const stamp = (w: string, lat: number) => `<Placemark>${when(w)}<Point><coordinates>139,${lat}</coordinates></Point></Placemark>`
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'o.kml', `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${stamp('2022-09-02T23:55:00Z', 35)}${stamp('2022-09-12T00:00:00Z', 35.1)}</Document></kml>`)
  await expectRange(page, '2022-09-02 23:55:00', '2022-09-03 23:54:59')
  const slider = page.getByRole('group', { name: '時間', exact: true })

  await slider.getByRole('button', { name: '次の期間' }).click()
  await expectRange(page, '2022-09-03 23:55:00', '2022-09-04 23:54:59')
  await slider.getByRole('button', { name: '前の期間' }).click()
  await expectRange(page, '2022-09-02 23:55:00', '2022-09-03 23:54:59')

  await slider.getByRole('button', { name: '日付と時間のオプション' }).click()
  const options = page.getByRole('dialog', { name: '日付と時間のオプション' })
  await options.getByLabel('特定のタイムゾーン').check()
  await options.getByLabel('タイムゾーン', { exact: true }).selectOption('Asia/Tokyo')
  await expectRange(page, '2022-09-03 08:55:00', '2022-09-04 08:54:59')
  await expect(slider).toContainText('UTC+09:00')
  await options.getByLabel('UTC（協定世界時）').check()

  // 最高速で繰り返し再生すると、終わりを越えて最初へ戻り、止まらない
  await options.getByLabel('アニメーション速度').fill('100')
  await options.getByLabel('繰り返し再生').check()
  await options.getByRole('button', { name: 'OK' }).click()
  await slider.getByRole('button', { name: '再生' }).click()
  await page.waitForTimeout(8000)
  await expect(slider.getByRole('button', { name: '一時停止' })).toBeVisible()
  await slider.getByRole('button', { name: '一時停止' }).click()
  // 止めると、窓の幅は元の 1 日未満に戻る
  const at = async (label: string) => Date.parse((await page.getByLabel(label).inputValue()).replace(' ', 'T') + 'Z')
  expect((await at('終了の日時')) - (await at('開始の日時'))).toBeLessThan(86_400_000)

  // 繰り返さなければ、終わりで止まる
  await slider.getByRole('button', { name: '日付と時間のオプション' }).click()
  await options.getByLabel('繰り返し再生').uncheck()
  await options.getByRole('button', { name: 'OK' }).click()
  await slider.getByRole('button', { name: '再生' }).click()
  await expect(slider.getByRole('button', { name: '再生' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByLabel('終了の日時')).toHaveValue('2022-09-12 00:00:00')
})

test('時間スライダーを移動・最小化できて、再読み込みしても保たれる', async ({ page }) => {
  const stamp = (w: string) => `<Placemark>${when(w)}<Point><coordinates>139,35</coordinates></Point></Placemark>`
  const kml = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${stamp('2000')}${stamp('2010')}</Document></kml>`
  const open = async () => {
    await page.goto('./')
    await page.waitForFunction(() => (window as any).__kmlEarthPro)
    await dropText(page, 'm.kml', kml)
  }
  await open()
  const slider = page.getByRole('group', { name: '時間', exact: true })
  const grip = page.getByRole('button', { name: '時間スライダーを移動' })
  const box = async () => (await slider.boundingBox())!
  const area = (await page.locator('.map-area').boundingBox())!
  const home = await box()
  const drag = async (x: number, y: number) => {
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2 + x, g.y + g.height / 2 + y, { steps: 5 })
    await page.mouse.up()
  }

  await drag(-60, -200)
  const moved = await box()
  expect(moved.x).toBeCloseTo(home.x - 60, 0)
  expect(moved.y).toBeCloseTo(home.y - 200, 0)

  // 地図の外へは出ない
  await drag(-3000, -3000)
  expect((await box()).x).toBeCloseTo(area.x, 0)
  expect((await box()).y).toBeCloseTo(area.y, 0)
  // 上の端では、オプションは下に開く
  await slider.getByRole('button', { name: '日付と時間のオプション' }).click()
  expect((await page.getByRole('dialog', { name: '日付と時間のオプション' }).boundingBox())!.y).toBeGreaterThan((await box()).y)
  await page.getByRole('button', { name: 'OK', exact: true }).click()

  // つまみをクリックしたら、続けて矢印キーで動く（直前に触っていた欄ではなく）
  await page.getByLabel('開始の日時').click()
  await grip.click()
  await expect(grip).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  expect((await box()).x).toBeCloseTo(area.x + 16, 0)
  expect((await box()).y).toBeCloseTo(area.y + 16, 0)

  // 最小化しても再生でき、状態と位置は再読み込みの後も同じ
  await slider.getByRole('button', { name: '時間スライダーを最小化' }).click()
  await expect(page.getByLabel('開始の日時')).toHaveCount(0)
  await expect(slider.locator('output')).toHaveText('2000-01-01')
  expect((await box()).width).toBeLessThan(260)
  await open()
  await expect(slider.locator('output')).toHaveText('2000-01-01')
  expect((await box()).x).toBeCloseTo(area.x + 16, 0)
  await slider.getByRole('button', { name: '再生' }).click()
  await expect(slider.locator('output')).not.toHaveText('2000-01-01')
  await slider.getByRole('button', { name: '一時停止' }).click()

  await slider.getByRole('button', { name: '時間スライダーを開く' }).click()
  await expect(page.getByLabel('開始の日時')).toBeVisible()
  await grip.dblclick()
  await expect.poll(async () => Math.round((await box()).x)).toBe(Math.round(home.x))
  await expect.poll(async () => Math.round((await box()).y)).toBe(Math.round(home.y))
})
