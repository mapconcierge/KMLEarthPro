import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { setPose } from './helpers'

/** 東京タワー（PLATEAU・Re:Earth Buildings のある市街）を、南から見下ろす視点（高さ 1500 m・伏角 -35°） */
const TOKYO_POSE = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 0, pitch: -35 }
import { readFileSync } from 'node:fs'

/**
 * レイヤーパネルのチェック。OpenFreeMap（ベースマップ）が未配線で、外しても何も起きなかった不具合の再発防止と、
 * PLATEAU・建物（全世界）のオン・オフ（Cesium）の確認。窓口 window.__kmlEarthPro.debug は開発時だけある。
 * 建物は外部の 3D Tiles を読むためネットワークが要る。
 */

const debug = (page: Page, key: string) => page.evaluate((k) => (window as any).__kmlEarthPro.debug?.[k]?.(), key)
const basemapBox = (page: Page) => page.getByRole('checkbox', { name: /OpenFreeMap/ })

async function dropKml(page: Page, name: string, text: string) {
  await page.evaluate(([n, t]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([t], n))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, [name, text])
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
}

/** 地図の四隅付近（KML の外）の平均の明るさ（0..255）。ベースマップが描かれていれば明るく、隠れていれば暗い（地球の背景・陰影だけ） */
async function cornerBrightness(page: Page): Promise<number> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const r = canvas.getBoundingClientRect()
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const k = img.width / window.innerWidth
    const pts = [[40, 40], [r.width - 40, 40], [40, r.height - 150], [r.width - 40, r.height - 150], [r.width / 2, 40]]
    const lum = pts.map(([x, y]) => {
      const d = ctx.getImageData(Math.round((r.left + x) * k), Math.round((r.top + y) * k), 1, 1).data
      return 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2]
    })
    return lum.reduce((a, b) => a + b, 0) / lum.length
  }, shot)
}

/** 2 枚のスクリーンショットの、地図の領域で色が違う画素（いずれかの成分が 12 以上違う）の割合 */
async function diffFraction(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(async ([a, b]) => {
    const load = async (s: string) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + s
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return ctx
    }
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const r = canvas.getBoundingClientRect()
    const [ca, cb] = [await load(a), await load(b)]
    const k = ca.canvas.width / window.innerWidth
    const box = [Math.round(r.left * k), Math.round(r.top * k), Math.round(r.width * k), Math.round((r.height - 120) * k)] as const
    const da = ca.getImageData(...box).data
    const db = cb.getImageData(...box).data
    let n = 0
    for (let i = 0; i < da.length; i += 4) if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) >= 12) n++
    return n / (da.length / 4)
  }, [a, b])
}

const POLYGON_KML = readFileSync('fixtures/kml/valid/02-line-polygon.kml', 'utf8')

test('MapLibre: OpenFreeMap のチェックで、ベースマップ（スタイルの全レイヤー）だけが隠れ、地形の陰影と KML は残る', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropKml(page, '02.kml', POLYGON_KML)
  await page.waitForTimeout(5000)
  const on = await debug(page, 'maplibre')
  expect(on.base.length, 'スタイルのレイヤーを控えている').toBeGreaterThan(50)
  const visibleAtStart = on.base.filter((v: string) => v === 'visible').length
  const brightOn = await cornerBrightness(page)

  // ベースマップをオフ: 建物以外のスタイルのレイヤーがすべて隠れる（建物は、「建物（全世界）」のチェックで決まる独立のレイヤー）
  await basemapBox(page).uncheck()
  const onlyBuildingsVisible = async () => {
    const d = await debug(page, 'maplibre')
    return d.base.filter((v: string) => v === 'visible').length === d.buildings.filter((v: string) => v === 'visible').length
  }
  await expect.poll(onlyBuildingsVisible).toBe(true)
  const off = await debug(page, 'maplibre')
  expect(off.hillshade, '地形の陰影は残る').toBe('visible')
  expect(off.terrain, '地形は残る').toBe(true)
  await page.waitForTimeout(2500)
  const brightOff = await cornerBrightness(page)
  console.log(`MapLibre 四隅の明るさ: オン ${brightOn.toFixed(0)} → オフ ${brightOff.toFixed(0)}`)
  expect(brightOff).toBeLessThan(brightOn - 60)

  await basemapBox(page).check()
  await expect.poll(async () => (await debug(page, 'maplibre')).base.filter((v: string) => v === 'visible').length).toBe(visibleAtStart)
})

