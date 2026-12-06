// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { addFolderAt } from '../src/kml/doc-edit'
import { clearFolderLayers, deleteFolder } from '../src/kml/entry-actions'
import { fileStamp } from '../src/kml/save'
import { buildMergeTree, countLayers, mergeLayers, prefixRelativeHrefs, prefixStyleIds } from '../src/kml/merge'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import { folderOf, moveEntryIn, PENDING_ID, useKmlStore, type KmlEntry } from '../src/store/kmlStore'

const e = (id: string, extra: Partial<KmlEntry> = {}): KmlEntry => ({ id, name: id, status: 'loaded', ...extra })
const ids = (es: KmlEntry[]) => es.map((x) => x.id)

describe('moveEntryIn（レイヤーの配置変更）', () => {
  const base = () => [e('a'), e('b'), e('b1', { parent: { id: 'b', path: [0] } }), e('c'), e('d', { folderId: 'F' })]
  it('同じフォルダ内で、beforeId の手前へ動かす', () => {
    expect(ids(moveEntryIn(base(), 'c', PENDING_ID, 'a'))).toEqual(['c', 'a', 'b', 'b1', 'd'])
  })
  it('beforeId が null なら、そのフォルダの最後のレイヤーの直後（フォルダが変わる）', () => {
    const out = moveEntryIn(base(), 'a', 'F', null)
    expect(ids(out)).toEqual(['b', 'b1', 'c', 'd', 'a'])
    expect(folderOf(out.find((x) => x.id === 'a')!)).toBe('F')
    // 空のフォルダへは、配列の末尾
    expect(ids(moveEntryIn(base(), 'a', 'G', null)).at(-1)).toBe('a')
  })
  it('別のフォルダのレイヤーの手前へ入れると、そのフォルダへ移る。自分自身の手前・派生・存在しない ID は無変更', () => {
    const out = moveEntryIn(base(), 'a', 'F', 'd')
    expect(folderOf(out.find((x) => x.id === 'a')!)).toBe('F')
    expect(ids(out)).toEqual(['b', 'b1', 'c', 'a', 'd'])
    expect(ids(moveEntryIn(base(), 'a', PENDING_ID, 'a'))).toEqual(['b', 'b1', 'c', 'a', 'd']) // 自分自身の手前＝末尾扱い（そのフォルダの最後）
    const b = base()
    expect(moveEntryIn(b, 'b1', 'F', null)).toBe(b)
    expect(moveEntryIn(b, 'zz', 'F', null)).toBe(b)
  })
})

describe('フォルダのストア操作', () => {
  beforeEach(() => useKmlStore.setState({ entries: [], folders: [], selection: null }))
  it('addFolder / renameFolder / removeFolder（子孫フォルダ・中のレイヤー・派生を連鎖で外す）', () => {
    const s = () => useKmlStore.getState()
    const f1 = s().addFolder(PENDING_ID, '親')
    const f2 = s().addFolder(f1, '子')
    s().renameFolder(f2, '子2')
    expect(s().folders.map((f) => [f.name, f.parentId])).toEqual([['親', PENDING_ID], ['子2', f1]])
    useKmlStore.setState({
      entries: [e('a'), e('x', { folderId: f1 }), e('x1', { parent: { id: 'x', path: [0] } }), e('y', { folderId: f2 }), e('z')],
      selection: { id: 'x1', path: [] },
    })
    expect(countLayers(f1, s().entries, s().folders)).toBe(2)
    deleteFolder(f1)
    expect(ids(s().entries)).toEqual(['a', 'z'])
    expect(s().folders).toEqual([])
    expect(s().selection).toBeNull()
  })
  it('replace（編集）は folderId を引き継ぐ', () => {
    useKmlStore.setState({ entries: [e('a', { folderId: 'F' })] })
    useKmlStore.getState().replace('a', { ...useKmlStore.getState().entries[0], id: 'a2' })
    expect(useKmlStore.getState().entries[0]).toMatchObject({ id: 'a2', folderId: 'F' })
  })
})

