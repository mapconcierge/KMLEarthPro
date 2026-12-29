// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { entryWithDoc, updateTargets, startNetworkLinks } from '../src/kml/linkManager'
import { parseKml } from '../src/kml/parse'
import { useKmlStore } from '../src/store/kmlStore'
import { readKmlEntry } from '../src/kml/ingest'
import { writeKmz } from '../src/kml/kmz'
import { useSettings } from '../src/store/settingsStore'

const kml = (body: string) => `<kml xmlns="http://www.opengis.net/kml/2.2">${body}</kml>`
const link = (name: string, href: string) => `<NetworkLink><name>${name}</name><Link><href>${href}</href></Link></NetworkLink>`
const BASE = 'https://t.test/'
const FILES: Record<string, string> = {
  'a.kml': kml(`<Document><name>a</name><Placemark id="p"><name>before</name><Point><coordinates>1,2</coordinates></Point></Placemark>${link('to b', 'b.kml')}</Document>`),
  'b.kml': kml('<Document><name>b</name></Document>'),
  'u.kml': kml('<NetworkLinkControl><Update><targetHref>a.kml</targetHref><Change><Placemark targetId="p"><name>after</name></Placemark></Change></Update></NetworkLinkControl>'),
}

let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  vi.unstubAllGlobals()
})

describe('NetworkLinkControl の Update', () => {
  it('読み込んだ文書を書き換える。中の NetworkLink は取り直さず、派生と選択を引き継ぐ', async () => {
    const requests: string[] = []
    // 更新元は、対象より後に届く順にしない（対象の読み込みを待てることを確かめる）
    vi.stubGlobal('fetch', async (url: string) => {
      const name = url.slice(BASE.length)
      requests.push(name)
      if (name === 'a.kml') await new Promise((r) => setTimeout(r, 100))
      return new Response(FILES[name])
    })
    stop = startNetworkLinks()
    const root = kml(`<Document>${link('a', `${BASE}a.kml`)}${link('u', `${BASE}u.kml`)}</Document>`)
    useKmlStore.getState().add({ id: 'root', name: 'root', status: 'loaded', doc: parseKml(root) })
    const entryOf = (name: string) => useKmlStore.getState().entries.find((e) => e.doc?.root.name === name)

    await vi.waitFor(() => expect(entryOf('a')?.doc?.root.children[0].name).toBe('after'))
    await vi.waitFor(() => expect(entryOf('b')).toBeDefined())
    const a = entryOf('a')!
    const { links } = useKmlStore.getState()
    expect(links['root/0']).toMatchObject({ status: 'loaded', derivedId: a.id })
    expect(entryOf('b')!.parent).toEqual({ id: a.id, path: [1] })
    expect(links[`${a.id}/1`]).toMatchObject({ status: 'loaded', derivedId: entryOf('b')!.id })
    expect(requests.sort()).toEqual(['a.kml', 'b.kml', 'u.kml'])
  })
})

describe('中継して読んだ文書の Update', () => {
  it('足された画像の参照も、中継を通す', async () => {
    useSettings.getState().apply({ proxyUrl: 'https://relay.test' })
    const doc = parseKml(kml('<Document/>'))
    const next = kml('<Document><Style><IconStyle><Icon><href>pin.png</href></Icon></IconStyle></Style></Document>')
    const out = entryWithDoc({ id: 'x', name: 'x', status: 'loaded', doc, base: { url: 'http://blocked.test/d/a.kml', proxied: true } }, parseKml(next), next)
    expect(await out.file!.text()).toContain(encodeURIComponent('http://blocked.test/d/pin.png'))
    useSettings.getState().apply({ proxyUrl: '' })
  })
})

describe('更新のたびに Update だけを返す NetworkLink', () => {
  it('表示中の内容を消さずに、書き換える', async () => {
    let n = 0
    vi.stubGlobal('fetch', async () => new Response(n++ === 0
      ? kml('<Document><name>a</name><Placemark id="p"><name>before</name><Point><coordinates>1,2</coordinates></Point></Placemark></Document>')
      : kml(`<NetworkLinkControl><Update><targetHref>${BASE}a.kml</targetHref><Change><Placemark targetId="p"><name>after</name></Placemark></Change></Update></NetworkLinkControl>`)))
    useKmlStore.setState({ entries: [], links: {} })
    stop = startNetworkLinks()
    const root = kml(`<Document><NetworkLink><Link><href>${BASE}a.kml</href><refreshMode>onInterval</refreshMode><refreshInterval>0.2</refreshInterval></Link></NetworkLink></Document>`)
    useKmlStore.getState().add({ id: 'root', name: 'root', status: 'loaded', doc: parseKml(root) })
    const derived = () => useKmlStore.getState().entries.filter((e) => e.parent)
    await vi.waitFor(() => expect(derived()[0]?.doc?.root.children[0]?.name).toBe('after'), { timeout: 4000 })
    expect(derived()).toHaveLength(1)
    expect(useKmlStore.getState().links['root/0']).toMatchObject({ status: 'loaded', derivedId: derived()[0].id })
  })
})

