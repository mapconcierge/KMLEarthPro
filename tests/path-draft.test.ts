// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { updatePlacemarkAt } from '../src/kml/doc-edit'
import { canCommitPath, commitPathDraft, startPathDraft, startPathEdit } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import {
  closeRing, DEFAULT_PATH_NAME, DEFAULT_PATH_STYLE, DEFAULT_POLYGON_NAME, distanceBetween, formatArea, formatDistance, HISTORY_LIMIT, lineStyleFromSpec, midpoint, minPoints, newPathPlacemark, newPolygonPlacemark, openRing, pathLength, pathSpecFromStyle, pointsToCoords, polygonArea, pushHistory,
} from '../src/kml/path'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import { isGeometryEditing } from '../src/store/geometryEdit'
import { PENDING_ID, useKmlStore } from '../src/store/kmlStore'
import { usePathDraft } from '../src/store/pathDraftStore'

const pt = (lng: number, lat: number) => ({ lng, lat, height: 0 })
const S = () => usePathDraft.getState()
const pts = () => S().draft!.points.map((p) => [p.lng, p.lat])

describe('距離・中点・スタイル（純関数）', () => {
  it('2 点間の距離（既知の値: 赤道上の経度 1° ≒ 111.2 km、東京〜大阪 ≒ 400 km）', () => {
    expect(distanceBetween({ lng: 0, lat: 0 }, { lng: 1, lat: 0 })).toBeCloseTo(111_195, -2)
    expect(distanceBetween({ lng: 139.7671, lat: 35.6812 }, { lng: 135.4959, lat: 34.7025 }) / 1000).toBeGreaterThan(390)
    expect(distanceBetween({ lng: 139.7671, lat: 35.6812 }, { lng: 135.4959, lat: 34.7025 }) / 1000).toBeLessThan(410)
    expect(distanceBetween({ lng: 1, lat: 2 }, { lng: 1, lat: 2 })).toBe(0)
  })
  it('パスの長さ: 0・1 点は 0、複数区間は区間の和', () => {
    expect(pathLength([])).toBe(0)
    expect(pathLength([{ lng: 1, lat: 1 }])).toBe(0)
    const a = { lng: 0, lat: 0 }, b = { lng: 1, lat: 0 }, c = { lng: 1, lat: 1 }
    expect(pathLength([a, b, c])).toBeCloseTo(distanceBetween(a, b) + distanceBetween(b, c), 6)
  })
  it('距離の表示: 1 km 未満は m、以上は km', () => {
    expect(formatDistance(12.34)).toBe('12.3 m')
    expect(formatDistance(250)).toBe('250 m')
    expect(formatDistance(1234)).toBe('1.234 km')
    expect(formatDistance(25_000)).toBe('25.00 km')
  })
  it('中点（日付変更線をまたぐときは、短い側）', () => {
    expect(midpoint({ lng: 0, lat: 0, height: 0 }, { lng: 10, lat: 20, height: 100 })).toEqual({ lng: 5, lat: 10, height: 50 })
    expect(midpoint({ lng: 179, lat: 0, height: 0 }, { lng: -179, lat: 0, height: 0 }).lng).toBeCloseTo(180, 6)
  })
  it('既定は黄色・幅 2。Style に出して読み戻せる', () => {
    expect(DEFAULT_PATH_STYLE()).toEqual({ color: '#ffff00', opacity: 1, width: 2, fillColor: '#ffff00', fillOpacity: 0.4, fill: true, outline: true })
    expect(DEFAULT_PATH_NAME).toBe('無題 - パス')
    const spec = { ...DEFAULT_PATH_STYLE(), color: '#00ff00', opacity: 0.5, width: 5 }
    const st = lineStyleFromSpec(spec)
    expect(st.line).toEqual({ color: { hex: '#00ff00', opacity: 0.5 }, width: 5 })
    expect(st.poly).toBeUndefined() // 線には、塗りのスタイルは付かない
    expect(pathSpecFromStyle(st)).toMatchObject({ color: '#00ff00', opacity: 0.5, width: 5 })
    expect(pathSpecFromStyle(undefined)).toBeNull()
    expect(pathSpecFromStyle({ icon: { href: 'x' } })).toBeNull()
  })
  it('履歴は上限を超えたら、古い手から捨てる', () => {
    let past: ReturnType<typeof pushHistory> = []
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) past = pushHistory(past, { points: [pt(i, 0)], selected: null })
    expect(past).toHaveLength(HISTORY_LIMIT)
    expect(past[0].points[0].lng).toBe(5)
  })
  it('newPathPlacemark: LineString（地面に貼る・tessellate）。KML に出して読み直せる。高度は保つ（既存）・新しい点は 0', () => {
    const pm = newPathPlacemark('線', '説明', [{ ...pt(1, 2), altitude: 30 }, pt(3, 4)], DEFAULT_PATH_STYLE())
    expect(pm.geometry).toEqual({ type: 'LineString', coordinates: [[1, 2, 30], [3, 4, 0]], altitudeMode: 'clampToGround', extrude: false, tessellate: true })
    const doc = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name></Document></kml>')
    const re = parseKml(serializeKml({ ...doc, root: { ...doc.root, children: [pm] } }))
    const f = featureAtPath(re, [0]) as { name: string; geometry: { type: string; coordinates: number[][]; tessellate: boolean }; style: { line: { width: number; color: { hex: string } } } }
    expect(f).toMatchObject({ name: '線', geometry: { type: 'LineString', tessellate: true }, style: { line: { width: 2, color: { hex: '#ffff00' } } } })
    expect(f.geometry.coordinates).toEqual([[1, 2, 30], [3, 4, 0]])
    expect(pointsToCoords([pt(1, 2)])).toEqual([[1, 2, 0]])
  })
})

