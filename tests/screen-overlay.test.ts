// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { parseKml } from '../src/kml/parse'
import { screenOverlayLayout, screenOverlays, screenOverlaySize } from '../src/kml/screen-overlay'
import { serializeKml } from '../src/kml/serialize'
import { validateKmlSemantics } from '../src/kml/validate'
import type { ScreenOverlay, Vec2 } from '../src/kml/types'

// 根拠: OGC KML 2.2（07-147r2）11.7 節。期待値は、仕様の例から手計算した値

const kml = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>${body}</Document></kml>`
const ov = (inner: string, head = '<name>o</name>') => `<ScreenOverlay>${head}<Icon><href>a.png</href></Icon>${inner}</ScreenOverlay>`
const first = (xml: string) => screenOverlays(parseKml(xml))[0].overlay

const make = (p: Partial<ScreenOverlay> = {}): ScreenOverlay => ({ kind: 'ScreenOverlay', visibility: true, open: false, ...p })
const v = (x: number, y: number, xunits: Vec2['xunits'] = 'fraction', yunits: Vec2['yunits'] = 'fraction'): Vec2 => ({ x, y, xunits, yunits })
const SCREEN = { w: 1000, h: 600 }

describe('ScreenOverlay のパースと保存', () => {
  it('Icon・color・drawOrder・overlayXY・screenXY・rotationXY・size・rotation を読む', () => {
    const o = first(kml(ov(
      '<overlayXY x="0.5" y="0.25" xunits="fraction" yunits="pixels"/><screenXY x="10" y="20" xunits="insetPixels" yunits="insetPixels"/>' +
        '<rotationXY x="0.5" y="0.5" xunits="fraction" yunits="fraction"/><size x="-1" y="0.2" xunits="fraction" yunits="fraction"/><rotation>-45</rotation>',
      '<name>o</name><color>80ffffff</color><drawOrder>3</drawOrder>',
    )))
    expect(o).toMatchObject({
      kind: 'ScreenOverlay', name: 'o', href: 'a.png', drawOrder: 3, rotation: -45,
      overlayXY: { x: 0.5, y: 0.25, xunits: 'fraction', yunits: 'pixels' },
      screenXY: { x: 10, y: 20, xunits: 'insetPixels', yunits: 'insetPixels' },
      rotationXY: { x: 0.5, y: 0.5 },
      size: { x: -1, y: 0.2 },
    })
    expect(o.color).toEqual({ hex: '#ffffff', opacity: 0.502 })
  })
  it('省略した値は undefined のまま（既定値を足さない）。不正な単位・数値は無いものとして扱う', () => {
    const o = first(kml(ov('<screenXY x="5"/><size x="abc" y="2" xunits="furlongs"/>')))
    expect(o.overlayXY).toBeUndefined()
    expect(o.rotation).toBeUndefined()
    expect(o.screenXY).toEqual({ x: 5, y: undefined, xunits: undefined, yunits: undefined })
    expect(o.size).toEqual({ x: undefined, y: 2, xunits: undefined, yunits: undefined })
  })
  it('parse → serialize → parse で変わらない。XSD の順序（Icon → overlayXY → screenXY → rotationXY → size → rotation）で出す', () => {
    const src = kml(ov(
      '<rotation>30</rotation><size x="100" y="0" xunits="pixels" yunits="pixels"/><rotationXY x="1" y="1"/><screenXY x="0.5" y="0.5" xunits="fraction" yunits="fraction"/><overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/>',
      '<name>o</name><drawOrder>2</drawOrder><color>ffffffff</color>',
    ))
    const a = parseKml(src)
    const out = serializeKml(a)
    expect(screenOverlays(parseKml(out)).map((f) => f.overlay)).toEqual(screenOverlays(a).map((f) => f.overlay))
    const idx = ['<color>', '<drawOrder>', '<Icon>', '<overlayXY', '<screenXY', '<rotationXY', '<size', '<rotation>'].map((t) => out.indexOf(t))
    expect(idx.every((i) => i >= 0)).toBe(true)
    expect([...idx].sort((x, y) => x - y)).toEqual(idx)
  })
  it('フォルダ内の位置（path）と、祖先の visibility=0 を visible=false で返す', () => {
    const doc = parseKml(kml(`<Folder><visibility>0</visibility>${ov('')}</Folder>${ov('')}${ov('', '<name>h</name><visibility>0</visibility>')}`))
    expect(screenOverlays(doc).map((f) => [f.path, f.visible])).toEqual([[[0, 0], false], [[1], true], [[2], false]])
  })
})

describe('意味検査', () => {
  const rules = (xml: string) => validateKmlSemantics(xml).map((i) => i.rule)
  it('screenXY と Icon の href があれば指摘なし', () => {
    expect(rules(kml(ov('<screenXY x="0" y="1" xunits="fraction" yunits="fraction"/>')))).toEqual([])
  })
  it('screenXY が無い（仕様 11.7.2 の should）・Icon の href が無い、を警告する', () => {
    expect(rules(kml(ov('')))).toEqual(['KML-V013'])
    expect(rules(kml('<ScreenOverlay><name>o</name><screenXY x="0" y="1" xunits="fraction" yunits="fraction"/></ScreenOverlay>'))).toEqual(['KML-V014'])
  })
})

describe('screenOverlaySize（size: -1 が元の寸法、0 が縦横比の維持、n が指定）', () => {
  const native = { w: 40, h: 20 }
  it('size が無ければ元の寸法。x=-1 y=-1 も元の寸法', () => {
    expect(screenOverlaySize(undefined, SCREEN, native)).toEqual(native)
    expect(screenOverlaySize(v(-1, -1), SCREEN, native)).toEqual(native)
  })
  it('仕様の例: 横は元のまま、縦は画面の 20%（x=-1 y=0.2 fraction）', () => {
    expect(screenOverlaySize(v(-1, 0.2), SCREEN, native)).toEqual({ w: 40, h: 120 })
  })
  it('仕様の例: 100px × 500px', () => {
    expect(screenOverlaySize(v(100, 500, 'pixels', 'pixels'), SCREEN, native)).toEqual({ w: 100, h: 500 })
  })
  it('0 は縦横比の維持: 両方 0 なら元の寸法、片方なら、もう一方から縦横比（2:1）で決める', () => {
    expect(screenOverlaySize(v(0, 0), SCREEN, native)).toEqual(native)
    expect(screenOverlaySize(v(0.25, 0), SCREEN, native)).toEqual({ w: 250, h: 125 }) // 幅は画面の 25%
    expect(screenOverlaySize(v(0, 300, 'pixels', 'pixels'), SCREEN, native)).toEqual({ w: 600, h: 300 })
    expect(screenOverlaySize(v(0, -1), SCREEN, native)).toEqual({ w: 40, h: 20 }) // 高さは元の寸法 → 幅も縦横比どおり
  })
  it('fraction は画面の幅・高さに掛ける。insetPixels は（画面 − 値）。画面が変われば追従する', () => {
    expect(screenOverlaySize(v(0.5, 0.5), { w: 800, h: 400 }, native)).toEqual({ w: 400, h: 200 })
    expect(screenOverlaySize(v(100, 50, 'insetPixels', 'insetPixels'), SCREEN, native)).toEqual({ w: 900, h: 550 })
  })
})

describe('screenOverlayLayout（位置・回転）', () => {
  const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)
  const native = { w: 60, h: 30 }

  it('仕様の例: 画面の中央（overlayXY = screenXY = 0.5, 0.5）', () => {
    const l = screenOverlayLayout(make({ overlayXY: v(0.5, 0.5), screenXY: v(0.5, 0.5) }), SCREEN, native)
    expect([l.left, l.top, l.width, l.height]).toEqual([470, 285, 60, 30])
  })
  it('仕様の例: 画面の左上（overlayXY = screenXY = 0, 1）と、右上（1, 1）', () => {
    const tl = screenOverlayLayout(make({ overlayXY: v(0, 1), screenXY: v(0, 1) }), SCREEN, native)
    expect([tl.left, tl.top]).toEqual([0, 0])
    const tr = screenOverlayLayout(make({ overlayXY: v(1, 1), screenXY: v(1, 1) }), SCREEN, native)
    expect([tr.left, tr.top]).toEqual([940, 0])
  })
  it('左下（0, 0）は、画面の左下に画像の左下が来る（y は上向き → CSS の top に換算）', () => {
    const l = screenOverlayLayout(make({ overlayXY: v(0, 0), screenXY: v(0, 0) }), SCREEN, native)
    expect([l.left, l.top]).toEqual([0, 570])
  })
  it('insetPixels: screenXY を右上から 16 px、overlayXY を画像の右上（1,1）にすると、画像の右上の角が画面の右・上から 16 px', () => {
    const l = screenOverlayLayout(make({ overlayXY: v(1, 1), screenXY: v(16, 16, 'insetPixels', 'insetPixels') }), SCREEN, { w: 40, h: 30 })
    expect([l.left, l.top]).toEqual([944, 16])
    expect(SCREEN.w - (l.left + l.width)).toBe(16)
  })
  it('overlayXY が pixels（画像の左下から）でも、insetPixels（画像の右上から）でも同じ点を指せる', () => {
    const a = screenOverlayLayout(make({ overlayXY: v(10, 5, 'pixels', 'pixels'), screenXY: v(100, 100, 'pixels', 'pixels') }), SCREEN, native)
    const b = screenOverlayLayout(make({ overlayXY: v(50, 25, 'insetPixels', 'insetPixels'), screenXY: v(100, 100, 'pixels', 'pixels') }), SCREEN, native)
    expect([a.left, a.top]).toEqual([b.left, b.top])
    expect([a.left, a.top]).toEqual([90, 600 - 95 - 30])
  })
  it('省略時の既定（仮定）: overlayXY・screenXY は左上、size は元の寸法、回転なし', () => {
    const l = screenOverlayLayout(make(), SCREEN, native)
    expect([l.left, l.top, l.width, l.height, l.cssRotateDeg]).toEqual([0, 0, 60, 30, -0])
  })
  it('要素はあるが属性が無いときは、vec2Type の既定値（x = y = 1、fraction）', () => {
    const l = screenOverlayLayout(make({ overlayXY: {}, screenXY: {} }), SCREEN, native)
    expect([l.left, l.top]).toEqual([1000 - 60, 0]) // 画像の右上を、画面の右上へ
  })
  it('回転は反時計回り（CSS の rotate は時計回りが正なので、符号を反転）。中心は rotationXY（画面に対する点）', () => {
    const o = make({ overlayXY: v(0.5, 0.5), screenXY: v(0.75, 0.5), rotationXY: v(0.75, 0.5), rotation: 30 })
    const l = screenOverlayLayout(o, SCREEN, native)
    expect(l.cssRotateDeg).toBe(-30)
    // 回転の中心 = 画像の中心（画像の左上を原点に (30, 15)）
    near(l.originX, 30)
    near(l.originY, 15)
  })
  it('rotationXY の既定は画面の中心 (0.5, 0.5)。画像が隅にあれば、中心は画像の外（画像の左上を原点にした px で負・大きな値）', () => {
    const l = screenOverlayLayout(make({ overlayXY: v(0, 1), screenXY: v(0, 1), rotation: 90 }), SCREEN, native)
    expect([l.originX, l.originY]).toEqual([500, 300])
  })
  it('rotationXY が pixels・insetPixels でも、画面に対する点として換算する', () => {
    const base = { overlayXY: v(0, 0), screenXY: v(100, 100, 'pixels', 'pixels'), rotation: 10 }
    const a = screenOverlayLayout(make({ ...base, rotationXY: v(100, 100, 'pixels', 'pixels') }), SCREEN, native)
    near(a.originX, 0)
    near(a.originY, native.h) // 画像の左下の角
    const b = screenOverlayLayout(make({ ...base, rotationXY: v(900, 500, 'insetPixels', 'insetPixels') }), SCREEN, native)
    near(b.originX, 0)
    near(b.originY, native.h)
  })
  it('画面の大きさが変わっても、fraction の位置は追従する（中央は常に中央）', () => {
    const o = make({ overlayXY: v(0.5, 0.5), screenXY: v(0.5, 0.5) })
    for (const s of [{ w: 1000, h: 600 }, { w: 640, h: 480 }, { w: 1920, h: 1080 }]) {
      const l = screenOverlayLayout(o, s, native)
      near(l.left + l.width / 2, s.w / 2)
      near(l.top + l.height / 2, s.h / 2)
    }
  })
})