describe('Update の対象の見分け方', () => {
  const entry = (id: string, source: string, href?: string, files = {}) => ({ id, name: id, status: 'loaded' as const, source, href, files })
  const ids = (list: { id: string }[]) => list.map((e) => e.id)
  it('アーカイブ内の文書は、同じアーカイブに限る', () => {
    const files = {}
    const list = [entry('x', 'file:t.kml', undefined, files), entry('y', 'file:t.kml')]
    expect(ids(updateTargets(list, 'file:t.kml', files))).toEqual(['x'])
  })
  it('URL はクエリまで比べる', () => {
    const list = [entry('a', 'https://t.test/d.kml', 'https://t.test/d.kml?layer=a'), entry('b', 'https://t.test/d.kml', 'https://t.test/d.kml?layer=b')]
    expect(ids(updateTargets(list, 'https://t.test/d.kml?layer=a', {}))).toEqual(['a'])
    expect(ids(updateTargets(list, 'https://t.test/d.kml', {}))).toEqual([])
    expect(ids(updateTargets(list.slice(0, 1), 'https://t.test/d.kml', {}))).toEqual(['a'])
  })
})

describe('minRefreshPeriod', () => {
  it('表示範囲の変化による再取得も、下限より早くしない', async () => {
    let n = 0
    vi.stubGlobal('fetch', async () => {
      n++
      return new Response(kml('<NetworkLinkControl><minRefreshPeriod>60</minRefreshPeriod></NetworkLinkControl><Document/>'))
    })
    useKmlStore.setState({ entries: [], links: {}, view: null })
    stop = startNetworkLinks()
    const root = kml(`<Document><NetworkLink><Link><href>${BASE}v.kml</href><viewRefreshMode>onStop</viewRefreshMode><viewRefreshTime>0</viewRefreshTime></Link></NetworkLink></Document>`)
    const view = (west: number) => ({ west, south: 0, east: west + 1, north: 1, widthPx: 100, heightPx: 100 })
    useKmlStore.getState().setView(view(0))
    useKmlStore.getState().add({ id: 'root', name: 'root', status: 'loaded', doc: parseKml(root) })
    await vi.waitFor(() => expect(useKmlStore.getState().links['root/0']?.status).toBe('loaded'))
    useKmlStore.getState().setView(view(10))
    await new Promise((r) => setTimeout(r, 200))
    expect(n).toBe(1)
  })
})

describe('KMZ のメイン文書を指す Update', () => {
  it('アーカイブ内の別の KML から doc.kml を書き換える', async () => {
    const mark = '<Placemark id="p"><name>before</name></Placemark>'
    const update = kml('<NetworkLinkControl><Update><targetHref>doc.kml</targetHref><Change><Placemark targetId="p"><name>after</name></Placemark></Change></Update></NetworkLinkControl>')
    const bytes = writeKmz(kml(`<Document><name>main</name>${mark}${link('u', 'update.kml')}</Document>`), { 'update.kml': new TextEncoder().encode(update) })
    useKmlStore.setState({ entries: [], links: {}, view: null })
    stop = startNetworkLinks()
    useKmlStore.getState().add({ id: 'root', status: 'loaded', ...(await readKmlEntry(new File([bytes as BlobPart], 'a.kmz'))) })
    const main = () => useKmlStore.getState().entries.find((e) => e.doc?.root.name === 'main')
    await vi.waitFor(() => expect(main()?.doc?.root.children[0].name).toBe('after'))
  })
})

describe('Update で文書の名前が変わったとき', () => {
  it('レイヤー名も合わせる。付け直した名前は変えない', () => {
    const before = parseKml(kml('<Document><name>old</name></Document>'))
    const next = kml('<Document><name>new</name></Document>')
    const entry = (name: string) => entryWithDoc({ id: 'x', name, status: 'loaded', doc: before }, parseKml(next), next)
    expect(entry('old').name).toBe('new')
    expect(entry('mine').name).toBe('mine')
  })
})
