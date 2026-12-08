import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dropText } from './helpers'

/**
 * ScreenOverlay（画面に固定の画像）。3 エンジン共通の HTML の層なので、どのエンジンでも同じ位置・見た目になる。
 * 期待値は、地図の領域の大きさ（W × H）から、実装とは独立に手で計算する（fixtures/kml/valid/14-screenoverlay.kml の指定どおり）。
 * 「画面」は地図の領域（サイドバーを除く）。画像は HTML の <img> なので、色は厳密に比べられる。
 */

const FIXTURE = readFileSync('fixtures/kml/valid/14-screenoverlay.kml', 'utf8')

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

interface Box { left: number; top: number; width: number; height: number }

/** 地図の領域（.screen-overlays）の位置と大きさ */
const container = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector('.screen-overlays')!.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
  })

/** 名前（alt）ごとの <img> の位置（地図の領域の左上を原点とする px。回転後の外接）と、置かれているか */
const boxes = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('.screen-overlays')!.getBoundingClientRect()
    return Object.fromEntries(
      [...document.querySelectorAll<HTMLImageElement>('.screen-overlay')].map((img) => {
        const r = img.getBoundingClientRect()
        return [img.alt, { left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height, placed: img.style.visibility !== 'hidden' }]
      }),
    )
  })

/** スクリーンショットの (x, y)（ページの CSS px）の色 */
async function colorAt(page: Page, points: [number, number][]): Promise<number[][]> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([shot, points]) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const k = img.width / window.innerWidth
      return (points as [number, number][]).map(([x, y]) => Array.from(ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data.slice(0, 3)))
    },
    [shot, points] as const,
  )
}

const near = (a: number, b: number, tol = 1) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(tol)
const expectBox = (got: Box, want: Box) => {
  near(got.left, want.left)
  near(got.top, want.top)
  near(got.width, want.width)
  near(got.height, want.height)
}

async function waitPlaced(page: Page, n: number) {
  await expect.poll(async () => Object.values(await boxes(page)).filter((b) => b.placed).length, { timeout: 30_000 }).toBe(n)
}

/** fixture の指定どおりの期待の位置（地図の領域 W × H から） */
function expected(W: number, H: number): Record<string, Box> {
  // 回転 30° の 128×64 の外接: 幅 = 128 cos30 + 64 sin30、高さ = 128 sin30 + 64 cos30。中心は (0.75W, 0.5H)
  const rad = (30 * Math.PI) / 180
  const rw = 128 * Math.cos(rad) + 64 * Math.sin(rad)
  const rh = 128 * Math.sin(rad) + 64 * Math.cos(rad)
  return {
    center: { left: W / 2 - 30, top: H / 2 - 15, width: 60, height: 30 }, // 元の寸法 60×30 を画面の中央へ
    'top-left sized': { left: 0, top: 0, width: 100, height: 50 }, // size 100×50 px。左上
    'top-right inset': { left: W - 16 - 40, top: 16, width: 40, height: 30 }, // 画像の右上の角を、右・上から 16 px（元の寸法 40×30）
    'bottom-left aspect': { left: 0, top: H - (W * 0.25) / 2, width: W * 0.25, height: (W * 0.25) / 2 }, // 幅は画面の 25%、高さは縦横比（2:1）
    rotated: { left: 0.75 * W - rw / 2, top: H / 2 - rh / 2, width: rw, height: rh },
  }
}

async function check(page: Page, engine: string) {
  await waitPlaced(page, 5)
  const c = await container(page)
  const got = await boxes(page)
  const want = expected(c.w, c.h)
  expect(Object.keys(got).sort(), `${engine}: 描かれるのは 5 枚（visibility=0 の 1 枚は描かれない）`).toEqual(Object.keys(want).sort())
  for (const [name, w] of Object.entries(want)) expectBox(got[name], w)

  // 色（画面の画素）。無地の画像は、中心の色が画像の色そのまま
  const px = (b: Box): [number, number] => [c.x + b.left + b.width / 2, c.y + b.top + b.height / 2]
  const solid = await colorAt(page, [px(want.center), px(want['top-left sized']), px(want['top-right inset']), px(want['bottom-left aspect'])])
  expect(solid, `${engine}: 無地の画像の色（赤・青・緑・黄）`).toEqual([[255, 0, 0], [0, 0, 255], [0, 160, 0], [255, 220, 0]])

  // 回転（反時計回り 30°）。画像の中心から見て、左（赤）は左下へ、右（青）は右上へ、左上の緑のブロックは左（少し下）へ
  const [cx, cy] = [c.x + 0.75 * c.w, c.y + 0.5 * c.h]
  const rot = await colorAt(page, [
    [cx - 27.7, cy + 16], // 赤（画像の左 32 px の点を反時計回りに 30° 回した位置）
    [cx + 27.7, cy - 16], // 青（右 32 px）
    [cx - 53.6, cy + 3.2], // 緑のブロックの中心（左上 (-48,-24) を回した位置）
  ])
  expect(rot, `${engine}: 回転した画像の向き（赤・青・緑のブロック）`).toEqual([[255, 0, 0], [0, 0, 255], [0, 200, 0]])
}

test('ScreenOverlay が、MapLibre・Navara・CesiumJS のどれでも、期待の位置・大きさ・色・向きで描かれる', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '14.kml', FIXTURE)
  for (const e of ENGINES) {
    if (e.id !== '2d-maplibre') {
      await page.getByText(e.label, { exact: false }).first().click()
      await page.waitForTimeout(e.id === '3d-cesium' ? 10_000 : 8000)
    } else await page.waitForTimeout(3000)
    await check(page, e.id)
  }
})

