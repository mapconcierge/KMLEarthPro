import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error 型宣言の無い .mjs
import { assembleAppSw } from '../scripts/build-app-sw.mjs'

// 生成した Service Worker（タイル中継 + coi-serviceworker + COEP の設定）を、偽の SW の環境で動かし、文書に付く COEP を確かめる。
// 開発サーバーは credentialless、本番（GitHub Pages）は coi-serviceworker が require-corp にして、CORS も CORP も無い外部画像
// （ScreenOverlay の <img>）が本番だけ遮断された。本番も Firefox 以外は credentialless にそろえる。

const SRC = assembleAppSw(
  readFileSync(new URL('../src/sw/tile-relay.js', import.meta.url), 'utf-8'),
  readFileSync(new URL('../third_party/coi-serviceworker.min.js', import.meta.url), 'utf-8'),
) as string

type Listener = (event: unknown) => void

/** 新しい SW として起動する（毎回、状態は初期値。再起動を表す）。ページからのメッセージは送らない */
function boot(userAgent: string) {
  const listeners: Record<string, Listener[]> = {}
  const self = {
    navigator: { userAgent },
    clients: { claim: async () => {}, matchAll: async () => [] },
    registration: { unregister: async () => {} },
    skipWaiting: () => {},
    addEventListener: (t: string, fn: Listener) => void (listeners[t] ??= []).push(fn),
    dispatchEvent: (e: { type: string }) => void (listeners[e.type] ?? []).forEach((fn) => fn(e)),
  }
  new Function('self', SRC)(self)
  return {
    /** ページの読み込み（ナビゲーション）の応答 */
    async navigate() {
      let promise: Promise<Response> | undefined
      const event = { request: { url: 'https://example.test/KMLEarthPro/', mode: 'navigate', cache: 'default' }, respondWith: (p: Promise<Response>) => void (promise = p) }
      ;(listeners.fetch ?? []).forEach((fn) => { if (!promise) fn(event) })
      return promise!
    },
    /** ページからのメッセージ（coi-serviceworker の window 側が、読み込みのたびに送る） */
    message: (data: unknown) => (listeners.message ?? []).forEach((fn) => fn({ data })),
  }
}

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

describe('app-sw.js が文書に付ける COEP', () => {
  afterEach(() => vi.unstubAllGlobals())
  const withFetch = () => vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })))

  it('Chrome は credentialless（CORS・CORP が無い外部画像も出る。開発サーバーと同じ）。起動しただけで、ページからのメッセージが無くても', async () => {
    withFetch()
    const r = await boot(CHROME).navigate()
    expect(r.headers.get('cross-origin-embedder-policy')).toBe('credentialless')
    expect(r.headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })
  it('再起動（新しい SW として起動）の直後の最初のページ読み込みでも credentialless（以前は、値が失われて require-corp になりえた）', async () => {
    withFetch()
    for (let i = 0; i < 3; i++) expect((await boot(CHROME).navigate()).headers.get('cross-origin-embedder-policy')).toBe('credentialless')
  })
  it('Firefox は従来どおり require-corp（対応を確認できていない）。CORP も付く', async () => {
    withFetch()
    const r = await boot(FIREFOX).navigate()
    expect(r.headers.get('cross-origin-embedder-policy')).toBe('require-corp')
    expect(r.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
  })
  it('Safari など、Firefox 以外は credentialless（coi-serviceworker の元の既定と同じ判定）', async () => {
    withFetch()
    expect((await boot(SAFARI).navigate()).headers.get('cross-origin-embedder-policy')).toBe('credentialless')
  })
  it('ページからのメッセージ（window.coi の値）が来れば、それに従う（ページ側と同じ判定なので、通常は同じ値）', async () => {
    withFetch()
    const sw = boot(CHROME)
    sw.message({ type: 'coepCredentialless', value: false })
    expect((await sw.navigate()).headers.get('cross-origin-embedder-policy')).toBe('require-corp')
    sw.message({ type: 'coepCredentialless', value: true })
    expect((await sw.navigate()).headers.get('cross-origin-embedder-policy')).toBe('credentialless')
  })
})
