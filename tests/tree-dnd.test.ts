// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { insertFeatureAt, isDropAllowed, moveFeature } from '../src/kml/doc-edit'
import { moveFeatureAction, moveFeatureToPanelFolder } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import { featureAtPath } from '../src/kml/target'
import { transplantFeature } from '../src/kml/transplant'
import { useKmlStore, type KmlEntry } from '../src/store/kmlStore'

// 構造:  [0] F { [0,0] a, [0,1] G { [0,1,0] g }, [0,2] b }   [1] c   [2] d
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name>
<Folder><name>F</name><Placemark><name>a</name></Placemark><Folder><name>G</name><Placemark><name>g</name></Placemark></Folder><Placemark><name>b</name></Placemark></Folder>
<Placemark><name>c</name></Placemark><Placemark><name>d</name></Placemark></Document></kml>`
const doc = () => parseKml(KML)
const tree = (d: ReturnType<typeof doc>, path: number[] = []): unknown => {
  const f = featureAtPath(d, path) as { name?: string; children?: unknown[] }
  return f.children ? { [f.name ?? '']: f.children.map((_, i) => tree(d, [...path, i])) } : f.name
}

describe('isDropAllowed / insertFeatureAt', () => {
  it('ルート・自分自身・子孫への移動は不可、フォルダへは可、Placemark の中へは不可', () => {
    const d = doc()
    expect(isDropAllowed(d, [], [0])).toBe(false)
    expect(isDropAllowed(d, [0], [0])).toBe(false)
    expect(isDropAllowed(d, [0], [0, 1])).toBe(false)
    expect(isDropAllowed(d, [1], [0, 1])).toBe(true)
    expect(isDropAllowed(d, [1], [])).toBe(true)
    expect(isDropAllowed(d, [0, 0], [1])).toBe(false) // c は Placemark
    expect(isDropAllowed(d, [9], [])).toBe(false)
  })
  it('index の位置（null は末尾）に挿入。範囲外は丸める', () => {
    const d = doc()
    const f = featureAtPath(d, [1])!
    expect(tree(insertFeatureAt(d, [0], 1, f)!, [0])).toEqual({ F: ['a', 'c', { G: ['g'] }, 'b'] })
    expect(tree(insertFeatureAt(d, [0], null, f)!, [0])).toEqual({ F: ['a', { G: ['g'] }, 'b', 'c'] })
    expect(tree(insertFeatureAt(d, [0], 99, f)!, [0])).toEqual({ F: ['a', { G: ['g'] }, 'b', 'c'] })
    expect(insertFeatureAt(d, [1], null, f)).toBeNull() // Placemark の中へは入れられない
  })
})

describe('moveFeature（同じ文書内）', () => {
  it('Placemark をフォルダの中の末尾へ', () => {
    const out = moveFeature(doc(), [1], [0], null)!
    expect(tree(out)).toEqual({ doc: [{ F: ['a', { G: ['g'] }, 'b', 'c'] }, 'd'] })
  })
  it('同じ親での前後: 後ろへ動かすときの index 補正（d を F の手前へ、c を d の後ろへ）', () => {
    expect(tree(moveFeature(doc(), [2], [], 0)!)).toEqual({ doc: ['d', { F: ['a', { G: ['g'] }, 'b'] }, 'c'] })
    // c(1) を、d(2) の後ろ＝index 3 へ
    expect(tree(moveFeature(doc(), [1], [], 3)!)).toEqual({ doc: [{ F: ['a', { G: ['g'] }, 'b'] }, 'd', 'c'] })
    // c(1) を、自分の手前・直後（index 1・2）へ＝変化なし
    expect(tree(moveFeature(doc(), [1], [], 1)!)).toEqual(tree(doc()))
    expect(tree(moveFeature(doc(), [1], [], 2)!)).toEqual(tree(doc()))
  })
  it('前の兄弟を取り除くことで、移動先のパスがずれる場合（a を、F の後ろの c を含む…ではなく、先頭の F の外の c を、F の中の G へ）', () => {
    // [0,0] a を [2]（d）の手前… d は Placemark。a を c の手前（index 1）へ
    expect(tree(moveFeature(doc(), [0, 0], [], 1)!)).toEqual({ doc: [{ F: [{ G: ['g'] }, 'b'] }, 'a', 'c', 'd'] })
    // F の外の先頭（[0] F）を取り除くと、後ろの兄弟（c=[1]）のパスが [0] へずれる。フォルダ F を、移動先 G は F の子孫なので不可
    expect(moveFeature(doc(), [0], [0, 1], null)).toBeNull()
    // c(1) を F の中の G（[0,1]）へ。取り除いても [0,1] は変わらない
    expect(tree(moveFeature(doc(), [1], [0, 1], null)!)).toEqual({ doc: [{ F: ['a', { G: ['g', 'c'] }, 'b'] }, 'd'] })
  })
  it('前の兄弟が消えて、後ろの兄弟フォルダのパスがずれる: 先頭の a を、後ろにあるフォルダ G へ', () => {
    // [0,0] a を取り除くと、G は [0,1] → [0,0] へずれる
    expect(tree(moveFeature(doc(), [0, 0], [0, 1], null)!)).toEqual({ doc: [{ F: [{ G: ['g', 'a'] }, 'b'] }, 'c', 'd'] })
  })
  it('フォルダごと別のフォルダへ（子孫は一緒）。自分の子孫へは不可', () => {
    expect(tree(moveFeature(doc(), [0, 1], [], null)!)).toEqual({ doc: [{ F: ['a', 'b'] }, 'c', 'd', { G: ['g'] }] })
    expect(moveFeature(doc(), [0, 1], [0, 1], null)).toBeNull()
  })
})

const withStyle = (id: string, scale: number, href = 'files/p.png') => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>D</name>
<Style id="${id}"><IconStyle><scale>${scale}</scale><Icon><href>${href}</href></Icon></IconStyle></Style>
<StyleMap id="m"><Pair><key>normal</key><styleUrl>#${id}</styleUrl></Pair></StyleMap>
<Placemark><name>p</name><styleUrl>#m</styleUrl><Point><coordinates>1,2</coordinates></Point></Placemark></Document></kml>`

