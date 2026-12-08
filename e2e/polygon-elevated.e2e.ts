import { expect, test } from '@playwright/test'
import { dropText, switchEngine } from './helpers'

/**
 * Navara: 高度つき・押し出した（extrude + relativeToGround）面の、色と輪郭線（Issue #14）。
 * - 塗りの色は、陰影で暗くならず、地表に貼る面と同じ明るさで出る（赤 ff0000ff）
 * - 半透明の実効の不透明度が、設定（0.5）に近い（Navara は設定より薄く出るので補正している。navara-opacity.ts）
 * - 輪郭線のみ（fill=0）でも、輪郭線（青）が描かれる。outline=0 なら描かれない
 */
const P = (ox: number, fill: string, poly: string, alt = 'relativeToGround', ext = 1) =>
  `<Placemark><Style><LineStyle><color>ffff0000</color><width>6</width></LineStyle><PolyStyle><color>${fill}</color>${poly}</PolyStyle></Style>` +
  `<Polygon><extrude>${ext}</extrude><altitudeMode>${alt}</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${138.70 + ox},35.34,2000 ${138.73 + ox},35.34,2000 ${138.73 + ox},35.37,2000 ${138.70 + ox},35.37,2000 ${138.70 + ox},35.34,2000</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
const CASES = [
  { name: 'A 塗りのみ（不透明）', ox: 0, fill: 'ff0000ff', poly: '<fill>1</fill><outline>0</outline>' },
  { name: 'B 輪郭線のみ', ox: 0.05, fill: 'ff0000ff', poly: '<fill>0</fill><outline>1</outline>' },
  { name: 'C 塗りのみ・半透明', ox: 0.10, fill: '800000ff', poly: '<fill>1</fill><outline>0</outline>' },
  { name: 'D 塗りも輪郭線もなし', ox: 0.15, fill: 'ff0000ff', poly: '<fill>0</fill><outline>0</outline>' },
]
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><LookAt><longitude>138.78</longitude><latitude>35.355</latitude><range>60000</range></LookAt>${CASES.map((c) => P(c.ox, c.fill, c.poly)).join('')}</Document></kml>`

test('Navara: 押し出した高度つきの面の色・輪郭線', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await switchEngine(page, '3d-navara', 'Navara 3D', 2000)
  await dropText(page, 'elevated.kml', KML)
  await page.waitForTimeout(14000)
  const shot = (await page.screenshot()).toString('base64')
  const r = await page.evaluate(
    async ([shot, cases]) => {
      const a = (window as any).__kmlEarthPro.camera.getState().access['3d-navara']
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
      return (cases as { ox: number }[]).map((cs) => {
        const p = a.project(138.715 + cs.ox, 35.355, 2000)
        const q = a.project(138.70 + cs.ox, 35.355, 2000)
        if (!p || !q) return null
        const px = (x: number, y: number) => Array.from(g.getImageData(Math.round((rect.left + x) * k), Math.round((rect.top + y) * k), 1, 1).data)
        // 面の中心の 1 画素と、面の範囲（余白つき）の青い画素数
        const d = g.getImageData(Math.round((rect.left + p[0] - 30) * k), Math.round((rect.top + p[1] - 60) * k), Math.round(60 * k), Math.round(120 * k)).data
        let blue = 0
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > d[i] + 80 && d[i + 2] > d[i + 1] + 50) blue++
        return { center: px(p[0], p[1]), blue }
      })
    },
    [shot, CASES] as const,
  )
  console.log('elevated', JSON.stringify(r))
  const [A, B, C, D] = r
  // A: 不透明の赤。陰影で暗くならない（R が十分高い）
  expect(A!.center[0]).toBeGreaterThan(190)
  expect(A!.center[1]).toBeLessThan(140)
  // C: 半透明（0.5）の実効の不透明度が、設定に近い。背景の緑成分 ≒196、不透明の赤 ≒99 → 0.5 なら ≒ 148（補正前は ≒ 172）
  expect(C!.center[0] - C!.center[2]).toBeGreaterThan(25)
  expect(C!.center[1]).toBeGreaterThan(120)
  expect(C!.center[1]).toBeLessThan(160)
  // B: 輪郭線（青）が描かれる。D（輪郭線なし）は描かれない
  expect(A!.blue).toBeLessThan(5)
  expect(B!.blue).toBeGreaterThan(30)
  expect(D!.blue).toBeLessThan(5)
})
