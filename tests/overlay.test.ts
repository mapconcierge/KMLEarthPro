// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { overlayBounds, overlayCorners, groundOverlays } from '../src/kml/overlay'
import { parseKml } from '../src/kml/parse'
import { visiblePlacemarkKeys } from '../src/kml/region'
import { serializeKml } from '../src/kml/serialize'
import { featureBounds } from '../src/kml/target'
import { validateKmlSemantics } from '../src/kml/validate'
import type { GroundOverlay } from '../src/kml/types'

const kml = (body: string, attrs = '') =>
  `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"${attrs}><Document><name>d</name>${body}</Document></kml>`
const overlay = (inner: string, head = '<name>o</name>') => `<GroundOverlay>${head}${inner}</GroundOverlay>`
const BOX = '<LatLonBox><north>35.1</north><south>35.0</south><east>139.1</east><west>139.0</west></LatLonBox>'
const first = (xml: string) => groundOverlays(parseKml(xml))[0]?.overlay as GroundOverlay

describe('GroundOverlay のパース', () => {
  it('Icon の href・color・drawOrder・altitude・LatLonBox（rotation 含む）を読む', () => {
    const o = first(
      kml(
        overlay(
          `<color>80ffffff</color><drawOrder>3</drawOrder><Icon><href>a.png</href></Icon><altitude>10</altitude><altitudeMode>absolute</altitudeMode>` +
            `<LatLonBox><north>35.1</north><south>35.0</south><east>139.1</east><west>139.0</west><rotation>-20</rotation></LatLonBox>`,
        ),
      ),
    )
    expect(o).toMatchObject({
      kind: 'GroundOverlay',
      name: 'o',
      href: 'a.png',
      drawOrder: 3,
      altitude: 10,
      altitudeMode: 'absolute',
      box: { north: 35.1, south: 35.0, east: 139.1, west: 139.0, rotation: -20 },
    })
    expect(o.color).toEqual({ hex: '#ffffff', opacity: 0.502 })
    expect(o.quad).toBeUndefined()
  })
  it('gx:LatLonQuad も、KML 2.3 の LatLonQuad も 4 点を読む', () => {
    const q = '<{t}><coordinates>139,35 139.1,35 139.1,35.1 139,35.1</coordinates></{t}>'
    for (const t of ['gx:LatLonQuad', 'LatLonQuad']) {
      const o = first(kml(overlay(`<Icon><href>a.png</href></Icon>${q.replaceAll('{t}', t)}`)))
      expect(o.quad).toEqual([[139, 35, 0], [139.1, 35, 0], [139.1, 35.1, 0], [139, 35.1, 0]])
    }
  })
  it('欠けた LatLonBox・4 点でない Quad は無いものとして警告する（落ちない）', () => {
    const d1 = parseKml(kml(overlay('<Icon><href>a.png</href></Icon><LatLonBox><north>1</north></LatLonBox>')))
    expect((groundOverlays(d1)[0].overlay as GroundOverlay).box).toBeUndefined()
    expect(d1.warnings.join()).toContain('LatLonBox')
    const d2 = parseKml(kml(overlay('<gx:LatLonQuad><coordinates>1,1 2,2 3,3</coordinates></gx:LatLonQuad>')))
    expect((groundOverlays(d2)[0].overlay as GroundOverlay).quad).toBeUndefined()
    expect(d2.warnings.join()).toContain('LatLonQuad')
  })
  it('省略した値は undefined のまま（既定値を足さない）', () => {
    const o = first(kml(overlay(`<Icon><href>a.png</href></Icon>${BOX}`)))
    expect(o.color).toBeUndefined()
    expect(o.drawOrder).toBeUndefined()
    expect(o.altitudeMode).toBeUndefined()
    expect(o.box!.rotation).toBeUndefined()
  })
  it('フォルダ内の位置（path）と、祖先の visibility=0 を visible=false で返す', () => {
    const doc = parseKml(kml(`<Folder><visibility>0</visibility><Placemark><name>p</name></Placemark>${overlay(BOX)}</Folder>${overlay(BOX)}`))
    expect(groundOverlays(doc).map((f) => [f.path, f.visible])).toEqual([[[0, 1], false], [[1], true]])
  })
})

describe('保存の往復', () => {
  it('parse → serialize → parse で GroundOverlay が変わらない（LatLonBox）', () => {
    const src = kml(overlay(`<color>80ffffff</color><drawOrder>2</drawOrder><Icon><href>a.png</href></Icon><altitude>5</altitude><altitudeMode>relativeToGround</altitudeMode><LatLonBox><north>35.1</north><south>35.0</south><east>139.1</east><west>139.0</west><rotation>30</rotation></LatLonBox>`))
    const a = parseKml(src)
    const b = parseKml(serializeKml(a))
    expect(groundOverlays(b).map((f) => f.overlay)).toEqual(groundOverlays(a).map((f) => f.overlay))
  })
  it('Quad は gx:LatLonQuad として出し、名前空間を宣言する。Quad が無ければ宣言しない', () => {
    const withQuad = serializeKml(parseKml(kml(overlay('<Icon><href>a.png</href></Icon><LatLonQuad><coordinates>139,35 139.1,35 139.1,35.1 139,35.1</coordinates></LatLonQuad>'))))
    expect(withQuad).toContain('xmlns:gx="http://www.google.com/kml/ext/2.2"')
    expect(withQuad).toContain('<gx:LatLonQuad>')
    expect(groundOverlays(parseKml(withQuad))[0].overlay.quad).toHaveLength(4)
    expect(serializeKml(parseKml(kml(overlay(`<Icon><href>a.png</href></Icon>${BOX}`))))).not.toContain('xmlns:gx')
  })
  it('XSD の順序（color → drawOrder → Icon → altitude → altitudeMode → LatLonBox）で出す', () => {
    const out = serializeKml(parseKml(kml(overlay(`${BOX}<altitudeMode>absolute</altitudeMode><Icon><href>a.png</href></Icon><drawOrder>1</drawOrder><color>ffffffff</color>`))))
    const idx = ['<color>', '<drawOrder>', '<Icon>', '<altitudeMode>', '<LatLonBox>'].map((t) => out.indexOf(t))
    expect(idx.every((i) => i >= 0)).toBe(true)
    expect([...idx].sort((x, y) => x - y)).toEqual(idx)
  })
})

