// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startNetworkLinks } from '../src/kml/linkManager'
import { parseKml } from '../src/kml/parse'
import { useKmlStore } from '../src/store/kmlStore'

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
