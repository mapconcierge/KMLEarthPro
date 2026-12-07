// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { updatePlacemarkAt } from '../src/kml/doc-edit'
import { applyPlacemarkEdit, commitPlacemarkDraft, startPlacemarkEdit } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import {
  DEFAULT_NAME, DEFAULT_STYLE_SPEC, formatCoordinate, ICON_PRESETS, newPlacemark, parseCoordinate, presetHref, presetIdOf, specFromStyle, styleFromSpec,
} from '../src/kml/placemark-style'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import { unprojectByNewton, type ProjectFn } from '../src/kml/unproject'
import { usePlacemarkDraft } from '../src/store/placemarkDraftStore'
import { useKmlStore, PENDING_ID } from '../src/store/kmlStore'

const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name>
<Folder><name>F</name><Placemark><name>a</name><Point><coordinates>139.7,35.7,0</coordinates></Point></Placemark></Folder></Document></kml>`
const names = (d: ReturnType<typeof parseKml>, p: number[]) => (featureAtPath(d, p) as { children: { name?: string }[] }).children.map((c) => c.name)

describe('スタイル（Google Earth Pro 風の既定・プリセット）', () => {
  it('既定: 黄色のピン・拡大 1.1・ラベルは白で拡大 1。ホットスポットはピンの先端', () => {
    const spec = DEFAULT_STYLE_SPEC()
    expect(spec).toMatchObject({ iconColor: '#ffff00', iconScale: 1.1, labelColor: '#ffffff', labelScale: 1, iconOpacity: 1 })
    expect(presetIdOf(spec.iconHref)).toBe('pushpin')
    const st = styleFromSpec(spec)
    expect(st.icon).toMatchObject({ scale: 1.1, color: { hex: '#ffff00', opacity: 1 } })
    expect(st.icon?.hotSpot).toEqual({ x: 20 / 64, y: 2 / 64, xunits: 'fraction', yunits: 'fraction' })
    expect(st.label).toMatchObject({ scale: 1, color: { hex: '#ffffff', opacity: 1 } })
  })
  it('プリセットは data: URI の PNG。任意の URL ならホットスポットなし（画像の中心）。往復できる', () => {
    expect(ICON_PRESETS.length).toBeGreaterThanOrEqual(8)
    for (const p of ICON_PRESETS) expect(presetHref(p.id)).toMatch(/^data:image\/png;base64,/)
    const custom = styleFromSpec({ ...DEFAULT_STYLE_SPEC(), iconHref: 'https://example.com/i.png', iconColor: '#00ff00', iconOpacity: 0.5, iconScale: 2 })
    expect(custom.icon?.hotSpot).toBeUndefined()
    const back = specFromStyle(custom)!
    expect(back).toMatchObject({ iconHref: 'https://example.com/i.png', iconColor: '#00ff00', iconOpacity: 0.5, iconScale: 2 })
    expect(specFromStyle(undefined)).toBeNull()
  })
  it('経緯度の入力: 数値・範囲を検査し、小数 6 桁に整形', () => {
    expect(parseCoordinate('139.767', 'lng')).toBe(139.767)
    expect(parseCoordinate(' -35.5 ', 'lat')).toBe(-35.5)
    expect(parseCoordinate('95', 'lat')).toBeNull()
    expect(parseCoordinate('181', 'lng')).toBeNull()
    expect(parseCoordinate('abc', 'lat')).toBeNull()
    expect(parseCoordinate('', 'lat')).toBeNull()
    expect(formatCoordinate(139.76712345678)).toBe('139.767123')
  })
  it('newPlacemark: Point（地面に貼る）・名前・スタイルつき。KML に出力して読み直せる', () => {
    const pm = newPlacemark(DEFAULT_NAME, '説明', 139.7, 35.7, DEFAULT_STYLE_SPEC())
    expect(DEFAULT_NAME).toBe('無題 - 目印')
    expect(pm.geometry).toEqual({ type: 'Point', coordinates: [139.7, 35.7, 0], altitudeMode: 'clampToGround', extrude: false })
    const doc = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name></Document></kml>`)
    const withPm = { ...doc, root: { ...doc.root, children: [pm] } }
    const reread = parseKml(serializeKml(withPm))
    const f = featureAtPath(reread, [0]) as { name: string; description: string; style: { icon: { scale: number; color: { hex: string } } } }
    expect(f).toMatchObject({ name: '無題 - 目印', description: '説明' })
    expect(f.style.icon).toMatchObject({ scale: 1.1, color: { hex: '#ffff00' } })
  })
})