test('CesiumJS: OpenFreeMap のチェックで、2 枚のイメージャリ（ラスターとベクタータイル）が隠れ、戻る', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropKml(page, '02.kml', POLYGON_KML)
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await expect.poll(() => debug(page, 'cesium-imagery'), { timeout: 60_000 }).toEqual([true, true])
  await page.waitForTimeout(10_000)
  const shotOn = (await page.screenshot()).toString('base64')
  await basemapBox(page).uncheck()
  await expect.poll(() => debug(page, 'cesium-imagery')).toEqual([false, false])
  await page.waitForTimeout(3000)
  const shotOff = (await page.screenshot()).toString('base64')
  // 明るさの絶対値は、Cesium の太陽が現在時刻で動くため、実行時刻で大きく変わる（オン 56〜88、オフ 4〜57）。
  // 代わりに、オン → オフで色が変わった画素の割合を見る（基図が消えれば、地図の領域の多くが変わる）
  const changed = await diffFraction(page, shotOn, shotOff)
  console.log(`Cesium オン→オフで色が変わった画素: ${(changed * 100).toFixed(1)}%`)
  expect(changed, 'ベースマップが画面から消える').toBeGreaterThan(0.15)
  await basemapBox(page).check()
  await expect.poll(() => debug(page, 'cesium-imagery')).toEqual([true, true])
})

test('Navara: OpenFreeMap のチェックでラスター（Papers）が隠れ、KML は残る', async ({ page }) => {
  test.setTimeout(180_000)
  const red = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Style id="r"><PolyStyle><color>ff0000ff</color></PolyStyle></Style><Placemark><styleUrl>#r</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>139.700,35.650 139.720,35.650 139.720,35.670 139.700,35.670 139.700,35.650</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>'
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropKml(page, 'red.kml', red)
  await page.waitForTimeout(4000)
  await page.getByText('Navara 3D', { exact: false }).first().click()
  await expect.poll(() => debug(page, 'navara-basemap'), { timeout: 60_000 }).toBe(true)
  await page.waitForTimeout(10_000)
  const shotOn = (await page.screenshot()).toString('base64')
  await basemapBox(page).uncheck()
  await expect.poll(() => debug(page, 'navara-basemap')).toBe(false)
  await page.waitForTimeout(3500)
  const shotOff = (await page.screenshot()).toString('base64')
  // ラスターの道路線などが消えて、地球の背景色と建物の形だけになる。画面の色が変わった画素の割合で確かめる
  const changed = await diffFraction(page, shotOn, shotOff)
  console.log(`Navara オン→オフで色が変わった画素: ${(changed * 100).toFixed(1)}%`)
  expect(changed, 'ベースマップのラスターが画面から消える').toBeGreaterThan(0.01)
  // KML（赤）は消えない: 画面の中央付近に赤い画素がある
  const redPixels = await page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(Math.round(img.width * 0.5), Math.round(img.height * 0.3), Math.round(img.width * 0.2), Math.round(img.height * 0.3)).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 120) n++
    return n
  }, (await page.screenshot()).toString('base64'))
  expect(redPixels, 'ベースマップを隠しても KML の面は描かれる').toBeGreaterThan(500)
  await basemapBox(page).check()
  await expect.poll(() => debug(page, 'navara-basemap')).toBe(true)
})

test('チェックの状態は、エンジンの切替をまたいで保たれる（外したまま CesiumJS を初めて開いても隠れている）', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await basemapBox(page).uncheck()
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await expect.poll(() => debug(page, 'cesium-imagery'), { timeout: 60_000 }).toEqual([false, false])
  await page.getByText('MapLibre GL JS', { exact: false }).first().click()
  // 建物以外のスタイルのレイヤーは隠れたまま（建物は、独立のチェックで決まる）
  await expect
    .poll(async () => {
      const d = await debug(page, 'maplibre')
      return !!d?.base && d.base.filter((v: string) => v === 'visible').length === d.buildings.filter((v: string) => v === 'visible').length
    })
    .toBe(true)
  await expect(basemapBox(page)).not.toBeChecked()
})