describe('下書きのストア（点の編集と Undo / Redo）', () => {
  beforeEach(() => usePathDraft.setState({ draft: null }))
  const start = () => S().start({ kind: 'panel', folderId: PENDING_ID })

  it('追加・挿入・削除・全消去と、Undo / Redo', () => {
    start()
    expect(isGeometryEditing()).toBe(true)
    S().addPoint(pt(0, 0))
    S().addPoint(pt(10, 0))
    S().addPoint(pt(20, 0))
    expect(pts()).toEqual([[0, 0], [10, 0], [20, 0]])
    expect(S().draft!.selected).toBe(2) // 追加した点が選択される
    S().insertPoint(1, pt(5, 5))
    expect(pts()).toEqual([[0, 0], [5, 5], [10, 0], [20, 0]])
    expect(S().draft!.selected).toBe(1)
    S().deletePoint(1)
    expect(pts()).toEqual([[0, 0], [10, 0], [20, 0]])
    S().clear()
    expect(pts()).toEqual([])
    // Undo を順に（全消去 → 削除 → 挿入 → 追加…）
    S().undo()
    expect(pts()).toEqual([[0, 0], [10, 0], [20, 0]])
    S().undo()
    expect(pts()).toEqual([[0, 0], [5, 5], [10, 0], [20, 0]])
    S().undo()
    S().undo()
    expect(pts()).toEqual([[0, 0], [10, 0]])
    // Redo
    S().redo()
    expect(pts()).toEqual([[0, 0], [10, 0], [20, 0]])
    // 新しい編集で、Redo の履歴は捨てる
    S().addPoint(pt(30, 0))
    expect(S().draft!.future).toHaveLength(0)
    expect(S().draft!.points).toHaveLength(4)
  })
  it('Undo・Redo の限界で何も起きない。選択も戻る', () => {
    start()
    S().undo()
    S().redo()
    expect(S().draft!.points).toEqual([])
    S().addPoint(pt(1, 1))
    S().addPoint(pt(2, 2))
    S().select(0)
    S().undo()
    expect(pts()).toEqual([[1, 1]])
    expect(S().draft!.selected).toBe(0)
    S().redo()
    expect(pts()).toEqual([[1, 1], [2, 2]])
    expect(S().draft!.selected).toBe(0) // Redo は、Undo した時点の状態（選択も）に戻る
  })
  it('ドラッグ: 開始で 1 手を積み、動きの途中は積まない。動かなければ取り消す（クリックで履歴を汚さない）。動いたときだけ Redo を捨てる', () => {
    start()
    S().addPoint(pt(0, 0))
    S().addPoint(pt(10, 0))
    S().beginMove()
    S().movePoint(0, pt(1, 1))
    S().movePoint(0, pt(2, 2))
    S().movePoint(0, pt(3, 3))
    S().endMove(true)
    expect(S().draft!.past).toHaveLength(3) // 追加 2 + ドラッグ 1
    S().undo()
    expect(pts()).toEqual([[0, 0], [10, 0]]) // ドラッグ全体が 1 手
    S().redo()
    expect(pts()).toEqual([[3, 3], [10, 0]])
    // クリックだけ（動かない）
    const before = S().draft!.past.length
    S().beginMove()
    S().endMove(false)
    expect(S().draft!.past).toHaveLength(before)
    // 動いたら、Redo の履歴を捨てる
    S().undo()
    expect(S().draft!.future).toHaveLength(1)
    S().beginMove()
    S().movePoint(1, pt(9, 9))
    S().endMove(true)
    expect(S().draft!.future).toHaveLength(0)
  })
  it('範囲外の削除は無視。名前・説明・スタイルは履歴の対象外。新規は styleTouched、既存の編集は触るまで false', () => {
    start()
    S().addPoint(pt(0, 0))
    S().deletePoint(5)
    S().deletePoint(-1)
    expect(S().draft!.points).toHaveLength(1)
    S().patch({ name: 'x', description: 'y' })
    expect(S().draft!.past).toHaveLength(1) // 追加の 1 手のみ
    expect(S().draft!.styleTouched).toBe(true)
    S().start({ kind: 'edit', entryId: 'A', path: [0] })
    expect(S().draft!.styleTouched).toBe(false)
    S().patch({ style: { ...DEFAULT_PATH_STYLE(), width: 4 } })
    expect(S().draft!.styleTouched).toBe(true)
    S().cancel()
    expect(isGeometryEditing()).toBe(false)
  })
})