describe('updatePlacemarkAt', () => {
  it('名前・説明・位置・スタイルを更新する。スタイル undefined は変えない、null は外す。Placemark 以外は null', () => {
    const d = parseKml(KML)
    const out = updatePlacemarkAt(d, [0, 0], { name: ' a2 ', description: '説明', position: { lng: 140, lat: 36 }, style: styleFromSpec(DEFAULT_STYLE_SPEC()) })!
    expect(featureAtPath(out, [0, 0])).toMatchObject({ name: 'a2', description: '説明', geometry: { coordinates: [140, 36, 0] } })
    expect((featureAtPath(out, [0, 0]) as { style?: unknown }).style).toBeTruthy()
    const same = updatePlacemarkAt(out, [0, 0], { name: '', description: '' })!
    expect(featureAtPath(same, [0, 0])).toMatchObject({ name: 'a2', description: undefined })
    expect((featureAtPath(same, [0, 0]) as { style?: unknown }).style).toBeTruthy() // style 未指定は維持
    expect((featureAtPath(updatePlacemarkAt(same, [0, 0], { name: 'x', description: '', style: null })!, [0, 0]) as { style?: unknown }).style).toBeUndefined()
    expect(updatePlacemarkAt(d, [0], { name: 'x', description: '' })).toBeNull() // フォルダ
    expect(updatePlacemarkAt(d, [], { name: 'x', description: '' })).toBeNull()
  })
})

describe('下書きの確定・キャンセル（ストア）', () => {
  beforeEach(() => {
    useKmlStore.setState({ entries: [], folders: [], selection: null })
    usePlacemarkDraft.setState({ draft: null })
  })
  const entry = () => ({ id: 'A', name: 'A', status: 'loaded' as const, doc: parseKml(KML) })
  it('キャンセルで文書は変わらない。確定すると、KML フォルダの末尾に入り、下書きが閉じる', () => {
    useKmlStore.setState({ entries: [entry()] })
    usePlacemarkDraft.getState().start({ kind: 'doc', entryId: 'A', folderPath: [0] }, { lng: 139.8, lat: 35.8, height: 12 })
    expect(usePlacemarkDraft.getState().draft).toMatchObject({ name: '無題 - 目印', lng: 139.8, lat: 35.8, height: 12 })
    usePlacemarkDraft.getState().cancel()
    expect(useKmlStore.getState().entries[0].id).toBe('A') // 変わらない

    usePlacemarkDraft.getState().start({ kind: 'doc', entryId: 'A', folderPath: [0] }, { lng: 139.8, lat: 35.8, height: 0 })
    usePlacemarkDraft.getState().patch({ name: '私の目印', lng: 139.81 })
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(true)
    expect(usePlacemarkDraft.getState().draft).toBeNull()
    const e = useKmlStore.getState().entries[0]
    expect(e.id).not.toBe('A') // 置き換え
    expect(names(e.doc!, [0])).toEqual(['a', '私の目印'])
    expect((featureAtPath(e.doc!, [0, 1]) as { geometry: { coordinates: number[] } }).geometry.coordinates).toEqual([139.81, 35.8, 0])
  })
  it('パネルのフォルダの下書きは、確定で新しい KML レイヤー（名前＝目印の名前）。派生には入れられない', () => {
    useKmlStore.setState({ entries: [entry(), { id: 'd', name: 'd', status: 'loaded', doc: parseKml(KML), parent: { id: 'A', path: [0] } }] })
    usePlacemarkDraft.getState().start({ kind: 'panel', folderId: PENDING_ID }, { lng: 1, lat: 2, height: 0 })
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(true)
    const created = useKmlStore.getState().entries.find((x) => x.name === '無題 - 目印')!
    expect(created.folderId).toBe(PENDING_ID)
    expect(featureAtPath(created.doc!, [0])).toMatchObject({ kind: 'Placemark' })
    usePlacemarkDraft.getState().start({ kind: 'doc', entryId: 'd', folderPath: [] }, { lng: 1, lat: 2, height: 0 })
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(false) // 派生は編集不可
    expect(usePlacemarkDraft.getState().draft).not.toBeNull()
  })
  it('既存の Placemark の編集（applyPlacemarkEdit）。派生は不可', () => {
    useKmlStore.setState({ entries: [entry()] })
    expect(applyPlacemarkEdit('A', [0, 0], { name: 'b', description: '', position: { lng: 1, lat: 2 } })).toBe(true)
    expect(featureAtPath(useKmlStore.getState().entries[0].doc!, [0, 0])).toMatchObject({ name: 'b', geometry: { coordinates: [1, 2, 0] } })
  })
})

