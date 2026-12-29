// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { entryWithDoc, isUpdateTarget, startNetworkLinks } from '../src/kml/linkManager'
import { parseKml } from '../src/kml/parse'
import { useKmlStore } from '../src/store/kmlStore'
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

describe('アーカイブ内の文書を指す Update', () => {
  it('同じアーカイブの文書だけが対象になる', () => {
    const files = {}
    const e = { id: 'x', name: 'x', status: 'loaded' as const, source: 'file:target.kml', files }
    expect(isUpdateTarget(e, 'file:target.kml', files)).toBe(true)
    expect(isUpdateTarget(e, 'file:target.kml', {})).toBe(false)
    expect(isUpdateTarget({ ...e, source: 'https://t.test/a.kml' }, 'https://t.test/a.kml', {})).toBe(true)
  })
})