const KML = (n: string, href = 'files/p.png') => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${n}</name>
<Style id="s"><IconStyle><Icon><href>${href}</href></Icon></IconStyle></Style>
<StyleMap id="m"><Pair><key>normal</key><styleUrl>#s</styleUrl></Pair></StyleMap>
<Placemark><name>${n}-p</name><styleUrl>#m</styleUrl><Point><coordinates>139.7,35.7</coordinates></Point></Placemark>
<GroundOverlay><name>go</name><Icon><href>img/o.png</href></Icon><LatLonBox><north>1</north><south>0</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>
<NetworkLink><name>nl</name><Link><href>sub/x.kml</href></Link></NetworkLink>
<Folder><name>f</name><Placemark><name>q</name><styleUrl>#s</styleUrl><Point><coordinates>139.8,35.8</coordinates></Point></Placemark></Folder></Document></kml>`

describe('prefixStyleIds / prefixRelativeHrefs', () => {
  it('スタイル・StyleMap の ID と #参照に接頭辞。外部 URL の参照は不変', () => {
    const d = prefixStyleIds(parseKml(KML('A')), 'l0-')
    expect(Object.keys(d.styles)).toEqual(['l0-s'])
    expect(Object.keys(d.styleMaps)).toEqual(['l0-m'])
    expect(d.styleMaps['l0-m'].pairs.normal).toBe('#l0-s')
    expect((featureAtPath(d, [0]) as { styleUrl: string }).styleUrl).toBe('#l0-m')
    expect((featureAtPath(d, [3, 0]) as { styleUrl: string }).styleUrl).toBe('#l0-s')
    const ext = parseKml(KML('A').replace('#m', 'http://e.com/s.kml#m'))
    expect((featureAtPath(prefixStyleIds(ext, 'l0-'), [0]) as { styleUrl: string }).styleUrl).toBe('http://e.com/s.kml#m')
  })
  it('相対 href だけに接頭辞（絶対 URL・data:・/ 始まり・# 始まりは不変）', () => {
    const d = prefixRelativeHrefs(parseKml(KML('A')), 'l1/')
    expect(d.styles.s.icon?.href).toBe('l1/files/p.png')
    expect((featureAtPath(d, [1]) as { href: string }).href).toBe('l1/img/o.png')
    expect((featureAtPath(d, [2]) as { link: { href: string } }).link.href).toBe('l1/sub/x.kml')
    const abs = prefixRelativeHrefs(parseKml(KML('A', 'https://e.com/p.png')), 'l1/')
    expect(abs.styles.s.icon?.href).toBe('https://e.com/p.png')
    expect(prefixRelativeHrefs(parseKml(KML('A', 'data:image/png;base64,AA')), 'l1/').styles.s.icon?.href).toBe('data:image/png;base64,AA')
  })
})

