// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startNetworkLinks } from '../src/kml/linkManager'
import { writeKmz } from '../src/kml/kmz'
import { parseKml } from '../src/kml/parse'
import { useKmlStore } from '../src/store/kmlStore'
import { useSettings } from '../src/store/settingsStore'

// NetworkLink の循環参照・深さ上限の検出（Issue #10 の対策で、Cesium も linkManager 経由で取得するようになったため）

const HOST = 'https://t.test/'
const kml = (href?: string, name = 'doc') =>
  `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name>` +
  (href ? `<NetworkLink><name>link</name><Link><href>${href}</href></Link></NetworkLink>` : '') +
  `<Placemark><name>p</name><Point><coordinates>139,35,0</coordinates></Point></Placemark></Document></kml>`

/** 取得先ごとの KML 本文。fetch の呼び出し URL を記録する */
function mockServer(files: Record<string, string>) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url)
      const body = files[new URL(url).pathname.slice(1)]
      return body === undefined ? new Response('', { status: 404 }) : new Response(body, { status: 200 })
    }),
  )
  return calls
}

function addRoot(name: string, text: string) {
  const id = crypto.randomUUID()
  useKmlStore.getState().add({
    id,
    name,
    status: 'loaded',
    doc: parseKml(text),
    source: HOST + name,
    base: { url: HOST + name },
    depth: 0,
  })
  return id
}

const messages = () => Object.values(useKmlStore.getState().links).map((l) => l.message ?? '')
const derived = () => useKmlStore.getState().entries.filter((e) => e.parent)

describe('linkManager の循環参照・深さ上限', () => {
  let stop: () => void
  beforeEach(() => {
    useKmlStore.setState({ entries: [], links: {}, view: null })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stop = startNetworkLinks()
  })
  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('自己参照（a → a）は 1 回も取得せずに止める', async () => {
    const calls = mockServer({ 'a.kml': kml('a.kml') })
    addRoot('a.kml', kml('a.kml'))
    await vi.waitFor(() => expect(messages().some((m) => m.includes('循環参照'))).toBe(true))
    expect(calls).toHaveLength(0)
    expect(derived()).toHaveLength(0)
  })

  it('クエリや # が付いていても同じ文書とみなす（a → a.kml?x=1）', async () => {
    const calls = mockServer({ 'a.kml': kml('a.kml?x=1') })
    addRoot('a.kml', kml('a.kml?x=1#top'))
    await vi.waitFor(() => expect(messages().some((m) => m.includes('循環参照'))).toBe(true))
    expect(calls).toHaveLength(0)
  })

  it('2 文書にまたがる循環（a → b → a）は、b を 1 回取得したところで止める', async () => {
    const calls = mockServer({ 'a.kml': kml('b.kml'), 'b.kml': kml('a.kml', 'B') })
    addRoot('a.kml', kml('b.kml'))
    await vi.waitFor(() => expect(messages().some((m) => m.includes('循環参照'))).toBe(true))
    expect(calls).toEqual([HOST + 'b.kml'])
    expect(derived().map((e) => e.name)).toEqual(['B'])
  })

  it('3 文書の循環（a → b → c → a）も止まる', async () => {
    const calls = mockServer({ 'b.kml': kml('c.kml', 'B'), 'c.kml': kml('a.kml', 'C') })
    addRoot('a.kml', kml('b.kml'))
    await vi.waitFor(() => expect(messages().some((m) => m.includes('循環参照'))).toBe(true))
    expect(calls).toEqual([HOST + 'b.kml', HOST + 'c.kml'])
  })

  it('循環でない鎖でも、深さ 20 を超えては取得しない（階層タイルの深さは通す）', async () => {
    const files: Record<string, string> = {}
    for (let i = 1; i <= 29; i++) files[`d${i}.kml`] = kml(`d${i + 1}.kml`, `D${i}`)
    const calls = mockServer(files)
    addRoot('d0.kml', kml('d1.kml'))
    await vi.waitFor(() => expect(messages().some((m) => m.includes('上限'))).toBe(true))
    expect(calls).toHaveLength(20)
    expect(Math.max(...derived().map((e) => e.depth ?? 0))).toBe(20)
  })

  it('親を取り除くと、取得した派生エントリも取り除かれる', async () => {
    mockServer({ 'b.kml': kml(undefined, 'B') })
    const id = addRoot('a.kml', kml('b.kml'))
    await vi.waitFor(() => expect(derived()).toHaveLength(1))
    useKmlStore.getState().remove(id)
    await vi.waitFor(() => expect(derived()).toHaveLength(0))
  })
})

describe('URL から取得した KMZ の相対リンク', () => {
  let stop: () => void
  beforeEach(() => {
    useKmlStore.setState({ entries: [], links: {}, view: null })
    stop = startNetworkLinks()
  })
  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
  })

  it('同梱していないファイルは、KMZ の URL を基準に取得する（階層タイル。Issue #28 のデータの形）', async () => {
    const zip = (text: string) => writeKmz(text, {}) as BlobPart
    const calls: string[] = []
    const bodies: Record<string, BlobPart> = { '/d/a.kmz': zip(kml('b.kmz', 'A')), '/d/b.kmz': zip(kml('../c.kml', 'B')), '/d/c.kml': kml(undefined, 'C') }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(new URL(url).pathname)
      return new Response(new Blob([bodies[new URL(url).pathname]]), { status: 200 })
    }))
    addRoot('root.kml', kml('d/a.kmz'))
    await vi.waitFor(() => expect(derived()).toHaveLength(3))
    expect(calls).toEqual(['/d/a.kmz', '/d/b.kmz', '/d/c.kml'])
  })
})

