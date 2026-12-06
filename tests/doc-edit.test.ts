// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { descendantCount, extractFeature, referencedFiles, removeFeatureAt, renameFeatureAt } from '../src/kml/doc-edit'
import { editEntryDoc } from '../src/kml/entry-actions'
import { featureInfo } from '../src/kml/properties'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import { useKmlStore } from '../src/store/kmlStore'

const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name>
<Style id="s"><IconStyle><Icon><href>files/a b.png</href></Icon></IconStyle></Style>
<Folder><name>F</name><Placemark><name>a</name><styleUrl>#s</styleUrl><Point><coordinates>139.7,35.7</coordinates></Point></Placemark>
<Folder><name>G</name><Placemark><name>b</name><Point><coordinates>139.8,35.8</coordinates></Point></Placemark></Folder></Folder>
<Placemark><name>c</name><Point><coordinates>139.9,35.9</coordinates></Point></Placemark>
<NetworkLink><name>n</name><Link><href>x.kml</href></Link></NetworkLink></Document></kml>`
const doc = () => parseKml(KML)
const names = (d: ReturnType<typeof doc>, path: number[]) => (featureAtPath(d, path) as { children: { name?: string }[] }).children.map((c) => c.name)

describe('removeFeatureAt', () => {
  it('入れ子の項目を消し、兄弟の順序と元の文書は変えない', () => {
    const d = doc()
    const out = removeFeatureAt(d, [0, 0])!
    expect(names(out, [0])).toEqual(['G'])
    expect(names(d, [0])).toEqual(['a', 'G']) // 元は不変
    expect(names(out, [])).toEqual(['F', 'c', 'n'])
  })
  it('フォルダごと消える。ルート・存在しない path は null', () => {
    expect(names(removeFeatureAt(doc(), [0])!, [])).toEqual(['c', 'n'])
    expect(removeFeatureAt(doc(), [])).toBeNull()
    expect(removeFeatureAt(doc(), [9])).toBeNull()
    expect(removeFeatureAt(doc(), [1, 0])).toBeNull() // Placemark の子は無い
  })
})

describe('renameFeatureAt', () => {
  it('名前と説明を変える（空の名前は元のまま、空の説明は取り除く）', () => {
    const out = renameFeatureAt(doc(), [0, 1, 0], { name: ' b2 ', description: '説明' })!
    expect(featureAtPath(out, [0, 1, 0])).toMatchObject({ name: 'b2', description: '説明' })
    const again = renameFeatureAt(out, [0, 1, 0], { name: '', description: '' })!
    expect(featureAtPath(again, [0, 1, 0])).toMatchObject({ name: 'b2', description: undefined })
    expect(renameFeatureAt(doc(), [7], { name: 'x', description: '' })).toBeNull()
  })
})

describe('extractFeature', () => {
  it('フォルダは中身を持つ Document に、Placemark は 1 つを含む Document にする。スタイルを保つ', () => {
    const f = extractFeature(doc(), [0])!
    expect(f.root).toMatchObject({ kind: 'Document', name: 'F' })
    expect(names(f, [])).toEqual(['a', 'G'])
    const p = extractFeature(doc(), [1])!
    expect(p.root).toMatchObject({ kind: 'Document', name: 'c' })
    expect(names(p, [])).toEqual(['c'])
    expect(Object.keys(p.styles)).toEqual(['s'])
    expect(extractFeature(doc(), [5])).toBeNull()
    // 保存した KML を読み直せる
    expect(names(parseKml(serializeKml(f)), [])).toEqual(['a', 'G'])
  })
})

describe('referencedFiles / descendantCount', () => {
  const files = { 'files/a b.png': new Uint8Array(1), 'files/z.png': new Uint8Array(1), '日本語.png': new Uint8Array(1) }
  it('KML が参照するファイルだけ残す（パーセントエンコードも）', () => {
    expect(Object.keys(referencedFiles('<href>files/a b.png</href>', files))).toEqual(['files/a b.png'])
    expect(Object.keys(referencedFiles('<href>files/a%20b.png</href><href>%E6%97%A5%E6%9C%AC%E8%AA%9E.png</href>', files)).sort()).toEqual(['files/a b.png', '日本語.png'].sort())
    expect(referencedFiles('<kml/>', files)).toEqual({})
  })
  it('入れ子の KML の中の href（相対・.. を含む）まで、たどって集める', () => {
    const enc = (t: string) => new TextEncoder().encode(t)
    const tree = {
      'l0/a/1.kml': enc('<kml><href>2/x.kml</href><href>../img/p.png</href><href>https://e.com/z.png</href></kml>'),
      'l0/a/2/x.kml': enc('<kml><Icon><href>../../img/q%20r.png</href></Icon></kml>'),
      'l0/img/p.png': new Uint8Array(1),
      'l0/img/q r.png': new Uint8Array(1),
      'l0/unref.png': new Uint8Array(1),
    }
    const out = referencedFiles('<kml><href>l0/a/1.kml</href></kml>', tree)
    expect(Object.keys(out).sort()).toEqual(['l0/a/1.kml', 'l0/a/2/x.kml', 'l0/img/p.png', 'l0/img/q r.png'].sort())
  })
  it('子孫の件数', () => {
    expect(descendantCount(featureAtPath(doc(), [0])!)).toBe(3)
    expect(descendantCount(featureAtPath(doc(), [1])!)).toBe(0)
  })
})

describe('featureInfo', () => {
  it('種類ごとの情報', () => {
    expect(featureInfo(featureAtPath(doc(), [1])!)).toEqual([['種類', 'Placemark'], ['形状', '点'], ['座標', '経度 139.9・緯度 35.9']])
    expect(featureInfo(featureAtPath(doc(), [0])!)[1][1]).toContain('Placemark 2・フォルダ 1')
    expect(featureInfo(featureAtPath(doc(), [2])!)[1]).toEqual(['リンク先', 'x.kml'])
  })
})

describe('editEntryDoc（エントリの置き換え）', () => {
  beforeEach(() => useKmlStore.setState({ entries: [], selection: null }))
  it('同じ位置で ID が入れ替わり、派生は外れ、hidden・resources・lineage を引き継ぐ。Cesium 用の file も作り直す', async () => {
    const d = doc()
    useKmlStore.setState({
      entries: [
        { id: 'x', name: 'x', status: 'loaded' },
        { id: 'a', name: 'レイヤー.kmz', status: 'loaded', doc: d, hidden: true, resources: { r: 'blob:r' }, files: { 'f.png': new Uint8Array([1]) }, base: { dir: '' } },
        { id: 'a1', name: 'd', status: 'loaded', parent: { id: 'a', path: [3] } },
        { id: 'y', name: 'y', status: 'loaded' },
      ],
      selection: { id: 'a1', path: [] },
    })
    const e = useKmlStore.getState().entries[1]
    const id = editEntryDoc(e, removeFeatureAt(d, [1])!)!
    const s = useKmlStore.getState()
    expect(s.entries.map((x) => x.id)).toEqual(['x', id, 'y'])
    expect(s.entries[1]).toMatchObject({ name: 'レイヤー.kmz', hidden: true, lineage: 'a', autoFly: false, resources: { r: 'blob:r' } })
    expect(names(s.entries[1].doc!, [])).toEqual(['F', 'n'])
    expect(s.selection).toBeNull()
    const zip = new Uint8Array(await s.entries[1].file!.arrayBuffer())
    expect([zip[0], zip[1]]).toEqual([0x50, 0x4b]) // 同梱ファイルがあるので KMZ
    expect(s.entries[1].file!.name).toBe('レイヤー.kmz')
  })
  it('派生エントリは編集できない（null）', () => {
    const e = { id: 'a1', name: 'd', status: 'loaded' as const, doc: doc(), parent: { id: 'a', path: [3] } }
    expect(editEntryDoc(e, doc())).toBeNull()
  })
})
