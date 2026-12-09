import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, switchEngine } from './helpers'

/**
 * ポリゴンの塗りつぶし・輪郭線（KML の PolyStyle の fill / outline と、LineStyle の色・幅）が、描画に反映される。
 * 塗り（不透明な青）と輪郭線（赤）の画素を、描かれた画面で数える。Navara は、面のマテリアルがフィーチャごとの輪郭線を持てないので、
 * 輪郭線を別の線として描いている（polygonOutlines）。Cesium は、地面に貼った面の輪郭線を描けない（既存の制限）ので、塗りだけを確かめる
 */

const P = (name: string, ox: number, poly: string) =>
  `<Placemark><name>${name}</name><Style><LineStyle><color>ff0000ff</color><width>6</width></LineStyle><PolyStyle><color>ffe5881e</color>${poly}</PolyStyle></Style>` +
  `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${139.760 + ox},35.678,0 ${139.766 + ox},35.678,0 ${139.766 + ox},35.684,0 ${139.760 + ox},35.684,0 ${139.760 + ox},35.678,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.775</longitude><latitude>35.681</latitude><range>2600</range></LookAt>
${P('fill+outline', 0, '<fill>1</fill><outline>1</outline>')}
${P('fill only', 0.010, '<fill>1</fill><outline>0</outline>')}
${P('outline only', 0.020, '<fill>0</fill><outline>1</outline>')}
</Document></kml>`

const ENGINES = [
  { id: '3d-navara', label: 'Navara 3D', outlines: true },
  { id: '2d-maplibre', label: 'MapLibre GL JS', outlines: true },
  { id: '3d-cesium', label: 'CesiumJS', outlines: false },
] as const

/** 3 つの面（A: 塗り+輪郭線、B: 塗りのみ、C: 輪郭線のみ）それぞれの、塗り（青）の画素数と、輪郭線（赤）の画素数 */
async function count(page: Page, engine: string) {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([shot, e]) => {
      const a = (window as any).__kmlEarthPro.camera.getState().access[e as string]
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
      const at = (lng: number, lat: number) => {
        const p = a.project(lng, lat, 40)
        return p ? { x: rect.left + p[0], y: rect.top + p[1] } : null
      }
      /** 中心 (x, y) の周り（半幅 r px）の、青い画素・赤い画素の数 */
      const scan = (x: number, y: number, r: number) => {
        const d = g.getImageData(Math.round((x - r) * k), Math.round((y - r) * k), Math.round(2 * r * k), Math.round(2 * r * k)).data
        let blue = 0, red = 0
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 2] > d[i] + 25 && d[i + 2] > d[i + 1] + 8) blue++
          if (d[i] > d[i + 1] + 45 && d[i] > d[i + 2] + 45) red++
        }
        return { blue, red }
      }
      const out: Record<string, { fill: number; outline: number }> = {}
      for (const [name, ox] of [['A', 0], ['B', 0.01], ['C', 0.02]] as const) {
        const c0 = at(139.763 + ox, 35.681)
        const w = at(139.760 + ox, 35.681)
        const s = at(139.763 + ox, 35.678)
        if (!c0 || !w || !s) continue
        // 塗り: 面の中心の周り。輪郭線: 西の辺・南の辺の中点の周り（辺に沿って細長いので、近くを広めに）
        out[name] = { fill: scan(c0.x, c0.y, 30).blue, outline: scan(w.x, w.y, 14).red + scan(s.x, s.y, 14).red }
      }
      return out
    },
    [shot, engine] as const,
  )
}

for (const eng of ENGINES) {
  test(`${eng.label}: ポリゴンの塗りつぶし・輪郭線のオン/オフが描画に反映される`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'A.kml', KML)
    await page.waitForTimeout(10_000)
    const r = await count(page, eng.id)
    // A: 塗りも輪郭線もある
    expect(r.A.fill, 'A の塗り').toBeGreaterThan(200)
    // B: 塗りだけ（輪郭線なし）
    expect(r.B.fill, 'B の塗り').toBeGreaterThan(200)
    // C: 輪郭線だけ（塗りなし）。Cesium は輪郭線を描けない
    // 背景に青っぽい画素が混じる（Cesium は実時刻の太陽光で陰影がつくので、時間帯で背景の色が変わる）ため、塗りありの 10% 未満（下限 40）で判定する
    expect(r.C.fill, 'C の塗り（fill=0）').toBeLessThan(Math.max(40, Math.min(r.A.fill, r.B.fill) * 0.1))
    if (eng.outlines) {
      expect(r.A.outline, 'A の輪郭線').toBeGreaterThan(15)
      expect(r.B.outline, 'B の輪郭線（outline=0）').toBeLessThan(5)
      expect(r.C.outline, 'C の輪郭線').toBeGreaterThan(15)
    }
  })
}
