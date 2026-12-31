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

async function open(page: Page, shape: string, origin: 'upperLeft' | 'lowerLeft', volume: string) {
  const requested: number[] = []
  await page.route('https://tiles.example.test/**', (route) => {
    const [level, y, x] = new URL(route.request().url()).pathname.slice(1).replace('.png', '').split('/').map(Number)
    requested.push(level)
    void route.fulfill({ body: tile(level, x, y, origin), contentType: 'image/png', headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } })
  })
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'pyramid.kml', kml(shape, origin, volume))
  await page.waitForTimeout(3000)
  await page.evaluate(() => {
    const s = (window as any).__kmlEarthPro.debug['kml-store']()
    s.select({ id: s.entries[0].id, path: [0] })
  })
  await expect(page.getByTestId('photo-viewer')).toBeVisible({ timeout: 20_000 })
  return requested
}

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

test('矩形: タイルを 1 枚にまとめて表示し、余白は出ない', async ({ page }) => {
  await open(page, 'rectangle', 'lowerLeft', '<leftFov>-40</leftFov><rightFov>40</rightFov><bottomFov>-18</bottomFov><topFov>18</topFov>')
  const image = page.getByTestId('photo-image')
  const sample = () =>
    image.evaluate((c: HTMLCanvasElement) => {
      const at = (fx: number, fy: number) => [...c.getContext('2d')!.getImageData(Math.floor(fx * (c.width - 1)), Math.floor(fy * (c.height - 1)), 1, 1).data.slice(0, 3)].join(',')
      return [c.width, c.height, at(0, 0), at(0.25, 0.99), at(0.75, 0.01), at(1, 1)].join(' ')
    })
  await expect.poll(sample, { timeout: 30_000 }).toBe(`${WIDTH} ${HEIGHT} 255,0,0 255,0,0 0,0,255 0,0,255`)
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