const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name>
<Folder><name>F</name><Placemark><name>line</name><LineString><tessellate>1</tessellate><coordinates>139.7,35.7,10 139.8,35.8,20 139.9,35.9,30</coordinates></LineString></Placemark><Placemark><name>pt</name><Point><coordinates>1,2</coordinates></Point></Placemark></Folder></Document></kml>`

describe('確定・既存の編集（entry-actions）', () => {
  beforeEach(() => {
    usePathDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }], folders: [], selection: null })
  })
  it('点が 2 つ未満なら確定できない（OK 無効）。2 つ以上で、KML フォルダの末尾に LineString が入り、下書きが閉じる', () => {
    startPathDraft({ kind: 'doc', entryId: 'A', folderPath: [0] })
    expect(canCommitPath(S().draft!)).toBe(false)
    S().addPoint(pt(1, 1))
    expect(commitPathDraft(S().draft!)).toBe(false)
    expect(S().draft).not.toBeNull()
    S().addPoint(pt(2, 2))
    S().patch({ name: '私のパス' })
    expect(canCommitPath(S().draft!)).toBe(true)
    expect(commitPathDraft(S().draft!)).toBe(true)
    expect(S().draft).toBeNull()
    const e = useKmlStore.getState().entries[0]
    expect(e.id).not.toBe('A')
    const f = featureAtPath(e.doc!, [0, 2]) as { name: string; geometry: { type: string; coordinates: number[][] }; style: { line: { width: number } } }
    expect(f).toMatchObject({ name: '私のパス', geometry: { type: 'LineString', coordinates: [[1, 1, 0], [2, 2, 0]] }, style: { line: { width: 2 } } })
  })
  it('パネルのフォルダへは、新しい KML レイヤー。派生には入れられず、下書きは残る', () => {
    useKmlStore.setState({ entries: [...useKmlStore.getState().entries, { id: 'd', name: 'd', status: 'loaded', doc: parseKml(KML), parent: { id: 'A', path: [0] } }] })
    startPathDraft({ kind: 'panel', folderId: PENDING_ID })
    S().addPoint(pt(1, 1))
    S().addPoint(pt(2, 2))
    expect(commitPathDraft(S().draft!)).toBe(true)
    expect(useKmlStore.getState().entries.find((x) => x.name === '無題 - パス')?.folderId).toBe(PENDING_ID)
    startPathDraft({ kind: 'doc', entryId: 'd', folderPath: [] })
    S().addPoint(pt(1, 1))
    S().addPoint(pt(2, 2))
    expect(commitPathDraft(S().draft!)).toBe(false)
    expect(S().draft).not.toBeNull()
  })
  it('既存の LineString の編集: 点は元の座標・高度で始まり、OK で座標だけ書く（高度は保ち、新しい点は 0）。スタイルは触るまで書かない。キャンセルで変わらない。Point・派生は不可', async () => {
    expect(await startPathEdit('A', [0, 0])).toBe(true)
    expect(S().draft!.target).toMatchObject({ kind: 'edit', entryId: 'A', path: [0, 0] })
    expect(S().draft!.points.map((p) => [p.lng, p.lat, p.altitude])).toEqual([[139.7, 35.7, 10], [139.8, 35.8, 20], [139.9, 35.9, 30]])
    S().movePoint(1, pt(139.85, 35.85))
    S().deletePoint(2)
    S().addPoint(pt(140, 36))
    expect(commitPathDraft(S().draft!)).toBe(true)
    const e = useKmlStore.getState().entries[0]
    const f = featureAtPath(e.doc!, [0, 0]) as { geometry: { coordinates: number[][] }; style?: unknown }
    // 動かした点（高度は保つ: 20）・削除で詰めた末尾・追加した点（高度 0）
    expect(f.geometry.coordinates).toEqual([[139.7, 35.7, 10], [139.85, 35.85, 20], [140, 36, 0]])
    expect(f.style).toBeUndefined()
    const id = e.id
    await startPathEdit(id, [0, 0])
    S().clear()
    S().cancel()
    expect(useKmlStore.getState().entries[0].id).toBe(id)
    expect(await startPathEdit(id, [0, 1])).toBe(false) // Point
    expect(await startPathEdit(id, [9])).toBe(false)
    useKmlStore.setState({ entries: [{ ...e, id: 'd2', parent: { id, path: [0] } }] })
    expect(await startPathEdit('d2', [0, 0])).toBe(false) // 派生
  })
  it('updatePlacemarkAt: coordinates は LineString だけ。Point は無視', () => {
    const d = parseKml(KML)
    const out = updatePlacemarkAt(d, [0, 0], { name: 'l', description: '', coordinates: [[1, 2, 3], [4, 5, 6]] })!
    expect((featureAtPath(out, [0, 0]) as { geometry: { coordinates: number[][] } }).geometry.coordinates).toEqual([[1, 2, 3], [4, 5, 6]])
    const pointOut = updatePlacemarkAt(d, [0, 1], { name: 'p', description: '', coordinates: [[9, 9, 9]] })!
    expect((featureAtPath(pointOut, [0, 1]) as { geometry: { type: string; coordinates: number[] } }).geometry).toMatchObject({ type: 'Point', coordinates: [1, 2, 0] })
  })
})


describe('ポリゴン（閉じた輪・面積・スタイル）', () => {
  const SQ = [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)]
  it('面積: 赤道付近の 1°×1° ≒ 12,300 km²。向きに依らず正。3 点未満は 0。日付変更線をまたいでも同じ', () => {
    const km2 = polygonArea(SQ) / 1e6
    expect(km2).toBeGreaterThan(12_200)
    expect(km2).toBeLessThan(12_450)
    expect(polygonArea([...SQ].reverse())).toBeCloseTo(polygonArea(SQ), 3)
    expect(polygonArea([pt(0, 0), pt(1, 1)])).toBe(0)
    expect(polygonArea([pt(179.5, 0), pt(-179.5, 0), pt(-179.5, 1), pt(179.5, 1)]) / 1e6).toBeCloseTo(km2, -1)
    expect(formatArea(123.4)).toBe('123 m²')
    expect(formatArea(12_345)).toBe('12,345 m²')
    expect(formatArea(2_500_000)).toBe('2.500 km²')
    expect(formatArea(250_000_000)).toBe('250.00 km²')
  })
  it('周囲長: closed なら、最後の点から最初の点へも結ぶ。3 点未満は閉じない', () => {
    expect(pathLength(SQ, true)).toBeCloseTo(pathLength(SQ) + distanceBetween(SQ[3], SQ[0]), 6)
    expect(pathLength([pt(0, 0), pt(1, 0)], true)).toBeCloseTo(pathLength([pt(0, 0), pt(1, 0)]), 6)
  })
  it('輪を閉じる・開く（KML の外周は、最初の点を最後にも置く）', () => {
    const open = pointsToCoords(SQ)
    const closed = closeRing(open)
    expect(closed).toHaveLength(5)
    expect(closed[4]).toEqual(closed[0])
    expect(closeRing(closed)).toBe(closed) // すでに閉じていればそのまま
    expect(openRing(closed)).toEqual(open)
    expect(openRing(open)).toBe(open)
    expect(closeRing([])).toEqual([])
  })
  it('最小の点の数: 線 2・ポリゴン 3。既定の名前', () => {
    expect(minPoints('line')).toBe(2)
    expect(minPoints('polygon')).toBe(3)
    expect(DEFAULT_POLYGON_NAME).toBe('無題 - ポリゴン')
  })
  it('newPolygonPlacemark: 閉じた外周・内側なし・地面に貼る。Style は、線と poly（塗り・輪郭のオン/オフ）。KML に出して読み直せる', () => {
    const spec = { ...DEFAULT_PATH_STYLE(), fillColor: '#00ff00', fillOpacity: 0.25, outline: false }
    const pm = newPolygonPlacemark('面', '説明', [{ ...pt(0, 0), altitude: 5 }, pt(1, 0), pt(1, 1)], spec)
    expect(pm.geometry).toEqual({ type: 'Polygon', outer: [[0, 0, 5], [1, 0, 0], [1, 1, 0], [0, 0, 5]], inner: [], altitudeMode: 'clampToGround', extrude: false, tessellate: true })
    expect(pm.style).toMatchObject({ poly: { color: { hex: '#00ff00', opacity: 0.25 }, fill: true, outline: false }, line: { width: 2 } })
    const doc = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name></Document></kml>')
    const f = featureAtPath(parseKml(serializeKml({ ...doc, root: { ...doc.root, children: [pm] } })), [0]) as { geometry: { type: string; outer: number[][] }; style: unknown }
    expect(f.geometry.type).toBe('Polygon')
    expect(f.geometry.outer).toHaveLength(4)
    const back = pathSpecFromStyle(f.style as never)!
    expect(back).toMatchObject({ fillColor: '#00ff00', fill: true, outline: false })
    expect(back.fillOpacity).toBeCloseTo(0.25, 2) // KML の色は 8 ビットのアルファ（0.251）
  })
  it('下書き（ポリゴン）: 既定の名前・shape。3 点未満は確定不可、3 点で確定。KML フォルダの末尾に Polygon', () => {
    usePathDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }], folders: [], selection: null })
    startPathDraft({ kind: 'doc', entryId: 'A', folderPath: [0] }, 'polygon')
    expect(S().draft).toMatchObject({ shape: 'polygon', name: '無題 - ポリゴン' })
    S().addPoint(pt(1, 1))
    S().addPoint(pt(2, 1))
    expect(canCommitPath(S().draft!)).toBe(false)
    expect(commitPathDraft(S().draft!)).toBe(false)
    S().addPoint(pt(2, 2))
    expect(canCommitPath(S().draft!)).toBe(true)
    expect(commitPathDraft(S().draft!)).toBe(true)
    const f = featureAtPath(useKmlStore.getState().entries[0].doc!, [0, 2]) as { name: string; geometry: { type: string; outer: number[][] } }
    expect(f.name).toBe('無題 - ポリゴン')
    expect(f.geometry.type).toBe('Polygon')
    expect(f.geometry.outer).toEqual([[1, 1, 0], [2, 1, 0], [2, 2, 0], [1, 1, 0]])
  })
  it('パネルのフォルダへは、新しい KML レイヤー（ポリゴン）', () => {
    usePathDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [], folders: [], selection: null })
    startPathDraft({ kind: 'panel', folderId: PENDING_ID }, 'polygon')
    S().addPoint(pt(1, 1))
    S().addPoint(pt(2, 1))
    S().addPoint(pt(2, 2))
    expect(commitPathDraft(S().draft!)).toBe(true)
    const e = useKmlStore.getState().entries[0]
    expect(e.name).toBe('無題 - ポリゴン')
    expect((featureAtPath(e.doc!, [0]) as { geometry: { type: string } }).geometry.type).toBe('Polygon')
  })
  it('既存の Polygon の編集: 外周は閉じた輪の重複点を除いて始まり、OK で閉じた輪に戻して書く。内側の輪・スタイルは保つ（触らなければ）', async () => {
    const PK = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name><Placemark><name>area</name><Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>0,0,1 10,0,2 10,10,3 0,10,4 0,0,1</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>2,2,0 4,2,0 4,4,0 2,2,0</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark></Document></kml>`
    usePathDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'P', name: 'P', status: 'loaded', doc: parseKml(PK) }], folders: [], selection: null })
    expect(await startPathEdit('P', [0])).toBe(true)
    expect(S().draft).toMatchObject({ shape: 'polygon', name: 'area', styleTouched: false })
    expect(S().draft!.points.map((p) => [p.lng, p.lat, p.altitude])).toEqual([[0, 0, 1], [10, 0, 2], [10, 10, 3], [0, 10, 4]]) // 閉じた輪の重複点は除く
    S().movePoint(2, pt(12, 12))
    S().addPoint(pt(5, 15))
    expect(commitPathDraft(S().draft!)).toBe(true)
    const f = featureAtPath(useKmlStore.getState().entries[0].doc!, [0]) as { geometry: { outer: number[][]; inner: number[][][] }; style?: unknown }
    expect(f.geometry.outer).toEqual([[0, 0, 1], [10, 0, 2], [12, 12, 3], [0, 10, 4], [5, 15, 0], [0, 0, 1]])
    expect(f.geometry.inner).toHaveLength(1) // 内側の輪は、そのまま
    expect(f.style).toBeUndefined()
  })
  it('updatePlacemarkAt: Polygon の coordinates は、閉じた外周になる（閉じていなくてもよい）', () => {
    const PK = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name><Placemark><name>a</name><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0,0 1,0,0 1,1,0 0,0,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`
    const out = updatePlacemarkAt(parseKml(PK), [0], { name: 'a', description: '', coordinates: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]] })!
    expect((featureAtPath(out, [0]) as { geometry: { outer: number[][] } }).geometry.outer).toEqual([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [0, 0, 0]])
  })
})
