// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildKmlBlob, saveBaseName, saveKmlAs } from '../src/kml/save'
import { kmlProperties } from '../src/kml/properties'
import { updateEntryProperties } from '../src/kml/entry-actions'
import { isEntryHidden, useKmlStore, visibleEntries, type KmlEntry } from '../src/store/kmlStore'
import { parseKml } from '../src/kml/parse'

const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>テスト</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>1000</range></LookAt>
<Folder><name>f</name><Placemark><name>a</name><Point><coordinates>139.7,35.7</coordinates></Point></Placemark></Folder>
<Placemark><name>b</name><Point><coordinates>139.8,35.8</coordinates></Point></Placemark>
<NetworkLink><name>n</name><Link><href>x.kml</href></Link></NetworkLink></Document></kml>`
const entry = (id: string, extra: Partial<KmlEntry> = {}): KmlEntry => ({ id, name: id, status: 'loaded', ...extra })

describe('visibleEntries / isEntryHidden', () => {
  it('隠したレイヤーと、その派生（NetworkLink 先）を除く', () => {
    const entries = [
      entry('a', { hidden: true }),
      entry('a1', { parent: { id: 'a', path: [0] } }),
      entry('a2', { parent: { id: 'a1', path: [0] } }),
      entry('b'),
      entry('b1', { parent: { id: 'b', path: [0] } }),
    ]
    expect(visibleEntries(entries).map((e) => e.id)).toEqual(['b', 'b1'])
    expect(isEntryHidden(entries, 'a2')).toBe(true)
    expect(isEntryHidden(entries, 'b1')).toBe(false)
  })
  it('隠したものが無ければ同じ配列を返す', () => {
    const entries = [entry('a')]
    expect(visibleEntries(entries)).toBe(entries)
  })
  it('親子の循環があっても止まる', () => {
    const entries = [entry('a', { parent: { id: 'b', path: [] } }), entry('b', { parent: { id: 'a', path: [] } })]
    expect(isEntryHidden(entries, 'a')).toBe(false)
  })
})

describe('setHidden（store）', () => {
  beforeEach(() => useKmlStore.setState({ entries: [], selection: null }))
  it('隠すと autoFly が切れ、配下の選択が外れる。再表示で戻る', () => {
    useKmlStore.setState({ entries: [entry('a'), entry('a1', { parent: { id: 'a', path: [0] } })], selection: { id: 'a1', path: [] } })
    useKmlStore.getState().setHidden('a', true)
    expect(useKmlStore.getState().entries[0]).toMatchObject({ hidden: true, autoFly: false })
    expect(useKmlStore.getState().selection).toBeNull()
    useKmlStore.getState().setHidden('a', false)
    expect(visibleEntries(useKmlStore.getState().entries)).toHaveLength(2)
  })
})

describe('プロパティ', () => {
  it('種類・件数・視点・読み込み元', () => {
    const doc = parseKml(KML)
    const p = kmlProperties(entry('a', { doc, base: { url: 'https://example.com/a.kml' } }))!
    expect(p.counts).toEqual({ placemarks: 2, folders: 1, groundOverlays: 0, screenOverlays: 0, networkLinks: 1 })
    expect(p.source).toEqual({ kind: 'url', url: 'https://example.com/a.kml' })
    expect(p.archive).toBe(false)
    expect(p.view).toMatchObject({ kind: 'LookAt', longitude: 139.7, range: 1000 })
    expect(kmlProperties(entry('b', { doc, files: { 'x.png': new Uint8Array(1) } }))!.archive).toBe(true)
    expect(kmlProperties(entry('c'))).toBeNull()
  })
  it('名前と説明を更新する（文書のルートにも反映。空の名前は元のまま）', () => {
    const doc = parseKml(KML)
    useKmlStore.setState({ entries: [entry('a', { name: 'テスト', doc })], selection: null })
    updateEntryProperties(useKmlStore.getState().entries[0], { name: ' 新しい名前 ', description: '説明です' })
    let e = useKmlStore.getState().entries[0]
    expect(e.name).toBe('新しい名前')
    expect(e.doc!.root).toMatchObject({ name: '新しい名前', description: '説明です' })
    updateEntryProperties(e, { name: '  ', description: '' })
    e = useKmlStore.getState().entries[0]
    expect(e.name).toBe('新しい名前')
    expect(e.doc!.root.description).toBeUndefined()
  })
})

describe('名前をつけて場所を保存', () => {
  const e = entry('a', { name: 'a/b:c.kmz', doc: parseKml(KML) })
  it('ファイル名にできない文字と拡張子を直す', () => expect(saveBaseName(e)).toBe('a_b_c'))
  it('KML / KMZ の Blob を作る（KMZ は ZIP）', async () => {
    expect(buildKmlBlob(e, 'kml')!.type).toContain('kml')
    const kmz = new Uint8Array(await buildKmlBlob(e, 'kmz')!.arrayBuffer())
    expect([kmz[0], kmz[1]]).toEqual([0x50, 0x4b])
  })
  it('保存ダイアログがあれば、選んだ拡張子の形式で書く。キャンセルは cancelled', async () => {
    const write = vi.fn(), close = vi.fn()
    const picker = vi.fn(async (o: { suggestedName?: string }) => ({ name: 'x.kml', createWritable: async () => ({ write, close }), o }))
    expect(await saveKmlAs(e, picker as never)).toBe('saved')
    expect(picker.mock.calls[0][0].suggestedName).toBe('a_b_c.kmz')
    expect((write.mock.calls[0][0] as Blob).type).toContain('kml+xml')
    expect(close).toHaveBeenCalled()
    const abort = vi.fn(async () => { throw new DOMException('x', 'AbortError') })
    expect(await saveKmlAs(e, abort as never)).toBe('cancelled')
  })
})