describe('mergeLayers / buildMergeTree', () => {
  const entries: KmlEntry[] = [
    e('a', { name: 'レイヤーA', doc: parseKml(KML('A')), files: { 'files/p.png': new Uint8Array([1]), 'img/o.png': new Uint8Array([2]), 'unused.png': new Uint8Array([3]) } }),
    e('b', { name: 'レイヤーB', doc: parseKml(KML('B')), folderId: 'F' }),
    e('b1', { parent: { id: 'b', path: [2] }, doc: parseKml(KML('派生')) }),
    e('err', { status: 'error' }),
    e('c', { name: 'レイヤーC', doc: parseKml(KML('C')), folderId: 'G' }),
  ]
  const folders = [{ id: 'F', name: 'フォルダF', parentId: PENDING_ID }, { id: 'G', name: 'フォルダG', parentId: 'F' }]
  it('フォルダの入れ子を Folder に、レイヤーを名前つきの Folder にまとめる（派生・エラーは除く）', () => {
    const { doc } = mergeLayers(buildMergeTree(PENDING_ID, '保留', entries, folders))
    expect(doc.root).toMatchObject({ kind: 'Document', name: '保留' })
    const top = doc.root.children.map((c) => c.name)
    expect(top).toEqual(['フォルダF', 'レイヤーA']) // 子フォルダ → レイヤー
    const f = featureAtPath(doc, [0]) as { children: { name?: string; children?: { name?: string }[] }[] }
    expect(f.children.map((c) => c.name)).toEqual(['フォルダG', 'レイヤーB'])
    expect(countLayers(PENDING_ID, entries, folders)).toBe(4) // a, err, b, c（エラーのレイヤーも、削除の対象なので数える。派生は数えない）
  })
  it('スタイル ID が衝突せず、同梱ファイルは接頭辞つきで、参照されるものだけ。保存した KML を読み直せる', () => {
    const merged = mergeLayers(buildMergeTree(PENDING_ID, '保留', entries, folders))
    expect(Object.keys(merged.doc.styles).sort()).toEqual(['l0-s', 'l1-s', 'l2-s'].sort()) // 順序は 木の走査順（フォルダ → レイヤー）
    expect(Object.keys(merged.files).sort()).toEqual(['l2/files/p.png', 'l2/img/o.png', 'l2/unused.png'].sort()) // A だけが同梱ファイルを持つ（走査では最後）
    const reread = parseKml(serializeKml(merged.doc))
    expect(Object.keys(reread.styles).sort()).toEqual(['l0-s', 'l1-s', 'l2-s'])
    expect(JSON.stringify(reread).match(/"id":"s"/g)).toBeNull() // 接頭辞のない ID が残らない
    expect(reread.root.children.length).toBe(2)
  })
})

describe('addFolderAt', () => {
  it('ルート・フォルダの末尾に空のフォルダを足す。Placemark の下には足せない', () => {
    const d = parseKml(KML('A'))
    const root = addFolderAt(d, [], '新規')!
    expect(root.root.children.at(-1)).toMatchObject({ kind: 'Folder', name: '新規', children: [] })
    const nested = addFolderAt(d, [3], ' ')!
    expect((featureAtPath(nested, [3]) as { children: { name?: string }[] }).children.map((c) => c.name)).toEqual(['q', '新しいフォルダ'])
    expect(addFolderAt(d, [0], 'x')).toBeNull()
  })
})

describe('fileStamp / clearFolderLayers', () => {
  it('保存時刻（ローカル）を YYYYMMDDTHHMMSS に。ゼロ埋め', () => {
    expect(fileStamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('20260102T030405')
    expect(fileStamp(new Date(2026, 11, 31, 23, 59, 59))).toBe('20261231T235959')
    expect(fileStamp()).toMatch(/^\d{8}T\d{6}$/)
  })
  it('保留（子孫フォルダの中も）のレイヤーと派生を全部消す。フォルダは残る。数を返す', () => {
    useKmlStore.setState({
      folders: [{ id: 'F', name: 'F', parentId: PENDING_ID }, { id: 'G', name: 'G', parentId: 'F' }],
      entries: [e('a'), e('b', { folderId: 'F' }), e('b1', { parent: { id: 'b', path: [0] } }), e('c', { folderId: 'G' })],
      selection: null,
    })
    expect(clearFolderLayers(PENDING_ID)).toBe(3)
    expect(useKmlStore.getState().entries).toEqual([])
    expect(useKmlStore.getState().folders.map((f) => f.id)).toEqual(['F', 'G'])
    expect(clearFolderLayers(PENDING_ID)).toBe(0)
  })
  it('作ったフォルダだけをクリアすると、ほかのフォルダのレイヤーは残る', () => {
    useKmlStore.setState({ folders: [{ id: 'F', name: 'F', parentId: PENDING_ID }], entries: [e('a'), e('b', { folderId: 'F' })], selection: null })
    expect(clearFolderLayers('F')).toBe(1)
    expect(ids(useKmlStore.getState().entries)).toEqual(['a'])
  })
})
