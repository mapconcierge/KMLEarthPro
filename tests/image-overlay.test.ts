// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { boxToQuad } from '../src/kml/georef'
import { commitOverlayDraft } from '../src/kml/entry-actions'
import { updateOverlayAt } from '../src/kml/doc-edit'
import {
  colorToOpacity, geomFromOverlay, geomFromQuad, geomQuad, geomToOverlayFields, imageKind, newGroundOverlay, opacityToColor, uniqueImagePath, type OverlayGeom,
} from '../src/kml/image-overlay'
import { overlayCorners } from '../src/kml/overlay'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import type { GroundOverlay } from '../src/kml/types'
import { PENDING_ID, useKmlStore } from '../src/store/kmlStore'
import { fitOf, useOverlayDraft, type OverlayDraft } from '../src/store/overlayDraftStore'

const BOX: OverlayGeom = { kind: 'box', box: { north: 36, south: 35, east: 140, west: 139, rotation: 0 } }
const ROT: OverlayGeom = { kind: 'box', box: { north: 36, south: 35, east: 140, west: 139, rotation: 30 } }
const QUAD: OverlayGeom = { kind: 'quad', quad: [[139, 35], [140, 35], [139.9, 36], [139.1, 36]] }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

describe('範囲（box / quad）', () => {
  it('矩形は box のまま、台形は quad。4 隅の順は 左下・右下・右上・左上', () => {
    expect(geomFromQuad(boxToQuad(BOX.kind === 'box' ? BOX.box : (null as never)))).toEqual(BOX)
    expect(geomFromQuad(QUAD.kind === 'quad' ? QUAD.quad : (null as never)).kind).toBe('quad')
    expect(geomQuad(BOX)[2]).toEqual([140, 36])
  })
  it('GroundOverlay のフィールドは、box か quad のどちらか一方だけ。回転 0 は rotation を持たない', () => {
    expect(geomToOverlayFields(BOX)).toEqual({ box: { north: 36, south: 35, east: 140, west: 139 }, quad: undefined })
    expect(geomToOverlayFields(ROT).box?.rotation).toBe(30)
    const q = geomToOverlayFields(QUAD)
    expect(q.box).toBeUndefined()
    expect(q.quad).toHaveLength(4)
  })
  it('既存の GroundOverlay の範囲を読む（box・quad・無し）', () => {
    const base = { kind: 'GroundOverlay', visibility: true, open: false } as GroundOverlay
    expect(geomFromOverlay({ ...base, box: { north: 1, south: 0, east: 1, west: 0 } })).toEqual({ kind: 'box', box: { north: 1, south: 0, east: 1, west: 0, rotation: 0 } })
    expect(geomFromOverlay({ ...base, quad: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] })?.kind).toBe('quad')
    expect(geomFromOverlay(base)).toBeNull()
  })
  it('描画側（overlayCorners）が、作った範囲の 4 隅と同じ 4 隅を返す（box・回転つき box・quad）', () => {
    for (const g of [BOX, ROT, QUAD]) {
      const o = newGroundOverlay({ name: 'o', description: '', href: 'a.png', opacity: 1, geom: g })
      const c = overlayCorners(o)! // 左上・右上・右下・左下
      const q = geomQuad(g)
      for (const [i, j] of [[0, 3], [1, 2], [2, 1], [3, 0]]) {
        expect(c[i][0]).toBeCloseTo(q[j][0], 9)
        expect(c[i][1]).toBeCloseTo(q[j][1], 9)
      }
    }
  })
})