test('CesiumJS: PLATEAU・建物（全世界）のチェックで 3D Tiles が外れ、戻る。読み込み中にオフへ戻しても、載ったままにならない', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await expect.poll(() => debug(page, 'cesium-buildings'), { timeout: 60_000 }).toBeTruthy()
  await setPose(page, '3d-cesium', TOKYO_POSE) // 東京タワーの南から（以前は「場所」の「東京」をクリックしていたが、お気に入りから消えた）
  const state = () => debug(page, 'cesium-buildings') as Promise<{ plateau: number; global: boolean }>
  await expect.poll(async () => (await state()).plateau, { timeout: 90_000, intervals: [2000] }).toBeGreaterThan(0)
  const plateau = page.getByRole('checkbox', { name: /PLATEAU/ })
  const global = page.getByRole('checkbox', { name: /建物（全世界）/ })

  await plateau.uncheck()
  await expect.poll(async () => (await state()).plateau, { timeout: 30_000 }).toBe(0)
  await plateau.check()
  await expect.poll(async () => (await state()).plateau, { timeout: 60_000, intervals: [2000] }).toBeGreaterThan(0)

  await global.uncheck()
  await expect.poll(async () => (await state()).global, { timeout: 30_000 }).toBe(false)
  await global.check()
  await expect.poll(async () => (await state()).global, { timeout: 60_000, intervals: [2000] }).toBe(true)

  // 読み込み中（ネットワーク待ち）にオフへ戻す。実行中の要求を捨てていたころは、読み込みが終わると、
  // オフなのに建物が載ったままになった（全世界の建物は、読み込み中にオフにすると完了後に載った）
  await plateau.uncheck()
  await expect.poll(async () => (await state()).plateau, { timeout: 30_000 }).toBe(0)
  await plateau.check()
  await page.waitForTimeout(300)
  await plateau.uncheck()
  await page.waitForTimeout(10_000)
  expect((await state()).plateau, 'PLATEAU: 読み込み中にオフにしても、読み込み完了後に載らない').toBe(0)

  await global.uncheck()
  await expect.poll(async () => (await state()).global, { timeout: 30_000 }).toBe(false)
  await global.check()
  await page.waitForTimeout(300)
  await global.uncheck()
  await page.waitForTimeout(10_000)
  expect((await state()).global, '全世界の建物: 読み込み中にオフにしても、読み込み完了後に載らない').toBe(false)
})

// ---- 建物（全世界）のチェックは 3 エンジン共通 ----
// Navara の灰色の建物は Re:Earth Buildings（CesiumJS の「建物（全世界）」と同じ tileset）。以前は CesiumJS にしか効かず、Navara では外せなかった。
// MapLibre の 3D 建物は OpenFreeMap のスタイルの建物（building・building-3d）。

const buildingsBox = (page: Page) => page.getByRole('checkbox', { name: /建物（全世界）/ })

/** Navara の建物の灰色（130,129,128 前後）の画素数。基図（Papers）の道路などはもっと明るい */
async function grayBuildingPixels(page: Page): Promise<number> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const r = canvas.getBoundingClientRect()
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const k = img.width / window.innerWidth
    const d = ctx.getImageData(Math.round(r.left * k), Math.round(r.top * k), Math.round(r.width * k), Math.round((r.height - 80) * k)).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 130) < 10 && Math.abs(d[i + 1] - 129) < 10 && Math.abs(d[i + 2] - 128) < 10) n++
    return n
  }, shot)
}

