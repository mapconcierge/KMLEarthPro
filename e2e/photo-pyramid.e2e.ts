import { deflateSync } from 'node:zlib'
import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { countOverlayPixels, dropText } from './helpers'

/**
 * ImagePyramid（多解像度のタイル）の PhotoOverlay（Issue #61）。
 * タイルは作り物: 写真の左半分が赤、右半分が青、写真の外の余白は緑。余白が画面に出ず、赤と青が正しい位置に出ること
 */
const T = 256
const WIDTH = 4000
const HEIGHT = 1600
const MAX = 4

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data])
  let crc = 0xffffffff
  for (const b of body) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8)
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
  return out
}
/** T × T の RGB の PNG。color(x, y) で画素の色を決める */
function png(color: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((T * 3 + 1) * T)
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) raw.set(color(x, y), y * (T * 3 + 1) + 1 + x * 3)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(T, 0)
  head.writeUInt32BE(T, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function tile(level: number, x: number, y: number, origin: 'upperLeft' | 'lowerLeft'): Buffer {
  const k = 2 ** (MAX - level)
  const w = WIDTH / k
  const h = HEIGHT / k
  return png((px, py) => {
    const gx = x * T + px
    // 写真の上端からの位置。lowerLeft は、タイルの下の端から数える
    const gy = origin === 'upperLeft' ? y * T + py : h - (y * T + (T - py))
    if (gx >= w || gy >= h || gy < 0) return [0, 255, 0]
    return gx < w / 2 ? [255, 0, 0] : [0, 0, 255]
  })
}

const kml = (shape: string, origin: string, volume: string) => `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>pyramid</name><PhotoOverlay><name>tiles</name>
<Camera><longitude>139.7</longitude><latitude>35.69</latitude><altitude>2</altitude><heading>0</heading><tilt>90</tilt></Camera>
<Icon><href>https://tiles.example.test/$[level]/$[y]/$[x].png</href></Icon>
<ViewVolume>${volume}<near>10</near></ViewVolume>
<ImagePyramid><tileSize>${T}</tileSize><maxWidth>${WIDTH}</maxWidth><maxHeight>${HEIGHT}</maxHeight><gridOrigin>${origin}</gridOrigin></ImagePyramid>
<Point><coordinates>139.7,35.69</coordinates></Point><shape>${shape}</shape></PhotoOverlay></Document></kml>`

const PANO = '<leftFov>-180</leftFov><rightFov>180</rightFov><bottomFov>-70</bottomFov><topFov>70</topFov>'

/** cors: false は、CORS を許可しないサーバー。broken のレベルより下のパスは 404 */
async function serveTiles(page: Page, origin: 'upperLeft' | 'lowerLeft', cors = true) {
  const requested: number[] = []
  await page.route('https://tiles.example.test/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.startsWith('/missing/')) return void route.fulfill({ status: 404, body: '' })
    const [level, y, x] = path.slice(1).replace('.png', '').split('/').map(Number)
    requested.push(level)
    const headers: Record<string, string> = { 'cross-origin-resource-policy': 'cross-origin' }
    // 許可しないときは、別のオリジンを書く（何も書かないと、Playwright が許可のヘッダーを足す）
    headers['access-control-allow-origin'] = cors ? '*' : 'https://other.example.test'
    void route.fulfill({ body: tile(level, x, y, origin), contentType: 'image/png', headers })
  })
  return requested
}

async function select(page: Page, text: string, index = 0) {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'pyramid.kml', text)
  await page.waitForTimeout(3000)
  await pick(page, index)
  await expect(page.getByTestId('photo-viewer')).toBeVisible({ timeout: 20_000 })
}

const pick = (page: Page, index: number) =>
  page.evaluate((i) => {
    const s = (window as any).__kmlEarthPro.debug['kml-store']()
    s.select({ id: s.entries[0].id, path: [i] })
  }, index)

async function open(page: Page, shape: string, origin: 'upperLeft' | 'lowerLeft', volume: string, cors = true) {
  const requested = await serveTiles(page, origin, cors)
  await select(page, kml(shape, origin, volume))
  return requested
}