describe('不透明度・画像ファイル', () => {
  it('不透明（1）は色を持たない。半透明は、色のアルファ。既存の色（hex）は保つ', () => {
    expect(opacityToColor(1)).toBeUndefined()
    expect(opacityToColor(0.4)).toEqual({ hex: '#ffffff', opacity: 0.4 })
    expect(opacityToColor(0.5, { hex: '#ff0000', opacity: 1 })).toEqual({ hex: '#ff0000', opacity: 0.5 })
    expect(colorToOpacity(undefined)).toBe(1)
    expect(colorToOpacity({ hex: '#ffffff', opacity: 0.25 })).toBe(0.25)
  })
  it('対応する画像の形式（TIFF は対象外）', () => {
    expect(imageKind('a.PNG')).toEqual({ ext: 'png', mime: 'image/png' })
    expect(imageKind('a.jpeg')?.mime).toBe('image/jpeg')
    expect(imageKind('noext', 'image/webp')).toEqual({ ext: 'webp', mime: 'image/webp' })
    expect(imageKind('map.tif')).toBeNull()
    expect(imageKind('map.tiff', 'image/tiff')).toBeNull()
  })
  it('同梱パス: files/ の下。区切り・記号を除き、既存と衝突しない（-2, -3…）', () => {
    expect(uniqueImagePath('古地図.PNG', undefined)).toBe('files/古地図.png')
    expect(uniqueImagePath('C:\\work\\a b/c?.jpg', {})).toBe('files/c_.jpg')
    expect(uniqueImagePath('a.png', { 'files/a.png': 1 })).toBe('files/a-2.png')
    expect(uniqueImagePath('a.png', { 'files/a.png': 1, 'files/a-2.png': 1 })).toBe('files/a-3.png')
    expect(uniqueImagePath('', {})).toBe('files/image')
  })
})

