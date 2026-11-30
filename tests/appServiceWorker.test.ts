// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// SW の準備に時間切れがあること（有効にならない環境で ready が永遠に解決されず、Navara の KML 全体の描画を止めないため）。
// モジュールの状態（ready の使い回し）があるので、テストごとに読み直す

const load = async () => {
  vi.resetModules()
  return import('../src/sw/appServiceWorker')
}

describe('ensureAppServiceWorker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('serviceWorker が無い環境では、すぐ false', async () => {
    vi.stubGlobal('navigator', {})
    const { ensureAppServiceWorker } = await load()
    expect(await ensureAppServiceWorker()).toBe(false)
  })
  it('セキュアでないコンテキストでは false', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })
    vi.stubGlobal('navigator', { serviceWorker: {} })
    const { ensureAppServiceWorker } = await load()
    expect(await ensureAppServiceWorker()).toBe(false)
  })
  it('ready が永遠に解決されなくても、時間切れで false を返す（描画を止めない）', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { addEventListener: () => {}, register: async () => ({}), ready: new Promise(() => {}) } })
    const { ensureAppServiceWorker, SW_TIMEOUT_MS } = await load()
    const p = ensureAppServiceWorker()
    await vi.advanceTimersByTimeAsync(SW_TIMEOUT_MS + 10)
    expect(await p).toBe(false)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('秒以内に使える状態になりませんでした'))
  })
  it('登録が失敗（拒否）したら、警告して false', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { addEventListener: () => {}, register: async () => { throw new Error('blocked') }, ready: new Promise(() => {}) } })
    const { ensureAppServiceWorker } = await load()
    expect(await ensureAppServiceWorker()).toBe(false)
    expect(console.warn).toHaveBeenCalledWith('[SW] Service Worker を使えません:', expect.any(Error))
  })
  it('準備できて ping に PNG が返れば true。成功したあとに時間切れの警告は出ない。結果は使い回す', async () => {
    const fetchMock = vi.fn(async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('navigator', { serviceWorker: { controller: {}, addEventListener: () => {}, register: async () => ({}), ready: Promise.resolve({}) } })
    const { ensureAppServiceWorker, SW_TIMEOUT_MS } = await load()
    expect(await ensureAppServiceWorker()).toBe(true)
    expect(await ensureAppServiceWorker()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SW_TIMEOUT_MS + 10)
    expect(console.warn).not.toHaveBeenCalled()
  })
  it('ping が PNG でなければ（SW が横取りしていない。SPA の index.html など）false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })))
    vi.stubGlobal('navigator', { serviceWorker: { controller: {}, addEventListener: () => {}, register: async () => ({}), ready: Promise.resolve({}) } })
    const { ensureAppServiceWorker } = await load()
    expect(await ensureAppServiceWorker()).toBe(false)
  })
})