test('MapLibre: 建物（全世界）のチェックで、スタイルの建物のレイヤーだけが隠れる。ベースマップがオフでも、建物だけが出せる', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.waitForTimeout(5000)
  const dbg = () => debug(page, 'maplibre') as Promise<{ base: string[]; buildings: string[]; hillshade: string | null }>
  const start = await dbg()
  expect(start.buildings.length, 'building と building-3d').toBe(2)
  expect(start.buildings.every((v) => v === 'visible')).toBe(true)
  const baseVisible = start.base.filter((v) => v === 'visible').length

  await buildingsBox(page).uncheck()
  await expect.poll(async () => (await dbg()).buildings.every((v) => v === 'none')).toBe(true)
  const off = await dbg()
  expect(off.base.filter((v) => v === 'visible').length, '建物の 2 レイヤーだけが減る').toBe(baseVisible - 2)

  // ベースマップをオフ → オン: 建物がオフのままなら、建物は隠れたまま。建物をオンに戻すと現れる
  await basemapBox(page).uncheck()
  await expect.poll(async () => (await dbg()).base.every((v) => v === 'none')).toBe(true)
  await basemapBox(page).check()
  await expect.poll(async () => (await dbg()).base.filter((v) => v === 'visible').length).toBe(baseVisible - 2)
  expect((await dbg()).buildings.every((v) => v === 'none')).toBe(true)
  await buildingsBox(page).check()
  await expect.poll(async () => (await dbg()).base.filter((v) => v === 'visible').length).toBe(baseVisible)

  // ベースマップがオフでも、建物がオンなら建物（3 次元）だけが出る（建物はベースマップと独立）。建物もオフならすべて隠れる
  await basemapBox(page).uncheck()
  await expect.poll(async () => (await dbg()).base.filter((v) => v === 'visible').length).toBe(2)
  expect((await dbg()).buildings.every((v) => v === 'visible')).toBe(true)
  await buildingsBox(page).uncheck()
  await expect.poll(async () => (await dbg()).base.every((v) => v === 'none')).toBe(true)
  expect((await dbg()).hillshade, '地形の陰影は残る').toBe('visible')
})

test('Navara: 建物（全世界）のチェックで、Re:Earth Buildings の建物が外れ、戻る。外したままなら、寄っても載らない', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.getByText('Navara 3D', { exact: false }).first().click()
  await expect.poll(() => debug(page, 'navara-buildings'), { timeout: 90_000, intervals: [1000] }).not.toBeUndefined()
  await setPose(page, '3d-navara', TOKYO_POSE) // 東京タワーの南から（以前は「場所」の「東京」をクリックしていたが、お気に入りから消えた）
  const loaded = () => debug(page, 'navara-buildings') as Promise<boolean>
  await expect.poll(loaded, { timeout: 90_000, intervals: [2000], message: '寄ると建物（ズーム 14 以上）が載る' }).toBe(true)
  await page.waitForTimeout(12_000) // 3D Tiles の読み込み
  const onPixels = await grayBuildingPixels(page)

  await buildingsBox(page).uncheck()
  await expect.poll(loaded, { timeout: 30_000 }).toBe(false)
  await page.waitForTimeout(4000)
  const offPixels = await grayBuildingPixels(page)
  console.log(`Navara の建物の灰色の画素: オン ${onPixels} → オフ ${offPixels}`)
  expect(onPixels, '建物が描かれている').toBeGreaterThan(5000)
  expect(offPixels, '建物が画面から消える').toBeLessThan(onPixels * 0.1)
  // 動かしても（更新が走っても）オフのまま
  await page.evaluate(() => {
    const a = (window as any).__kmlEarthPro.camera.getState().access['3d-navara']
    const p = a.get()
    a.set({ ...p, height: p.height * 1.05 })
  })
  await page.waitForTimeout(4000)
  expect(await loaded(), '動かしてもオフのまま').toBe(false)

  await buildingsBox(page).check()
  await expect.poll(loaded, { timeout: 30_000, message: '見えている縮尺でオンに戻すと、すぐ載る' }).toBe(true)

  // 外したまま寄っても載らない（チェックの状態が、エンジンの初期化や縮尺の変化より優先される）
  await buildingsBox(page).uncheck()
  await expect.poll(loaded, { timeout: 30_000 }).toBe(false)
  await setPose(page, '3d-navara', { lng: 135.5262, lat: 34.6865, height: 1500, heading: 0, pitch: -35 }) // 大阪城の南から
  await page.waitForTimeout(15_000)
  expect(await loaded(), '外したまま別の場所へ寄っても載らない').toBe(false)
})