describe('中継して読んだ KMZ の中の KML', () => {
  let stop: () => void
  beforeEach(() => {
    useKmlStore.setState({ entries: [], links: {}, view: null })
    useSettings.getState().apply({ proxyUrl: 'https://relay.test' })
    stop = startNetworkLinks()
  })
  afterEach(() => {
    stop()
    useSettings.getState().apply({ proxyUrl: '' })
    vi.unstubAllGlobals()
  })

  it('中の KML の画像も、中継を通す', async () => {
    const icon = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>child</name><Style><IconStyle><Icon><href>pin.png</href></Icon></IconStyle></Style></Document></kml>`
    const kmz = writeKmz(kml('child.kml', 'A'), { 'child.kml': new TextEncoder().encode(icon) }) as BlobPart
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!url.startsWith('https://relay.test')) throw new TypeError('CORS')
      return new Response(new Blob([kmz]), { status: 200 })
    }))
    addRoot('root.kml', kml('http://blocked.test/d/a.kmz'))
    await vi.waitFor(() => expect(derived()).toHaveLength(2))
    const child = derived().find((e) => e.name === 'child')!
    expect(await child.file!.text()).toContain(encodeURIComponent('http://blocked.test/d/pin.png'))
  })

  it('画像を書き換えた KMZ（本体だけ）でも、相対リンクの基準は KMZ のまま', async () => {
    const main = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name><Style><IconStyle><Icon><href>pin.png</href></Icon></IconStyle></Style><NetworkLink><Link><href>../c.kml</href></Link></NetworkLink></Document></kml>`
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!url.startsWith('https://relay.test')) throw new TypeError('CORS')
      const path = new URL(new URL(url).searchParams.get('url')!).pathname
      calls.push(path)
      return new Response(new Blob([path === '/d/a.kmz' ? (writeKmz(main, {}) as BlobPart) : kml(undefined, 'C')]), { status: 200 })
    }))
    addRoot('root.kml', kml('http://blocked2.test/d/a.kmz'))
    await vi.waitFor(() => expect(derived()).toHaveLength(2))
    expect(calls).toEqual(['/d/a.kmz', '/d/c.kml'])
  })
})

describe('linkManager の KMZ・フォルダ内の NetworkLink（SuperOverlay）', () => {
  let stop: () => void
  beforeEach(() => {
    useKmlStore.setState({ entries: [], links: {}, view: null })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stop = startNetworkLinks()
  })
  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const box = (w: number, s: number, e: number, n: number) => `<Region><LatLonAltBox><north>${n}</north><south>${s}</south><east>${e}</east><west>${w}</west></LatLonAltBox><Lod><minLodPixels>-1</minLodPixels><maxLodPixels>-1</maxLodPixels></Lod></Region>`
  // viewRefreshMode を書かない（Google Earth Pro の SuperOverlay の KMZ と同じ）。Region だけで制御される
  const nl = (name: string, href: string, region: string) => `<NetworkLink><name>${name}</name>${region}<Link><href>${href}</href></Link></NetworkLink>`
  const u8 = (s: string) => new TextEncoder().encode(s)
  const wrap = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>doc</name>${body}</Document></kml>`
  const overlay = (href: string) => `<GroundOverlay><Icon><href>${href}</href></Icon><LatLonBox><north>1</north><south>0</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>`

  function addArchiveRoot() {
    const id = crypto.randomUUID()
    useKmlStore.getState().add({
      id,
      name: 'root',
      status: 'loaded',
      doc: parseKml(wrap(nl('near', 'sub/near.kml', box(0, 0, 1, 1)) + nl('far', 'sub/far.kml', box(50, 50, 51, 51)))),
      resources: { 'img/a.png': 'blob:a' },
      files: { 'sub/near.kml': u8(wrap(overlay('../img/a.png'))), 'sub/far.kml': u8(wrap(overlay('../img/a.png'))) },
      base: { dir: '' },
      depth: 0,
    })
    return id
  }

  it('Region 付きで viewRefreshMode の無い NetworkLink は、Region が有効なものだけ取得する', async () => {
    useKmlStore.setState({ view: { west: 0.2, south: 0.2, east: 0.8, north: 0.8, widthPx: 800, heightPx: 600 } })
    addArchiveRoot()
    await vi.waitFor(() => expect(derived().map((e) => e.name)).toEqual(['doc']))
    expect(derived()).toHaveLength(1)
    const links = Object.values(useKmlStore.getState().links)
    expect(links.some((l) => l.status === 'inactive')).toBe(true) // far は取得していない
  })

  it('視点が far の Region へ動いたら取得し、near の Region から出たら外す', async () => {
    useKmlStore.setState({ view: { west: 0.2, south: 0.2, east: 0.8, north: 0.8, widthPx: 800, heightPx: 600 } })
    addArchiveRoot()
    await vi.waitFor(() => expect(derived()).toHaveLength(1))
    useKmlStore.setState({ view: { west: 50.2, south: 50.2, east: 50.8, north: 50.8, widthPx: 800, heightPx: 600 } })
    await vi.waitFor(() => expect(derived().map((e) => e.file?.name)).toEqual(['far.kml']))
  })

  it('入れ子の KML は、親と同じ同梱リソースを共有し、画像の相対 href（../img/a.png）がルートからのパスに直される', async () => {
    useKmlStore.setState({ view: { west: 0.2, south: 0.2, east: 0.8, north: 0.8, widthPx: 800, heightPx: 600 } })
    addArchiveRoot()
    await vi.waitFor(() => expect(derived()).toHaveLength(1))
    const d = derived()[0]
    expect(d.resources).toEqual({ 'img/a.png': 'blob:a' })
    expect(await d.file!.text()).toContain('<href>img/a.png</href>')
    expect(d.base).toEqual({ dir: 'sub' })
  })
})