describe('unprojectByNewton（project の逆引き）', () => {
  // 傾いた視点を模した、経緯度→画面の射影変換（遠近つき）
  const project: ProjectFn = (lng, lat, h) => {
    const x = (lng - 139) * 1000
    const y = (lat - 35) * 1000
    const w = 1 + y * 0.0004 + h * 0.00001 // 奥ほど小さい
    return [500 + (x - 700) / w, 400 - (y - 700) / w]
  }
  it('画面の点から地点を求め、project で戻すと一致する（高さが地点で変わっても）', async () => {
    const ground = (lng: number, lat: number) => (lng - 139) * 50 + (lat - 35) * 30
    for (const target of [[500, 400], [300, 250], [800, 600], [100, 100]] as [number, number][]) {
      const r = await unprojectByNewton(project, target, [139.7, 35.7], ground)
      expect(r, String(target)).not.toBeNull()
      const p = project(r!.lng, r!.lat, r!.height)!
      expect(Math.hypot(p[0] - target[0], p[1] - target[1])).toBeLessThan(0.6)
      expect(r!.height).toBeCloseTo(ground(r!.lng, r!.lat), 6)
    }
  })
  it('映らない（null を返す project）・勾配が無いときは null', async () => {
    expect(await unprojectByNewton(() => null, [1, 1], [0, 0])).toBeNull()
    expect(await unprojectByNewton(() => [5, 5], [1, 1], [0, 0])).toBeNull()
  })
})

describe('既存の Placemark の編集（プロパティ。ピンのドラッグで位置を変える）', () => {
  beforeEach(() => {
    useKmlStore.setState({ entries: [], folders: [], selection: null })
    usePlacemarkDraft.setState({ draft: null })
  })
  const entry = () => ({ id: 'A', name: 'A', status: 'loaded' as const, doc: parseKml(KML) })

  it('startPlacemarkEdit: Point の Placemark の値で編集を始める（スタイルが無ければ既定の見た目・触っていない扱い）。Point でない・派生・存在しない先は false', async () => {
    useKmlStore.setState({ entries: [entry(), { ...entry(), id: 'd', parent: { id: 'A', path: [0] } }] })
    expect(await startPlacemarkEdit('A', [0, 0])).toBe(true)
    const d = usePlacemarkDraft.getState().draft!
    expect(d.target).toMatchObject({ kind: 'edit', entryId: 'A', path: [0, 0], origin: { lng: 139.7, lat: 35.7 } })
    expect(d).toMatchObject({ name: 'a', lng: 139.7, lat: 35.7, styleTouched: false })
    expect(d.style.iconColor).toBe('#ffff00') // スタイルを持たない Placemark は、既定の設定値で出す
    usePlacemarkDraft.getState().cancel()
    expect(await startPlacemarkEdit('A', [0])).toBe(false) // フォルダ
    expect(await startPlacemarkEdit('d', [0, 0])).toBe(false) // 派生（編集不可）
    expect(await startPlacemarkEdit('A', [9])).toBe(false)
    expect(usePlacemarkDraft.getState().draft).toBeNull()
  })
  it('確定（OK）: 動かしたときだけ位置を、触ったときだけスタイルを書く。キャンセルでは何も変わらない', async () => {
    useKmlStore.setState({ entries: [entry()] })
    await startPlacemarkEdit('A', [0, 0])
    usePlacemarkDraft.getState().patch({ name: 'a2' }) // 名前だけ
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(true)
    let f = featureAtPath(useKmlStore.getState().entries[0].doc!, [0, 0]) as { name: string; geometry: { coordinates: number[] }; style?: unknown }
    expect(f).toMatchObject({ name: 'a2', geometry: { coordinates: [139.7, 35.7, 0] } })
    expect(f.style).toBeUndefined() // 位置もスタイルも触っていない

    await startPlacemarkEdit(useKmlStore.getState().entries[0].id, [0, 0])
    usePlacemarkDraft.getState().patch({ lng: 139.75, lat: 35.75 }) // ピンのドラッグ相当
    usePlacemarkDraft.getState().patch({ style: { ...DEFAULT_STYLE_SPEC(), iconScale: 2 } })
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(true)
    f = featureAtPath(useKmlStore.getState().entries[0].doc!, [0, 0]) as typeof f
    expect(f.geometry.coordinates).toEqual([139.75, 35.75, 0]) // 高度は保つ
    expect((f.style as { icon: { scale: number } }).icon.scale).toBe(2)

    // キャンセル: 下書きを閉じるだけ（文書・ID は変わらない）
    const id = useKmlStore.getState().entries[0].id
    await startPlacemarkEdit(id, [0, 0])
    usePlacemarkDraft.getState().patch({ lng: 1, lat: 2, name: 'zzz' })
    usePlacemarkDraft.getState().cancel()
    expect(useKmlStore.getState().entries[0].id).toBe(id)
    expect((featureAtPath(useKmlStore.getState().entries[0].doc!, [0, 0]) as { name: string }).name).toBe('a2')
  })
  it('編集中にレイヤーが消えたら、確定は false（下書きは残る）', async () => {
    useKmlStore.setState({ entries: [entry()] })
    await startPlacemarkEdit('A', [0, 0])
    useKmlStore.setState({ entries: [] })
    expect(commitPlacemarkDraft(usePlacemarkDraft.getState().draft!)).toBe(false)
    expect(usePlacemarkDraft.getState().draft).not.toBeNull()
  })
})
