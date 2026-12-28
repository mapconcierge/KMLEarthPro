// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../proxy/worker.js'
import { fetchViaProxy, proxyHrefs, viaProxy } from '../src/kml/proxy'
import { resolveHref } from '../src/kml/networkLink'
import { sanitizeSettings, useSettings } from '../src/store/settingsStore'

const RELAY = 'https://relay.test'
afterEach(() => {
  vi.unstubAllGlobals()
  useSettings.getState().apply({ proxyUrl: '' })
})

describe('中継を通した取得', () => {
  it('直接が遮られたら中継し、次からは初めから中継する', async () => {
    useSettings.getState().apply({ proxyUrl: RELAY })
    const seen: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url)
      if (!url.startsWith(RELAY)) throw new TypeError('Failed to fetch')
      return new Response('ok')
    })
    expect((await fetchViaProxy('http://a.test/x.kml', {})).proxied).toBe(true)
    await fetchViaProxy('http://a.test/y.kml', {})
    expect(seen).toEqual(['http://a.test/x.kml', viaProxy('http://a.test/x.kml'), viaProxy('http://a.test/y.kml')])
  })

  it('中継の指定が無ければ、そのまま失敗する', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(fetchViaProxy('http://b.test/x.kml', {})).rejects.toThrow('Failed to fetch')
  })

  it('同じ接続先と http の画像の参照だけを直す', () => {
    useSettings.getState().apply({ proxyUrl: RELAY })
    const kml = (h: string) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Style><IconStyle><Icon><href>${h}</href></Icon></IconStyle></Style></Document></kml>`
    expect(proxyHrefs(kml('img/a.png'), 'http://a.test/v/x.kml')).toContain(encodeURIComponent('http://a.test/v/img/a.png'))
    expect(proxyHrefs(kml('http://c.test/a.png'), 'http://a.test/x.kml')).toContain(RELAY)
    expect(proxyHrefs(kml('https://c.test/a.png'), 'http://a.test/x.kml')).toBeNull()
    expect(proxyHrefs(kml('http://maps.google.com/mapfiles/kml/shapes/info-i.png'), 'http://a.test/x.kml')).toBeNull()
    expect(proxyHrefs(kml('files/a.png'), 'http://a.test/x.kmz', { 'files/a.png': 1 })).toBeNull()
  })

  it('設定の URL は https（開発用は localhost）だけ', () => {
    expect(sanitizeSettings({ proxyUrl: ' https://r.test ' }).proxyUrl).toBe('https://r.test')
    expect(sanitizeSettings({ proxyUrl: 'http://localhost:8787' }).proxyUrl).toBe('http://localhost:8787')
    for (const bad of ['http://r.test', 'javascript:alert(1)', 'r.test']) expect(sanitizeSettings({ proxyUrl: bad }).proxyUrl).toBe('')
  })
})

describe('中継サーバー', () => {
  const env = { ALLOWED_ORIGINS: 'https://app.test' }
  const call = (url: string, headers: Record<string, string> = { origin: 'https://app.test' }, method = 'GET') =>
    worker.fetch(new Request(`${RELAY}/?url=${encodeURIComponent(url)}`, { headers, method }), env)

  it('許可した呼び出し元に、CORS と CORP を付けて返す。クッキーは返さない', async () => {
    vi.stubGlobal('fetch', async () => new Response('<kml/>', { headers: { 'content-type': 'application/vnd.google-earth.kml+xml', 'set-cookie': 'a=1' } }))
    const r = await call('http://a.test/x.kml')
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBe('https://app.test')
    expect(r.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(await r.text()).toBe('<kml/>')
  })

  it('呼び出し元・宛先・メソッド・種類を絞る', async () => {
    let requests = 0
    vi.stubGlobal('fetch', async () => (requests++, new Response('<html>', { headers: { 'content-type': 'text/html' } })))
    expect((await call('http://a.test/', { origin: 'https://evil.test' })).status).toBe(403)
    expect((await call('http://a.test/', {})).status).toBe(403)
    for (const url of ['file:///etc/passwd', 'http://localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/', 'http://192.168.1.1/', 'http://[::1]/', 'http://a.test:8080/', 'http://u:p@a.test/']) expect((await call(url)).status, url).toBe(400)
    expect((await call('http://a.test/', undefined, 'POST')).status).toBe(405)
    expect(requests).toBe(0)
    expect((await call('http://a.test/')).status).toBe(415)
  })

  it('内部の宛先への転送は拒否する', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }))
    expect((await call('http://a.test/')).status).toBe(400)
  })
})

describe('同梱していない相対リンクの解決', () => {
  const base = { dir: '', kmzUrl: 'https://t.test/d/a.kmz' }
  const to = (href: string, dir = '') => {
    const r = resolveHref(href, { ...base, dir }, {}, undefined)
    return r.kind === 'url' ? r.url : r.kind
  }
  it("'..' の位置や './' に関係なく、同じ場所になる", () => {
    for (const h of ['c.kml', './c.kml', '../c.kml', './../c.kml', 'x/../../c.kml']) expect(to(h)).toBe('https://t.test/d/c.kml')
    expect(to('../c.kml', 'sub')).toBe('https://t.test/d/c.kml')
    expect(to('../../c.kml', 'sub')).toBe('https://t.test/d/c.kml')
    expect(to('c.kml', 'sub')).toBe('https://t.test/d/sub/c.kml')
    expect(to('/c.kml', 'sub')).toBe('https://t.test/c.kml')
  })
})