describe('transplantFeature（別のレイヤーへ）', () => {
  it('必要な Style・StyleMap（閉包）を足す。移動先に無ければそのまま', () => {
    const src = parseKml(withStyle('s', 1))
    const out = transplantFeature({ doc: src }, [0], { doc: parseKml(KML) })!
    expect(Object.keys(out.styles)).toEqual(['s'])
    expect(Object.keys(out.styleMaps)).toEqual(['m'])
    expect((out.feature as { styleUrl: string }).styleUrl).toBe('#m')
  })
  it('同じ ID で同内容なら再利用、内容が違えば改名して styleUrl を書き換える', () => {
    const src = parseKml(withStyle('s', 1))
    const same = transplantFeature({ doc: src }, [0], { doc: parseKml(withStyle('s', 1)) })!
    expect(same.styles).toEqual({})
    expect(same.styleMaps).toEqual({})
    const diff = transplantFeature({ doc: src }, [0], { doc: parseKml(withStyle('s', 2)) })!
    expect(Object.keys(diff.styles)).toEqual(['m1-s'])
    expect(Object.keys(diff.styleMaps)).toEqual(['m1-m'])
    expect(diff.styleMaps['m1-m'].pairs.normal).toBe('#m1-s')
    expect((diff.feature as { styleUrl: string }).styleUrl).toBe('#m1-m')
  })
  it('同梱ファイルは接頭辞つきで移り、href と画像の Blob URL（新規）も付く。参照されないファイルは移らない', () => {
    const src = parseKml(withStyle('s', 1))
    const files = { 'files/p.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), 'unused.png': new Uint8Array([1]) }
    const out = transplantFeature({ doc: src, files }, [0], { doc: parseKml(KML), files: { 'm1/old.png': new Uint8Array(1) } })!
    expect(Object.keys(out.files)).toEqual(['m2/files/p.png']) // m1/ は移動先で使用中
    expect(out.styles.s.icon?.href).toBe('m2/files/p.png')
    expect(out.resources['m2/files/p.png']).toMatch(/^blob:/)
  })
  it('URL から読んだ KML（同梱なし）の相対 href は絶対 URL に直る。絶対 URL・ルートは触らない', () => {
    const src = parseKml(withStyle('s', 1, 'icons/a.png'))
    const out = transplantFeature({ doc: src, base: { url: 'https://example.com/dir/x.kml' } }, [0], { doc: parseKml(KML) })!
    expect(out.styles.s.icon?.href).toBe('https://example.com/dir/icons/a.png')
    expect(transplantFeature({ doc: src }, [], { doc: parseKml(KML) })).toBeNull()
  })
})

describe('moveFeatureAction', () => {
  const entry = (id: string, extra: Partial<KmlEntry> = {}): KmlEntry => ({ id, name: id, status: 'loaded', doc: doc(), ...extra })
  beforeEach(() => useKmlStore.setState({ entries: [], folders: [], selection: null }))
  it('同じレイヤー内: 1 回の置き換え（ID が変わり、位置は同じ）', () => {
    useKmlStore.setState({ entries: [entry('x'), entry('a'), entry('y')] })
    expect(moveFeatureAction({ entryId: 'a', path: [1] }, { entryId: 'a', folderPath: [0], index: null })).toBe(true)
    const s = useKmlStore.getState().entries
    expect(s.map((e) => e.id)[0]).toBe('x')
    expect(s[1].id).not.toBe('a')
    expect(s[1].lineage).toBe('a')
    expect(tree(s[1].doc!)).toEqual({ doc: [{ F: ['a', { G: ['g'] }, 'b', 'c'] }, 'd'] })
  })
  it('別のレイヤーへ: 移動元から消え、移動先に入る（どちらも置き換え）。派生エントリは不可', () => {
    useKmlStore.setState({ entries: [entry('a'), entry('b'), entry('d1', { parent: { id: 'a', path: [0] } })] })
    // 派生（NetworkLink の先）は、動かす側にも動かされる側にもできない（何も変わらない）
    expect(moveFeatureAction({ entryId: 'd1', path: [1] }, { entryId: 'b', folderPath: [], index: null })).toBe(false)
    expect(moveFeatureAction({ entryId: 'b', path: [1] }, { entryId: 'd1', folderPath: [], index: null })).toBe(false)
    expect(useKmlStore.getState().entries.map((e) => e.id)).toEqual(['a', 'b', 'd1'])
    expect(moveFeatureAction({ entryId: 'a', path: [1] }, { entryId: 'b', folderPath: [0], index: 0 })).toBe(true)
    const [a, b] = useKmlStore.getState().entries
    expect(tree(a.doc!)).toEqual({ doc: [{ F: ['a', { G: ['g'] }, 'b'] }, 'd'] })
    expect(tree(b.doc!)).toEqual({ doc: [{ F: ['c', 'a', { G: ['g'] }, 'b'] }, 'c', 'd'] })
  })
  it('同梱ファイルつきの別レイヤーへ移すと、移動先の files・resources が増える', () => {
    const d = parseKml(withStyle('s', 1))
    useKmlStore.setState({
      entries: [
        { id: 'a', name: 'a', status: 'loaded', doc: d, files: { 'files/p.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]) }, resources: { 'files/p.png': 'blob:src' } },
        entry('b'),
      ],
    })
    expect(moveFeatureAction({ entryId: 'a', path: [0] }, { entryId: 'b', folderPath: [], index: null })).toBe(true)
    const b = useKmlStore.getState().entries[1]
    expect(Object.keys(b.files ?? {})).toEqual(['m1/files/p.png'])
    expect(b.resources?.['m1/files/p.png']).toMatch(/^blob:/)
    expect(b.resources?.['m1/files/p.png']).not.toBe('blob:src') // 移動元を消しても壊れないよう、新しい Blob URL
    expect(b.doc!.styles.s.icon?.href).toBe('m1/files/p.png')
  })
})

describe('moveFeatureToPanelFolder（地物をパネルのフォルダへ。新しいレイヤーになる）', () => {
  const entry = (id: string, extra: Partial<KmlEntry> = {}): KmlEntry => ({ id, name: id, status: 'loaded', doc: doc(), ...extra })
  beforeEach(() => useKmlStore.setState({ entries: [], folders: [], selection: null }))
  it('Placemark は、その 1 つを含む新しいレイヤーになり、そのフォルダの末尾に置かれ、移動元から消える', () => {
    useKmlStore.setState({ entries: [entry('a'), entry('z', { folderId: 'F' }), entry('y')], folders: [{ id: 'F', name: 'F', parentId: 'pending' }] })
    const id = moveFeatureToPanelFolder({ entryId: 'a', path: [1] }, 'F')!
    const s = useKmlStore.getState().entries
    const created = s.find((e) => e.id === id)!
    expect(created).toMatchObject({ name: 'c', status: 'loaded', folderId: 'F', depth: 0, autoFly: false })
    expect(tree(created.doc!)).toEqual({ c: ['c'] })
    expect(created.file).toBeInstanceOf(File)
    // F の最後（z の後ろ）。y（保留）より前
    expect(s.map((e) => e.id).filter((x) => x === 'z' || x === id)).toEqual(['z', id])
    expect(tree(s.find((e) => e.lineage === 'a')!.doc!)).toEqual({ doc: [{ F: ['a', { G: ['g'] }, 'b'] }, 'd'] })
  })
  it('フォルダは、その中身を持つレイヤーになる。派生エントリの地物・ルートは動かせない', () => {
    useKmlStore.setState({ entries: [entry('a'), entry('d1', { parent: { id: 'a', path: [0] } })] })
    expect(moveFeatureToPanelFolder({ entryId: 'd1', path: [0] }, 'pending')).toBeNull()
    expect(moveFeatureToPanelFolder({ entryId: 'a', path: [] }, 'pending')).toBeNull()
    const id = moveFeatureToPanelFolder({ entryId: 'a', path: [0] }, 'pending')!
    const created = useKmlStore.getState().entries.find((e) => e.id === id)!
    expect(created.name).toBe('F')
    expect(tree(created.doc!)).toEqual({ F: ['a', { G: ['g'] }, 'b'] })
  })
})
