import { expect, test } from './fixtures'
import { execSync } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { readFileSync } from 'node:fs'
import { countOverlayPixels } from './helpers'

/**
 * 本番（GitHub Pages）相当の初回の流れ。Pages は COOP / COEP ヘッダーを付けられないので、coi-serviceworker が Service Worker で付け、
 * ページをリロードして crossOriginIsolated にする。その Service Worker に GroundOverlay のタイル中継を合体させた（public/app-sw.js）ので、
 * 合体しても初回の流れが壊れていないこと、その後 Navara でオーバーレイが描かれることを確かめる。
 * `vite build` の成果物を、ヘッダーを付けない素の静的サーバー（/KMLEarthPro/ 配下）で配って再現する（実際の Pages では未確認）。
 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.map': 'application/json', '.xml': 'application/xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon',
}

let server: Server
let baseURL = ''
let docHeaders: Record<string, string> = {}

test.beforeAll(async () => {
  test.setTimeout(240_000)
  const out = mkdtempSync(join(tmpdir(), 'kmlearth-site-'))
  // tsc は通さない（ビルドの成果物だけが要る）。vite の base は /KMLEarthPro/
  execSync(`node scripts/copy-static-deps.mjs && node scripts/build-app-sw.mjs && npx vite build --outDir "${out}" --emptyOutDir`, { stdio: 'pipe' })
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (!url.pathname.startsWith('/KMLEarthPro/')) {
      res.writeHead(404).end()
      return
    }
    let file = normalize(join(out, decodeURIComponent(url.pathname.slice('/KMLEarthPro/'.length))))
    if (!file.startsWith(out)) return void res.writeHead(403).end()
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) return void res.writeHead(404).end()
    // COOP / COEP / CORP は付けない（GitHub Pages と同じ）
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/KMLEarthPro/`
})
test.afterAll(() => void server?.close())

test('本番相当: 初回にリロードして分離され、Service Worker は app-sw.js（タイル中継つき）になり、Navara でオーバーレイが描かれる', async ({ browser }) => {
  test.setTimeout(300_000)
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  let navigations = 0
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations++ })
  page.on('response', (r) => { if (r.request().isNavigationRequest() && r.url() === baseURL && !Object.keys(docHeaders).length) docHeaders = r.headers() })
  try {
    await page.goto('')
    // 初回: ヘッダーが無いので crossOriginIsolated は false → Service Worker を登録 → リロード → true
    await page.waitForFunction(() => window.crossOriginIsolated && !!navigator.serviceWorker.controller, undefined, { timeout: 90_000 })
    console.log('ナビゲーション回数', navigations)
    expect(navigations, '初回のリロードは 1 回（無限に繰り返さない）').toBeLessThanOrEqual(3)
    expect(docHeaders['cross-origin-opener-policy'], '最初の文書にはヘッダーが無い（Pages 相当）').toBeUndefined()
    const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL)
    expect(sw, 'coi と中継を合体した app-sw.js が動いている').toBe(`${baseURL}app-sw.js`)

    // 本番ビルドには、開発用の窓口（__kmlEarthPro）が無いので、画面の色の画素数で確かめる
    await page.locator('.map-view').waitFor()
    await page.evaluate((t) => {
      const dt = new DataTransfer()
      dt.items.add(new File([t], '13.kml'))
      document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8'))
    await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(5000)
    await page.getByText('Navara 3D', { exact: false }).first().click()
    let px = { red: 0, blue: 0, green: 0 }
    await expect
      .poll(async () => ((px = await countOverlayPixels(page)), px.red > 5000 && px.blue > 5000 && px.green > 300), { timeout: 150_000, intervals: [4000] })
      .toBe(true)
    console.log(`本番相当 Navara: 赤 ${px.red}px 青 ${px.blue}px 緑 ${px.green}px`)
    // 2 回目の読み込み（SW が有効な状態）でも、すぐ分離され、リロードが繰り返されない
    navigations = 0
    await page.reload()
    await page.waitForFunction(() => window.crossOriginIsolated, undefined, { timeout: 30_000 })
    await page.waitForTimeout(3000)
    expect(navigations, '2 回目以降はリロードが起きない').toBe(1)
  } finally {
    await context.close()
  }
})

test('本番相当: CORS も CORP も無い外部画像の ScreenOverlay が出る。文書の COEP は credentialless（開発サーバーと同じ）', async ({ browser }) => {
  test.setTimeout(240_000)
  // 本番だけ COEP が require-corp で、外部画像が遮断されていた（開発サーバーは最初から credentialless）。
  // 画像のサーバーは、CORS も Cross-Origin-Resource-Policy も付けない（多くの KML の画像サーバーと同じ）
  const fixture = readFileSync('fixtures/kml/valid/14-screenoverlay.kml', 'utf8')
  const png = Buffer.from(fixture.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64')
  const plain = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(png)
  })
  const corsOnly = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'access-control-allow-origin': '*' })
    res.end(png)
  })
  await Promise.all([plain, corsOnly].map((s) => new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))))
  const url = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}/logo.png`
  const so = (name: string, href: string, y: number) =>
    `<ScreenOverlay><name>${name}</name><Icon><href>${href}</href></Icon><overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/><screenXY x="0" y="${y}" xunits="fraction" yunits="fraction"/><size x="64" y="32" xunits="pixels" yunits="pixels"/></ScreenOverlay>`
  const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${so('plain', url(plain), 1)}${so('cors-only', url(corsOnly), 0.8)}</Document></kml>`

  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  try {
    await page.goto('')
    await page.waitForFunction(() => window.crossOriginIsolated && !!navigator.serviceWorker.controller, undefined, { timeout: 90_000 })
    // Service Worker が制御している状態で読み込み直したときの、文書のヘッダー
    const res = await page.reload()
    const headers = res!.headers()
    expect(headers['cross-origin-embedder-policy'], '文書の COEP（Chromium）').toBe('credentialless')
    await page.waitForFunction(() => window.crossOriginIsolated, undefined, { timeout: 30_000 })

    await page.locator('.map-view').waitFor()
    await page.evaluate((t) => {
      const dt = new DataTransfer()
      dt.items.add(new File([t], 'ext.kml'))
      document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, kml)
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.screen-overlay')].filter((i) => i.naturalWidth > 0).map((i) => i.alt).sort()), { timeout: 30_000 })
      .toEqual(['cors-only', 'plain'])
  } finally {
    await context.close()
    plain.close()
    corsOnly.close()
  }
})

test('本番相当（COEP 下）: EOxCloudless 2025 のタイルが、3 エンジンとも読めて（200）、遮断されない', async ({ browser }) => {
  test.setTimeout(300_000)
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const ok: string[] = []
  const failed: string[] = []
  page.on('response', (r) => { if (r.url().includes('tiles.maps.eox.at') && r.status() === 200) ok.push(r.url()) })
  page.on('requestfailed', (r) => { if (r.url().includes('tiles.maps.eox.at')) failed.push(`${r.url()} ${r.failure()?.errorText}`) })
  try {
    await page.goto('')
    await page.waitForFunction(() => window.crossOriginIsolated && !!navigator.serviceWorker.controller, undefined, { timeout: 90_000 })
    await page.locator('.map-view').waitFor()
    for (const name of ['MapLibre GL JS', 'Navara 3D', 'CesiumJS']) {
      const before = ok.length
      await page.getByText(name, { exact: false }).first().click()
      // エンジンごとに、新しいタイルが読めること（キャッシュ済みでも、別エンジンは別の取得をする）
      await expect.poll(() => ok.length, { timeout: 90_000, intervals: [3000], message: `${name}: EOx タイルの取得` }).toBeGreaterThan(before)
    }
    expect(failed, '遮断・失敗したタイルが無い').toEqual([])
  } finally {
    await context.close()
  }
})
