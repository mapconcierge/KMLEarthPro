import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { dropText, setPose } from './helpers'

/**
 * MapLibre で、高度つきの地物を描く（Issue #16）。MapLibre は点・線を空中に置けないので、地図の上に重ねる層（SVG・HTML）で描き、
 * 高度つきの Polygon は fill-extrusion で描く。Issue のデータ: 飛行場アイコンの Point（relativeToGround 2000 m・extrude）
 */
const ISSUE16 = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>ドローン離発着場所.kmz</name>
<Style id="s"><IconStyle><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/airports.png</href></Icon><hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/></IconStyle></Style>
<Placemark><name>ドローン離発着場所</name><styleUrl>#s</styleUrl><Point><extrude>1</extrude><altitudeMode>relativeToGround</altitudeMode><coordinates>138.7765503748354,35.36507069095392,2000</coordinates></Point></Placemark>
</Document></kml>`
const POSE = { lng: 138.7766, lat: 35.345, height: 9000, heading: 0, pitch: -72 }
const POINT = { lng: 138.7765503748354, lat: 35.36507069095392 }

const debug = (page: Page, key: string) => page.evaluate((k) => (window as any).__kmlEarthPro.debug?.[k]?.(), key)
const mapEval = <T,>(page: Page, fn: (m: any) => T) => page.evaluate((src) => new Function('m', `return (${src})(m)`)((window as any).__kmlEarthPro.debug['maplibre-map']()), fn.toString()) as Promise<T>
const pinPos = (page: Page) =>
  page.evaluate(() => {
    const pin = document.querySelector('.elev-pin') as HTMLElement | null
    const rect = document.querySelector('.map-area')!.getBoundingClientRect()
    const r = pin?.getBoundingClientRect()
    return r ? { x: r.x - rect.left, y: r.y - rect.top } : null
  })
const selection = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().selection as { id: string; path: number[] } | null)

test('Issue #16: 高度 2000 m の Point は、MapLibre でも空中に浮き、地面まで落とし線が伸びる。地表には貼り付かない', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await expect.poll(() => debug(page, 'maplibre-map').then((m) => !!m), { timeout: 90_000, intervals: [1000] }).toBe(true)
  await dropText(page, 'i16.kml', ISSUE16)
  await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count, { timeout: 30_000 }).toBe(1)
  await setPose(page, '2d-maplibre', POSE)
  await page.waitForTimeout(10_000)
  // 重ねる層のアイコン（画像）とラベル、落とし線がある
  await expect(page.locator('.elev-pin .elev-icon')).toHaveCount(1)
  await expect(page.locator('.elev-pin .elev-label')).toHaveText('ドローン離発着場所')
  await expect(page.locator('.map-elevated-svg line.elev-drop')).toHaveCount(1)
  // 地表のレイヤーには、アイコンの点が出ない（二重に出さない）。文書のソース自体が無い（地物がこの 1 点だけ）
  const groundSources = await mapEval(page, (m) => Object.keys(m.getStyle().sources).filter((s) => /^kml-/.test(s)))
  expect(groundSources, '高度つきの点は、地表のソースに入らない').toEqual([])
  // 落とし線の下端は、地面の点（map.project）、上端は、持ち上げた点（アイコンの位置）
  const line = await page.locator('.map-elevated-svg line.elev-drop').evaluate((l) => ({ x1: +l.getAttribute('x1')!, y1: +l.getAttribute('y1')!, x2: +l.getAttribute('x2')!, y2: +l.getAttribute('y2')! }))
  const ground = await mapEval(page, (m) => m.project([138.7765503748354, 35.36507069095392]))
  expect(Math.abs(line.x1 - (ground as { x: number }).x)).toBeLessThan(1.5)
  expect(Math.abs(line.y1 - (ground as { y: number }).y)).toBeLessThan(1.5)
  expect(line.y2, '持ち上げた点は、地面の点より画面の上').toBeLessThan(line.y1 - 50)
  const pin = (await pinPos(page))!
  expect(Math.abs(pin.x - line.x2)).toBeLessThan(2)
  expect(Math.abs(pin.y - line.y2)).toBeLessThan(2)
})

for (const other of [
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const) {
  test(`同じ姿勢で、MapLibre の持ち上げた点の画面位置が、${other.label} と近い（20 px 以内）`, async ({ page }) => {
    test.setTimeout(300_000)
    await page.goto('/')
    await expect.poll(() => debug(page, 'maplibre-map').then((m) => !!m), { timeout: 90_000, intervals: [1000] }).toBe(true)
    await dropText(page, 'i16.kml', ISSUE16)
    await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count, { timeout: 30_000 }).toBe(1)
    await setPose(page, '2d-maplibre', POSE)
    await page.waitForTimeout(10_000)
    const ml = (await pinPos(page))!
    // 他のエンジンで、同じ姿勢・同じ点（地表の標高 + 2000 m）の画面位置
    // エンジンを切り替える（姿勢の引き継ぎは待たない。標高 2,000 m の地形では、切替時の姿勢の換算が 1% の許容に収まらないことがあるので、直後に姿勢を指定し直す）
    await page.getByText(other.label, { exact: false }).first().click()
    await page.waitForTimeout(6000)
    await setPose(page, other.id, POSE)
    await page.waitForTimeout(12_000)
    const p = await page.evaluate(
      async ([id, lng, lat]) => {
        const a = (window as any).__kmlEarthPro.camera.getState().access[id as string]
        const g = await a.groundHeight(lng, lat)
        const q = a.project(lng, lat, g + 2000)
        return { x: q?.[0] as number, y: q?.[1] as number, g }
      },
      [other.id, POINT.lng, POINT.lat] as const,
    )
    expect(p.g, '地表の標高が取れている').toBeGreaterThan(500)
    console.log(`${other.label}: MapLibre (${ml.x.toFixed(1)}, ${ml.y.toFixed(1)}) / 他 (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`)
    expect(Math.hypot(ml.x - p.x, ml.y - p.y)).toBeLessThan(20)
  })
}

test('アイコンのクリックで Placemark が選択され、文書のチェックを外すと重ねる層から消える', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await expect.poll(() => debug(page, 'maplibre-map').then((m) => !!m), { timeout: 90_000, intervals: [1000] }).toBe(true)
  await dropText(page, 'i16.kml', ISSUE16)
  await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count, { timeout: 30_000 }).toBe(1)
  await setPose(page, '2d-maplibre', POSE)
  await page.waitForTimeout(10_000)
  expect(await selection(page)).toBeNull()
  await page.locator('.elev-pin .elev-icon').click()
  await expect.poll(() => selection(page)).toMatchObject({ path: [0] })
  // 文書のチェックを外す → 消える。戻す → 現れる
  const check = page.locator('.kml-entry > .kml-item input[type="checkbox"]').first()
  await check.uncheck()
  await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count).toBe(0)
  await expect(page.locator('.elev-pin')).toHaveCount(0)
  await check.check()
  await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count, { timeout: 30_000 }).toBe(1)
})

const SHAPES = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>E</name>
<Placemark><name>extruded</name><Style><LineStyle><color>ffff0000</color><width>3</width></LineStyle><PolyStyle><color>ff0000ff</color></PolyStyle></Style><Polygon><extrude>1</extrude><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>139.730,35.680,600 139.745,35.680,600 139.745,35.695,600 139.730,35.695,600 139.730,35.680,600</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>slab</name><Style><PolyStyle><color>ff00ffff</color></PolyStyle></Style><Polygon><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>139.750,35.680,900 139.765,35.680,900 139.765,35.695,900 139.750,35.695,900 139.750,35.680,900</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>air line</name><Style><LineStyle><color>ff00a5ff</color><width>5</width></LineStyle></Style><LineString><extrude>1</extrude><altitudeMode>relativeToGround</altitudeMode><coordinates>139.725,35.665,700 139.745,35.668,900 139.765,35.665,700</coordinates></LineString></Placemark>
<Placemark><name>ground</name><Style><LineStyle><color>ffffffff</color><width>4</width></LineStyle></Style><LineString><coordinates>139.725,35.660 139.765,35.660</coordinates></LineString></Placemark>
</Document></kml>`

test('高度つきの LineString（持ち上げた線・extrude の帯）と Polygon（fill-extrusion の角柱・薄い板・輪郭線）が描かれる。clamp の線は地表のレイヤーに残る', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await expect.poll(() => debug(page, 'maplibre-map').then((m) => !!m), { timeout: 90_000, intervals: [1000] }).toBe(true)
  await dropText(page, 'shapes.kml', SHAPES)
  await expect.poll(async () => (await debug(page, 'maplibre-elevated'))?.count, { timeout: 30_000 }).toBe(3) // 角柱・板・線
  await setPose(page, '2d-maplibre', { lng: 139.745, lat: 35.64, height: 4500, heading: 0, pitch: -50 })
  await page.waitForTimeout(10_000)
  // 重ねる層: 線の折れ線 1・輪郭線の輪 2（Polygon 2）・extrude の帯 1
  expect(await page.locator('.map-elevated-svg polyline.elev-line').count(), '持ち上げた線').toBe(1)
  expect(await page.locator('.map-elevated-svg polygon.elev-line').count(), 'Polygon の輪郭線').toBe(2)
  // fill-extrusion: 高度つきの Polygon 2 つを描くレイヤーがある。描画された面に、2 つの Polygon の kmlPath が含まれる
  const ext = await mapEval(page, (m) => {
    const layers = m.getStyle().layers.filter((l: any) => l.type === 'fill-extrusion' && /^kml-/.test(l.id)).map((l: any) => l.id)
    const feats = layers.length ? m.queryRenderedFeatures({ layers }) : []
    return { layers: layers.length, paths: [...new Set(feats.map((f: any) => f.properties.kmlPath))].sort() }
  })
  expect(ext.layers).toBeGreaterThan(0)
  expect(ext.paths).toEqual(['0', '1'])
  // clampToGround の線は、地表のレイヤー（line）に残る（高度つきの部品だけが、地表から外れる）
  const ground = await mapEval(page, (m) => {
    const src = Object.keys(m.getStyle().sources).find((s) => /^kml-[^-]+-[^-]+-[^-]+-[^-]+-[^-]+$/.test(s))
    return src ? [...new Set((m.querySourceFeatures(src) as any[]).map((f) => f.properties.kmlPath))] : [] // タイルをまたぐ地物は重複して返る
  })
  expect(ground).toEqual(['3'])
  // 画面に、角柱の赤・板の黄・線の橙が出ている（画素）
  const shot = (await page.screenshot()).toString('base64')
  const px = await page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let red = 0, yellow = 0, orange = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 90) red++
      else if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] < 90) yellow++
      else if (d[i] > 220 && d[i + 1] > 130 && d[i + 1] < 190 && d[i + 2] < 60) orange++
    }
    return { red, yellow, orange }
  }, shot)
  expect(px.red, '角柱（赤）').toBeGreaterThan(2000)
  expect(px.yellow, '薄い板（黄）').toBeGreaterThan(2000)
  expect(px.orange, '持ち上げた線（橙）').toBeGreaterThan(200)
})

test('clampToGround の目印・線・面は、従来どおり地表のレイヤーに出て、重ねる層には出ない（回帰）', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await expect.poll(() => debug(page, 'maplibre-map').then((m) => !!m), { timeout: 90_000, intervals: [1000] }).toBe(true)
  await dropText(
    page,
    'ground.kml',
    `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>G</name><Placemark><name>p</name><Point><coordinates>139.745,35.69,500</coordinates></Point></Placemark><Placemark><name>l</name><LineString><coordinates>139.7,35.6 139.8,35.7</coordinates></LineString></Placemark></Document></kml>`,
  )
  await page.waitForTimeout(6000)
  expect((await debug(page, 'maplibre-elevated')).count, '高度なし（clampToGround・高度は無視）は、重ねる層に出ない').toBe(0)
  const n = await mapEval(page, (m) => {
    const src = Object.keys(m.getStyle().sources).find((s) => /^kml-/.test(s))!
    return (m.querySourceFeatures(src) as any[]).length
  })
  expect(n).toBeGreaterThanOrEqual(2)
})