describe('overlayCorners（左上・右上・右下・左下）', () => {
  const box = (o: Partial<NonNullable<GroundOverlay['box']>> = {}): GroundOverlay => ({
    kind: 'GroundOverlay', visibility: true, open: false,
    box: { north: 10, south: 0, east: 10, west: 0, ...o },
  })
  const near = (a: number[][], b: number[][]) => a.forEach((p, i) => p.forEach((v, j) => expect(v).toBeCloseTo(b[i][j], 6)))

  it('回転 0 は範囲の 4 隅そのまま', () => {
    near(overlayCorners(box())!, [[0, 10], [10, 10], [10, 0], [0, 0]])
  })
  it('回転は反時計回り。赤道付近で 90° 回すと、左上は左下へ移る', () => {
    // 正方形（赤道上で 10°×10°。k≈cos5°）を 90° 反時計回りに回すと、元の左上（-,+）は左下（-,-）へ
    const c = overlayCorners(box({ rotation: 90 }))!
    expect(c[0][0]).toBeLessThan(5)
    expect(c[0][1]).toBeLessThan(5)
    expect(c[3][0]).toBeGreaterThan(5) // 元の左下は右下へ
    expect(c[3][1]).toBeLessThan(5)
  })
  it('高緯度でも、回した 4 隅の中心は範囲の中心のまま、辺の長さ（等方）は保たれる', () => {
    const o = box({ north: 61, south: 59, east: 12, west: 8, rotation: 30 })
    const c = overlayCorners(o)!
    const cx = c.reduce((s, p) => s + p[0], 0) / 4
    const cy = c.reduce((s, p) => s + p[1], 0) / 4
    expect(cx).toBeCloseTo(10, 6)
    expect(cy).toBeCloseTo(60, 6)
    const k = Math.cos((60 * Math.PI) / 180)
    const len = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * k, a[1] - b[1])
    expect(len(c[0], c[1])).toBeCloseTo(4 * k, 5) // 幅（経度 4° を cos 補正）
    expect(len(c[1], c[2])).toBeCloseTo(2, 5) // 高さ
  })
  it('Quad は左下・右下・右上・左上 → 左上・右上・右下・左下 に並べ替える', () => {
    const o: GroundOverlay = { kind: 'GroundOverlay', visibility: true, open: false, quad: [[0, 0, 0], [4, 0, 0], [3, 2, 0], [1, 2, 0]] }
    expect(overlayCorners(o)).toEqual([[1, 2], [3, 2], [4, 0], [0, 0]])
  })
  it('範囲が無ければ undefined。bounds は 4 隅の外接', () => {
    expect(overlayCorners({ kind: 'GroundOverlay', visibility: true, open: false })).toBeUndefined()
    const b = overlayBounds(box({ rotation: 45 }))!
    expect(b[0]).toBeLessThan(0)
    expect(b[2]).toBeGreaterThan(10)
  })
})

describe('他の機能との連携', () => {
  const doc = parseKml(kml(`<Folder><name>f</name>${overlay(BOX, '<name>a</name>')}</Folder>${overlay(BOX, '<name>b</name><visibility>0</visibility>')}`))
  it('featureBounds が GroundOverlay を含む（飛べる）', () => {
    const b = featureBounds(doc.root)!
    expect(b).toEqual([139.0, 35.0, 139.1, 35.1])
  })
  it('visiblePlacemarkKeys は見える GroundOverlay の path を返し、visibility=0 は除く', () => {
    const v = { west: 0, south: 0, east: 180, north: 80, widthPx: 1000, heightPx: 800 }
    expect([...visiblePlacemarkKeys(doc, v)]).toEqual(['0/0'])
  })
})

describe('意味検査', () => {
  const rules = (xml: string) => validateKmlSemantics(xml).map((i) => i.rule)
  it('正しい GroundOverlay は指摘なし', () => {
    expect(rules(kml(overlay(`<Icon><href>a.png</href></Icon>${BOX}`)))).toEqual([])
  })
  it('LatLonBox の north < south・範囲外の値・範囲も画像も無い、を警告する', () => {
    expect(rules(kml(overlay(`<Icon><href>a.png</href></Icon><LatLonBox><north>1</north><south>2</south><east>3</east><west>2</west></LatLonBox>`)))).toEqual(['KML-V011'])
    expect(rules(kml(overlay(`<Icon><href>a.png</href></Icon><LatLonBox><north>95</north><south>2</south><east>3</east><west>2</west></LatLonBox>`)))).toEqual(['KML-V011'])
    expect(rules(kml(overlay(BOX)))).toEqual(['KML-V012']) // Icon の href が無い
    expect(rules(kml(overlay('<Icon><href>a.png</href></Icon>')))).toEqual(['KML-V012']) // 範囲が無い
  })
})