test('地図の操作を邪魔しない（pointer-events: none）。CesiumJS が二重に描かない', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '14.kml', FIXTURE)
  await waitPlaced(page, 5)
  const c = await container(page)
  const r = await page.evaluate(
    ([x, y]) => ({
      containerPE: getComputedStyle(document.querySelector('.screen-overlays')!).pointerEvents,
      imgPE: [...document.querySelectorAll('.screen-overlay')].map((i) => getComputedStyle(i).pointerEvents),
      // 画像の真上の点で、クリックが画像に当たらない（その下の地図に届く）
      under: document.elementFromPoint(x, y)?.className ?? null,
    }),
    [c.x + c.w / 2, c.y + c.h / 2] as const,
  )
  expect(r.containerPE).toBe('none')
  expect(r.imgPE.every((p) => p === 'none')).toBe(true)
  expect(String(r.under)).not.toContain('screen-overlay')

  // CesiumJS の KmlDataSource は、screenOverlayContainer を渡さない限り ScreenOverlay を描かない（渡すと二重になる）
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.waitForTimeout(10_000)
  const others = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => !i.classList.contains('screen-overlay') && i.src.startsWith('data:image/png')).length)
  expect(others, 'Cesium が追加した ScreenOverlay の <img> が無い').toBe(0)
  expect(await page.locator('.screen-overlay').count(), '描かれるのは我々の 5 枚だけ').toBe(5)
})

test('ウィンドウの大きさが変わっても、位置が追従する', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '14.kml', FIXTURE)
  await waitPlaced(page, 5)
  for (const size of [{ width: 1000, height: 700 }, { width: 1400, height: 900 }]) {
    await page.setViewportSize(size)
    await expect
      .poll(async () => {
        const c = await container(page)
        const got = await boxes(page)
        const w = expected(c.w, c.h)
        return Object.entries(w).every(([n, b]) => Math.abs(got[n].left - b.left) <= 1 && Math.abs(got[n].top - b.top) <= 1 && Math.abs(got[n].width - b.width) <= 1)
      }, { timeout: 10_000 })
      .toBe(true)
  }
})

test('サイドバーのツリーに「画面オーバーレイ」として出る。名前検索には出さない（飛べないため）', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '14.kml', FIXTURE)
  await page.locator('.kml-tree-caret').first().click()
  await expect(page.locator('.kml-tree-label', { hasText: 'center' })).toBeVisible()
  const box = page.getByLabel('場所を検索')
  await box.fill('center')
  await box.press('Enter')
  await page.waitForTimeout(1500)
  await expect(page.locator('.search-result', { hasText: 'KML' }).filter({ hasText: 'center' })).toHaveCount(0)
})

// ---- 外部画像（本番では、CORS も Cross-Origin-Resource-Policy も無い外部画像が COEP で遮断され、描かれなかった） ----

const PNG = Buffer.from(FIXTURE.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64')
const ext = (name: string, href: string) =>
  `<ScreenOverlay><name>${name}</name><Icon><href>${href}</href></Icon><overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/><screenXY x="0" y="1" xunits="fraction" yunits="fraction"/><size x="64" y="32" xunits="pixels" yunits="pixels"/></ScreenOverlay>`

async function serveImage(handler: (origin: string | undefined) => { status: number; headers: Record<string, string> }): Promise<{ server: Server; url: string; requests: (string | undefined)[] }> {
  const requests: (string | undefined)[] = []
  const server = createServer((req, res) => {
    requests.push(req.headers.origin)
    const r = handler(req.headers.origin)
    res.writeHead(r.status, { 'content-type': 'image/png', ...r.headers })
    res.end(r.status === 200 ? PNG : '')
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/logo.png`, requests }
}

test('通常の取得が拒否される外部画像は、CORS（crossOrigin=anonymous）で取り直して描く。画像が無ければ警告して描かない', async ({ page }) => {
  test.setTimeout(120_000)
  // Origin ヘッダーが無い（通常の <img>）なら 403、CORS の取得（Origin あり）なら 200 + CORS 許可。
  // 本番で COEP が require-corp になる環境（Firefox など）で、CORP の無い画像が通常の取得で遮断されるのを、開発サーバーで再現する
  const corsOnly = await serveImage((origin) => (origin ? { status: 200, headers: { 'access-control-allow-origin': '*' } } : { status: 403, headers: {} }))
  const missing = await serveImage(() => ({ status: 404, headers: {} }))
  try {
    const warnings: string[] = []
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await dropText(page, 'ext.kml', `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${ext('cors-only', corsOnly.url)}${ext('missing', missing.url)}</Document></kml>`)
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.screen-overlay')].filter((i) => i.alt === 'cors-only' && i.naturalWidth > 0).length), { timeout: 30_000 })
      .toBe(1)
    expect(corsOnly.requests.some((o) => o === undefined), '最初は通常の取得（Origin なし）').toBe(true)
    expect(corsOnly.requests.some((o) => o !== undefined), '失敗したあと、CORS（Origin あり）で取り直した').toBe(true)
    await expect.poll(() => warnings.some((w) => w.includes('[ScreenOverlay] 画像を読み込めません')), { timeout: 30_000 }).toBe(true)
    expect(missing.requests.length, '画像が無いものは、通常 → CORS の 2 回で諦める').toBe(2)
  } finally {
    corsOnly.server.close()
    missing.server.close()
  }
})