/** 矩形の写真の、画面に出ている色（左上・左下・右上・右下）と、緑（余白）の画素数 */
async function corners(page: Page): Promise<string> {
  const shot = (await page.getByTestId('photo-image').screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let green = 0
    for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 200 && d[i] < 60 && d[i + 2] < 60) green++
    const name = (fx: number, fy: number) => {
      const [r, g, b] = ctx.getImageData(Math.floor(fx * c.width), Math.floor(fy * c.height), 1, 1).data
      return r > 200 && g < 60 && b < 60 ? 'red' : b > 200 && r < 60 && g < 60 ? 'blue' : 'other'
    }
    return [name(0.03, 0.05), name(0.03, 0.95), name(0.97, 0.05), name(0.97, 0.95), green < 50 ? 'no-padding' : 'padding'].join(' ')
  }, shot)
}
const WHOLE = 'red red blue blue no-padding'
const RECT = '<leftFov>-40</leftFov><rightFov>40</rightFov><bottomFov>-18</bottomFov><topFov>18</topFov>'

const state = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['photo-viewer']())

for (const [shape, origin] of [
  ['sphere', 'upperLeft'],
  ['sphere', 'lowerLeft'],
  ['cylinder', 'upperLeft'],
] as const) {
  test(`${shape}（${origin}）: タイルを組み合わせて表示し、余白は出ない`, async ({ page }) => {
    const requested = await open(page, shape, origin, PANO)
    // 中心は赤と青の境。画面の解像度に合う細かいレベル（3 以上）まで読む
    await expect.poll(async () => (await state(page))?.level).toBeGreaterThanOrEqual(3)
    await expect.poll(async () => {
      const px = await countOverlayPixels(page)
      return px.red > 100_000 && px.blue > 100_000 && px.green < 500 && px.red / px.blue > 0.8 && px.red / px.blue < 1.25
    }, { timeout: 30_000 }).toBe(true)
    // 最大レベルは、112 枚のうち見える分だけ
    const { level } = await state(page)
    expect(requested.filter((l) => l === level).length).toBeLessThan(level === MAX ? 70 : 32)
    // 拡大すると、最大レベル
    const box = (await page.getByTestId('photo-pano').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300)
    await expect.poll(async () => (await state(page)).level).toBe(MAX)
    await expect.poll(async () => (await countOverlayPixels(page)).green, { timeout: 30_000 }).toBeLessThan(500)
  })
}

for (const cors of [true, false]) {
  test(`矩形: タイルを 1 枚にまとめて表示し、余白は出ない（CORS の許可${cors ? 'あり' : 'なし'}）`, async ({ page }) => {
    await open(page, 'rectangle', 'lowerLeft', RECT, cors)
    await expect.poll(() => corners(page), { timeout: 30_000 }).toBe(WHOLE)
    const size = await page.getByTestId('photo-image').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
    expect(size).toEqual([WIDTH, HEIGHT])
  })
}

test('矩形: 読み込めない写真のあとに別の写真を選ぶと、表示できる', async ({ page }) => {
  await serveTiles(page, 'upperLeft')
  const good = kml('rectangle', 'upperLeft', RECT)
  const overlay = good.slice(good.indexOf('<PhotoOverlay>'), good.indexOf('</Document>'))
  await select(page, good.replace(overlay, overlay.replace('tiles.example.test/', 'tiles.example.test/missing/').replace('>tiles<', '>broken<') + overlay))
  await expect(page.getByTestId('photo-viewer').getByRole('alert')).toContainText('読み込めません', { timeout: 30_000 })
  await pick(page, 1)
  await expect.poll(() => corners(page).catch(() => ''), { timeout: 30_000 }).toBe(WHOLE)
})

test('編集ダイアログのプレビューでも、タイルを組み合わせて表示する', async ({ page }) => {
  await open(page, 'sphere', 'upperLeft', PANO)
  await page.keyboard.press('Escape')
  await page.locator('.kml-tree').getByText('tiles').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ' }).click()
  const before = await page.getByTestId('photo-viewer').count() // ツリーで選んだままなので、選択のビューアーが出ていることがある
  await page.getByRole('button', { name: 'プレビュー', exact: true }).click()
  await expect(page.getByTestId('photo-viewer')).toHaveCount(before + 1)
  await expect.poll(async () => (await state(page))?.level).toBeGreaterThanOrEqual(3)
  await expect.poll(async () => {
    const px = await countOverlayPixels(page)
    return px.red > 50_000 && px.blue > 50_000 && px.green < 500
  }, { timeout: 30_000 }).toBe(true)
})
