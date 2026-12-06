// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { clipFromFeature, clipFromLayer, clipFromPanelFolder } from '../src/kml/clipboard'
import { pasteAtFeature, pasteIntoDoc, pasteIntoPanelFolder } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import { featureAtPath } from '../src/kml/target'
import { copyToClipboard, useClipboard } from '../src/store/clipboardStore'
import { PENDING_ID, useKmlStore, type KmlEntry } from '../src/store/kmlStore'

// [0] F { [0,0] a, [0,1] b }   [1] c
const KML = (name: string, scale = 1) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document id="root"><name>${name}</name>
<Style id="s"><IconStyle><scale>${scale}</scale><Icon><href>files/p.png</href></Icon></IconStyle></Style>
<Folder id="ff"><name>F</name><Placemark id="pa"><name>a</name><styleUrl>#s</styleUrl><Point><coordinates>1,2</coordinates></Point></Placemark><Placemark><name>b</name><Point><coordinates>3,4</coordinates></Point></Placemark></Folder>
<Placemark><name>c</name><Point><coordinates>5,6</coordinates></Point></Placemark></Document></kml>`
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])
const entry = (id: string, name: string, extra: Partial<KmlEntry> = {}): KmlEntry => ({ id, name, status: 'loaded', doc: parseKml(KML(name)), files: { 'files/p.png': PNG, 'unused.png': new Uint8Array([1]) }, ...extra })
const tree = (d: ReturnType<typeof parseKml>, path: number[] = []): unknown => {
  const f = featureAtPath(d, path) as { name?: string; children?: unknown[] }
  return f.children ? { [f.name ?? '']: f.children.map((_, i) => tree(d, [...path, i])) } : f.name
}
const get = (id: string) => useKmlStore.getState().entries.find((e) => e.id === id)!
const byLineage = (id: string) => useKmlStore.getState().entries.find((e) => (e.lineage ?? e.id) === id)!

beforeEach(() => {
  useKmlStore.setState({ entries: [], folders: [], selection: null })
  useClipboard.setState({ clip: null })
})

describe('コピー（KML のソースとしてメモリへ）', () => {
  it('地物（と子孫）: 包みの Document の子が地物そのもの。ソースは読み直せ、参照される同梱ファイルだけ持つ', () => {
    const clip = clipFromFeature(entry('A', 'A'), [0])!
    expect(clip).toMatchObject({ kind: 'feature', name: 'F' })
    expect(clip.kml).toContain('<name>a</name>')
    expect(clip.kml).not.toContain('<name>c</name>')
    expect(tree(parseKml(clip.kml))).toEqual({ F: [{ F: ['a', 'b'] }] })
    expect(Object.keys(clip.files)).toEqual(['files/p.png']) // a の Style が参照する画像だけ（unused.png は含まない）
    expect(clipFromFeature(entry('A', 'A'), [])).toBeNull() // ルートは地物ではない
  })
  it('レイヤー: 文書全体を、名前つきの Folder にして包む', () => {
    const clip = clipFromLayer(entry('A', 'レイヤーA'))!
    expect(clip).toMatchObject({ kind: 'layer', name: 'レイヤーA' })
    expect(tree(parseKml(clip.kml))).toEqual({ レイヤーA: [{ レイヤーA: [{ F: ['a', 'b'] }, 'c'] }] })
  })
  it('パネルのフォルダ: 配下のレイヤーをまとめる（スタイル ID は衝突しない）。レイヤーが無ければ null', () => {
    expect(clipFromPanelFolder(PENDING_ID, '保留', [], [])).toBeNull()
    const entries = [entry('A', 'A'), entry('B', 'B', { folderId: 'G' })]
    const clip = clipFromPanelFolder(PENDING_ID, '保留', entries, [{ id: 'G', name: 'G', parentId: PENDING_ID }])!
    expect(clip).toMatchObject({ kind: 'folder', name: '保留' })
    const doc = parseKml(clip.kml)
    expect(Object.keys(doc.styles).sort()).toEqual(['l0-s', 'l1-s'])
    expect(Object.keys(clip.files).sort()).toEqual(['l0/files/p.png', 'l1/files/p.png'])
  })
  it('copyToClipboard は、作れなかった（null）ときに前のコピーを消さない', () => {
    copyToClipboard(clipFromLayer(entry('A', 'A')))
    copyToClipboard(null)
    expect(useClipboard.getState().clip?.name).toBe('A')
  })
})

describe('貼り付け', () => {
  it('クリップボードが空なら何もしない', () => {
    useKmlStore.setState({ entries: [entry('A', 'A')] })
    expect(pasteIntoDoc('A', [], null)).toBe(false)
    expect(pasteIntoPanelFolder(PENDING_ID)).toBeNull()
  })
  it('フォルダの末尾・Placemark の直後・レイヤーのルートの末尾に入る。クリップボードは消えず、何度でも貼れる。id 属性は外れる', () => {
    useKmlStore.setState({ entries: [entry('A', 'A'), entry('B', 'B')] })
    copyToClipboard(clipFromFeature(get('A'), [0, 0])) // Placemark a（Style s・画像つき）
    expect(pasteAtFeature('B', [0])).toBe(true) // フォルダ F の末尾
    expect(tree(byLineage('B').doc!)).toEqual({ B: [{ F: ['a', 'b', 'a'] }, 'c'] })
    expect(pasteAtFeature(byLineage('B').id, [1])).toBe(true) // Placemark c の直後（ルート）
    expect(tree(byLineage('B').doc!)).toEqual({ B: [{ F: ['a', 'b', 'a'] }, 'c', 'a'] })
    expect(pasteIntoDoc(byLineage('B').id, [], null)).toBe(true) // ルートの末尾
    expect(tree(byLineage('B').doc!)).toEqual({ B: [{ F: ['a', 'b', 'a'] }, 'c', 'a', 'a'] })
    expect(useClipboard.getState().clip).not.toBeNull()
    const kml = byLineage('B').doc!
    // id 属性は貼り付けで外す: 貼った a（id="pa" を持っていた）に id が残らない
    expect((featureAtPath(kml, [0, 2]) as { id?: string }).id).toBeUndefined()
    // 元の a の id は、貼り付けと関係なく残る
    expect((featureAtPath(get('A').doc!, [0, 0]) as { id?: string }).id).toBe('pa')
  })
  it('スタイル: 同名・同内容は再利用、内容が違えば改名。同梱ファイルは接頭辞つきで移り、Blob URL が付く', () => {
    useKmlStore.setState({ entries: [entry('A', 'A'), entry('B', 'B', { doc: parseKml(KML('B', 2)) })] })
    copyToClipboard(clipFromFeature(get('A'), [0, 0]))
    pasteIntoDoc('B', [], null)
    const b = byLineage('B')
    expect(Object.keys(b.doc!.styles).sort()).toEqual(['m1-s', 's'])
    expect((featureAtPath(b.doc!, [2]) as { styleUrl: string }).styleUrl).toBe('#m1-s')
    expect(Object.keys(b.files ?? {})).toContain('m1/files/p.png')
    expect(b.resources?.['m1/files/p.png']).toMatch(/^blob:/)
    // 同内容のスタイルなら再利用（改名しない）
    useKmlStore.setState({ entries: [entry('A', 'A'), entry('C', 'C')] })
    copyToClipboard(clipFromFeature(get('A'), [0, 0]))
    pasteIntoDoc('C', [], null)
    expect(Object.keys(byLineage('C').doc!.styles)).toEqual(['s'])
  })
  it('コピー元を消しても貼り付けられる（メモリの KML ソースから）。派生エントリには貼れない', () => {
    useKmlStore.setState({ entries: [entry('A', 'A'), entry('B', 'B'), entry('d', 'd', { parent: { id: 'B', path: [1] } })] })
    copyToClipboard(clipFromLayer(get('A')))
    useKmlStore.setState({ entries: useKmlStore.getState().entries.filter((e) => e.id !== 'A') })
    expect(pasteIntoDoc('d', [], null)).toBe(false)
    expect(pasteIntoDoc('B', [], null)).toBe(true) // レイヤーのコピーは、名前つきの Folder として入る
    expect(tree(byLineage('B').doc!)).toEqual({ B: [{ F: ['a', 'b'] }, 'c', { A: [{ F: ['a', 'b'] }, 'c'] }] })
  })
  it('パネルのフォルダへ: 新しい KML レイヤーとして、そのフォルダの末尾に置かれる（地物はその 1 つを含み、フォルダ・レイヤーは中身を持つ）', () => {
    useKmlStore.setState({ entries: [entry('A', 'A'), entry('z', 'z', { folderId: 'G' }), entry('y', 'y')], folders: [{ id: 'G', name: 'G', parentId: PENDING_ID }] })
    copyToClipboard(clipFromFeature(get('A'), [1])) // Placemark c
    const id1 = pasteIntoPanelFolder('G')!
    const e1 = get(id1)
    expect(e1).toMatchObject({ name: 'c', folderId: 'G', status: 'loaded' })
    expect(tree(e1.doc!)).toEqual({ c: ['c'] })
    expect(useKmlStore.getState().entries.map((e) => e.id).filter((x) => x === 'z' || x === id1)).toEqual(['z', id1]) // G の末尾
    copyToClipboard(clipFromFeature(get('A'), [0])) // フォルダ F
    const e2 = get(pasteIntoPanelFolder(PENDING_ID)!)
    expect(e2).toMatchObject({ name: 'F', folderId: PENDING_ID })
    expect(tree(e2.doc!)).toEqual({ F: ['a', 'b'] })
    expect(e2.file).toBeInstanceOf(File)
  })
})