describe('保存して読み直せる', () => {
  it('box（回転つき）・quad・半透明の GroundOverlay が、KML に出して読み直すと同じ', () => {
    for (const g of [BOX, ROT, QUAD]) {
      const o = newGroundOverlay({ name: '名前', description: '説明', href: 'files/a.png', opacity: 0.6, geom: g })
      const doc = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>D</name></Document></kml>`)
      doc.root.children.push(o)
      const back = parseKml(serializeKml(doc)).root.children[0] as GroundOverlay
      expect(back).toMatchObject({ kind: 'GroundOverlay', name: '名前', description: '説明', href: 'files/a.png' })
      expect(back.color?.opacity).toBeCloseTo(0.6, 2)
      expect(geomFromOverlay(back)!.kind).toBe(g.kind)
      const a = geomQuad(geomFromOverlay(back)!)
      const b = geomQuad(g)
      for (let i = 0; i < 4; i++) {
        expect(a[i][0]).toBeCloseTo(b[i][0], 6)
        expect(a[i][1]).toBeCloseTo(b[i][1], 6)
      }
    }
  })
})

const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name><Folder><name>F</name><open>1</open></Folder>
<GroundOverlay><name>old</name><Icon><href>http://example.com/o.png</href></Icon><color>80ffffff</color><LatLonBox><north>36</north><south>35</south><east>140</east><west>139</west></LatLonBox></GroundOverlay></Document></kml>`
const draftOf = (o: Partial<OverlayDraft>): OverlayDraft => ({
  target: { kind: 'doc', entryId: 'A', folderPath: [] },
  name: '新しい画像', description: '', image: { kind: 'file', name: 'map.png', mime: 'image/png', bytes: PNG, url: 'blob:x', width: 800, height: 600 },
  opacity: 0.5, geom: BOX, mode: 'handles', lockAspect: true, free: false, gcps: [], gcpModel: 'affine', anchor: { lng: 139.5, lat: 35.5, widthDeg: 0.1 }, heights: [0, 0, 0, 0], past: [], future: [], ...o,
})

describe('確定（commitOverlayDraft）', () => {
  beforeEach(() => {
    useOverlayDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }], folders: [], selection: null })
  })
  it('KML レイヤーのフォルダへ: GroundOverlay が入り、画像は files/ に同梱され、resources に Blob URL が入る。下書きは閉じる', () => {
    useOverlayDraft.setState({ draft: draftOf({ target: { kind: 'doc', entryId: 'A', folderPath: [0] } }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(true)
    expect(useOverlayDraft.getState().draft).toBeNull()
    const e = useKmlStore.getState().entries[0]
    const o = featureAtPath(e.doc!, [0, 0]) as GroundOverlay
    expect(o).toMatchObject({ kind: 'GroundOverlay', name: '新しい画像', href: 'files/map.png' })
    expect(o.color?.opacity).toBe(0.5)
    expect(o.box).toMatchObject({ north: 36, south: 35 })
    expect(Object.keys(e.files!)).toEqual(['files/map.png'])
    expect(e.resources!['files/map.png']).toBe('blob:x')
    // KMZ として保存できる（同梱ファイルがある）
    expect(e.file!.name).toMatch(/\.kmz$/)
  })
  it('同じ名前の画像を、続けて追加しても、同梱パスが衝突しない', () => {
    for (let i = 0; i < 2; i++) {
      // 確定すると、エントリの ID が新しくなる（置き換え）。下書きは、そのときの ID で始める
      useOverlayDraft.setState({ draft: draftOf({ target: { kind: 'doc', entryId: useKmlStore.getState().entries[0].id, folderPath: [] } }) })
      expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(true)
    }
    expect(Object.keys(useKmlStore.getState().entries[0].files!).sort()).toEqual(['files/map-2.png', 'files/map.png'])
  })
  it('URL の画像: そのまま href（同梱しない）。自由変形（台形）は quad で入る', () => {
    useOverlayDraft.setState({ draft: draftOf({ image: { kind: 'url', url: 'https://example.com/m.png', width: 10, height: 10 }, geom: QUAD }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(true)
    const e = useKmlStore.getState().entries[0]
    const o = featureAtPath(e.doc!, [2]) as GroundOverlay // フォルダ・既存の GroundOverlay の次
    expect(o.href).toBe('https://example.com/m.png')
    expect(o.quad).toHaveLength(4)
    expect(o.box).toBeUndefined()
    expect(e.files).toBeUndefined()
  })
  it('パネルのフォルダへ: 新しい KML レイヤーとして置かれる', () => {
    useOverlayDraft.setState({ draft: draftOf({ target: { kind: 'panel', folderId: PENDING_ID } }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(true)
    const entries = useKmlStore.getState().entries
    expect(entries).toHaveLength(2)
    const added = entries.find((e) => e.id !== 'A')!
    expect(added.name).toBe('新しい画像')
    expect((added.doc!.root.children[0] as GroundOverlay).href).toBe('files/map.png')
  })
  it('既存の GroundOverlay の編集: 名前・範囲・不透明度だけを書き換える（href はそのまま）。キャンセルでは変わらない', () => {
    useOverlayDraft.setState({
      draft: draftOf({
        target: { kind: 'edit', entryId: 'A', path: [1] },
        image: { kind: 'existing', href: 'http://example.com/o.png', url: 'http://example.com/o.png', width: 10, height: 10 },
        name: '編集後', geom: ROT, opacity: 1,
      }),
    })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(true)
    const o = featureAtPath(useKmlStore.getState().entries[0].doc!, [1]) as GroundOverlay
    expect(o).toMatchObject({ name: '編集後', href: 'http://example.com/o.png' })
    expect(o.color).toBeUndefined() // 不透明
    expect(o.box?.rotation).toBe(30)
  })
  it('画像・範囲が無い・NetworkLink の先は、確定できない（下書きは残る）', () => {
    useOverlayDraft.setState({ draft: draftOf({ image: null }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(false)
    useOverlayDraft.setState({ draft: draftOf({ geom: null }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(false)
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }, { id: 'd', name: 'd', status: 'loaded', doc: parseKml(KML), parent: { id: 'A', path: [0] } }] })
    useOverlayDraft.setState({ draft: draftOf({ target: { kind: 'doc', entryId: 'd', folderPath: [] } }) })
    expect(commitOverlayDraft(useOverlayDraft.getState().draft!)).toBe(false)
    expect(useOverlayDraft.getState().draft).not.toBeNull()
  })
})

describe('updateOverlayAt', () => {
  it('GroundOverlay だけを編集できる。空の名前は変えない・空の説明は取り除く。box ↔ quad の切替で、もう一方を消す', () => {
    const doc = parseKml(KML)
    const next = updateOverlayAt(doc, [1], { name: ' ', description: '', geom: QUAD, opacity: 0.3 })!
    const o = featureAtPath(next, [1]) as GroundOverlay
    expect(o.name).toBe('old')
    expect(o.description).toBeUndefined()
    expect(o.quad).toHaveLength(4)
    expect(o.box).toBeUndefined()
    expect(o.color).toMatchObject({ hex: '#ffffff', opacity: 0.3 })
    expect(updateOverlayAt(doc, [0], { name: 'x', description: '', geom: BOX, opacity: 1 })).toBeNull() // フォルダ
    expect(updateOverlayAt(doc, [9], { name: 'x', description: '', geom: BOX, opacity: 1 })).toBeNull()
  })
})

describe('下書きのストア', () => {
  beforeEach(() => useOverlayDraft.setState({ draft: null }))
  const S = () => useOverlayDraft.getState()
  const start = () => S().start({ kind: 'panel', folderId: PENDING_ID }, { lng: 139.5, lat: 35.5, widthDeg: 0.1 }, { geom: BOX, image: { kind: 'url', url: 'u', width: 800, height: 600 } })
  it('位置の編集は、履歴（Undo / Redo）に積む。新しい編集で Redo は捨てる。ドラッグは、動かなければ積まない', () => {
    start()
    S().setGeom(ROT)
    S().setGeom(QUAD)
    expect(S().draft!.past).toHaveLength(2)
    S().undo()
    expect(S().draft!.geom).toEqual(ROT)
    S().redo()
    expect(S().draft!.geom).toEqual(QUAD)
    S().undo()
    S().setGeom(BOX)
    expect(S().draft!.future).toHaveLength(0)
    S().beginDrag()
    S().endDrag(false) // 動かさなかった
    expect(S().draft!.past).toHaveLength(2)
    S().beginDrag()
    S().dragGeom(ROT)
    S().endDrag(true)
    expect(S().draft!.past).toHaveLength(3)
    expect(S().draft!.geom).toEqual(ROT)
  })
  it('コントロールポイント: 未完の組（画像の点だけ）→ 地図の点で完成。3 点で、範囲が当てはめで決まる（長方形なら box）', () => {
    start()
    S().patch({ mode: 'control-points' })
    const truth = (u: number, v: number) => [139 + (u / 800) * 0.4, 35.3 - (v / 600) * 0.3] as const
    for (const [u, v] of [[100, 100], [700, 150], [300, 500]]) {
      S().addImagePoint(u, v)
      expect(S().draft!.gcps.at(-1)).toEqual({ u, v })
      S().setPendingMapPoint(...truth(u, v))
    }
    const d = S().draft!
    expect(d.gcps).toHaveLength(3)
    expect(fitOf(d)).not.toBeNull()
    expect(d.geom!.kind).toBe('box')
    if (d.geom!.kind === 'box') {
      expect(d.geom!.box.west).toBeCloseTo(139, 6)
      expect(d.geom!.box.east).toBeCloseTo(139.4, 6)
      expect(d.geom!.box.south).toBeCloseTo(35, 6)
      expect(d.geom!.box.north).toBeCloseTo(35.3, 6)
    }
    // 点を動かすと、範囲が追従する。削除で点が足りなくなると、範囲はそのまま
    S().moveGcpMap(0, truth(100, 100)[0] + 0.01, truth(100, 100)[1])
    expect(S().draft!.geom).not.toEqual(d.geom)
    const before = S().draft!.geom
    S().removeGcp(1)
    expect(S().draft!.geom).toEqual(before)
  })
  it('未完の組は 1 つだけ（画像の点を続けて打つと、置き換わる）', () => {
    start()
    S().addImagePoint(1, 1)
    S().addImagePoint(2, 2)
    expect(S().draft!.gcps).toEqual([{ u: 2, v: 2 }])
  })
})
