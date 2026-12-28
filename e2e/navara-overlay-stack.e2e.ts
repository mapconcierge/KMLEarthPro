import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { deflateSync } from 'node:zlib'
import { dropText, isBluish, isGreenish, isRedish, poseOf, setPose } from './helpers'

/**
 * Navara は地形に貼る raster レイヤーを、シーン全体で 4 枚（基図を含め 5 枚）までしか持てない（`show:false` も数に入る）。
 * 階層タイルの KML（NetworkLink の入れ子で、親子が同時に有効）でも、全 GroundOverlay を 1 つのレイヤーに合成して描けることを確かめる。
 * 6 階層（色: 赤・緑・青・赤・緑・青）の GroundOverlay を、中心が同じで半幅が半分ずつになる範囲に重ねる。
 * 中心は最も細かい階層（青）、外へ向かって、緑 → 赤の順に見える。合成しないと 5 枚目以降が描かれず、中心が赤になる。
 */

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
function pngBytes(r: number, g: number, b: number): Buffer {
  const W = 16, raw = Buffer.alloc((W * 3 + 1) * W)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1); raw[o + 1 + x * 3] = r; raw[o + 2 + x * 3] = g; raw[o + 3 + x * 3] = b }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(W, 4); ih[8] = 8; ih[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const RGB: [number, number, number][] = [[255, 0, 0], [0, 200, 0], [0, 0, 255]]
const CENTER: [number, number] = [139.767, 35.68]
const HALF = [0.16, 0.08, 0.04, 0.02, 0.01, 0.005] // 階層 0〜5 の半幅（度）
const LEVELS = HALF.length

const box = (h: number) => `<north>${CENTER[1] + h}</north><south>${CENTER[1] - h}</south><east>${CENTER[0] + h}</east><west>${CENTER[0] - h}</west>`
function levelKml(k: number): string {
  const next = k + 1 < LEVELS ? `<NetworkLink><name>L${k + 1}</name><Link><href>L${k + 1}.kml</href></Link></NetworkLink>` : ''
  return `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>L${k}</name>
<GroundOverlay><name>g${k}</name><Icon><href>c${k}.png</href></Icon><LatLonBox>${box(HALF[k])}</LatLonBox></GroundOverlay>${next}</Document></kml>`
}

let server: Server
let origin = ''
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const h = { 'Access-Control-Allow-Origin': '*' }
    const m = /^\/(L|c)(\d+)\.(kml|png)$/.exec(req.url ?? '')
    if (!m || +m[2] >= LEVELS) return void res.writeHead(404, h).end()
    if (m[1] === 'L') res.writeHead(200, { ...h, 'Content-Type': 'application/vnd.google-earth.kml+xml' }).end(levelKml(+m[2]))
    else res.writeHead(200, { ...h, 'Content-Type': 'image/png' }).end(pngBytes(...RGB[+m[2] % RGB.length]))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => void server.close())

async function openNavara(page: Page, name: string, kml: string, errors: string[]) {
  page.on('console', (m) => { if (/Exceeded maximum textures/.test(m.text())) errors.push(m.text()) })
  await page.goto('/')
  await page.waitForTimeout(3000)
  await page.getByText('Navara 3D', { exact: false }).first().click()
  await page.waitForTimeout(6000)
  // 色を読む点が建物に重ならないように、建物は消す
  await page.getByLabel('PLATEAU 建築物', { exact: true }).uncheck()
  await page.getByLabel('建物（全世界）', { exact: true }).uncheck()
  await dropText(page, name, kml)
  const p0 = await poseOf(page, '3d-navara')
  await setPose(page, '3d-navara', { ...p0, lng: CENTER[0], lat: CENTER[1], height: 6000, pitch: -90, heading: 0 })
}

/** 経緯度の画面の色（スクリーンショットから） */
async function colorsAt(page: Page, pts: [number, number][]): Promise<(number[] | null)[]> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async ([shot, pts]) => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const access = (window as any).__kmlEarthPro.camera.getState().access['3d-navara']
    const rect = canvas.getBoundingClientRect()
    const img = new Image(); img.src = 'data:image/png;base64,' + shot; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const ctx = c.getContext('2d')!; ctx.drawImage(img, 0, 0)
    const k = img.width / window.innerWidth
    return (pts as [number, number][]).map(([lng, lat]) => {
      const p = access.project(lng, lat, 40)
      if (!p) return null
      return Array.from(ctx.getImageData(Math.round((rect.left + p[0]) * k), Math.round((rect.top + p[1]) * k), 1, 1).data.slice(0, 3))
    })
  }, [shot, pts] as const)
}

test('階層 6 枚（5 枚の上限を超える）でも、最も細かい階層が上に描かれ、テクスチャ超過のエラーが出ない', async ({ page }) => {
  test.setTimeout(300_000)
  const errors: string[] = []
  // ルートは、絶対 URL の NetworkLink で L0 を取りに行く（L0 以降は相対パスで、その KML の URL を基準に解決される）
  await openNavara(page, 'root.kml', `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>root</name><NetworkLink><name>L0</name><Link><href>${origin}/L0.kml</href></Link></NetworkLink></Document></kml>`, errors)
  await page.waitForTimeout(25_000)
  // 中心（階層 5＝青）、階層 5 と 4 の間（緑）、階層 4 と 3 の間（赤）。各リングの中ほどの経度
  const at = (h: number) => [CENTER[0] + h, CENTER[1]] as [number, number]
  const [c5, c4, c3] = await colorsAt(page, [at(HALF[5] * 0.5), at((HALF[5] + HALF[4]) / 2), at((HALF[4] + HALF[3]) / 2)])
  expect(isBluish(c5), `中心（階層 5）が青: ${c5}`).toBe(true)
  expect(isGreenish(c4), `階層 4 のリングが緑: ${c4}`).toBe(true)
  expect(isRedish(c3), `階層 3 のリングが赤: ${c3}`).toBe(true)
  expect(errors, 'テクスチャ超過のエラーが出ない').toHaveLength(0)
})

test('Region 外で無効な GroundOverlay が多数あっても、テクスチャ超過のエラーが出ない', async ({ page }) => {
  test.setTimeout(300_000)
  const errors: string[] = []
  const items = Array.from({ length: 12 }, (_, i) => {
    const away = i >= 2 // 2 枚は有効、10 枚は Region が遠く（無効）
    const region = away ? '<Region><LatLonAltBox><north>10.1</north><south>10</south><east>10.1</east><west>10</west></LatLonAltBox></Region>' : ''
    return `<GroundOverlay><name>o${i}</name>${region}<Icon><href>${origin}/c${i % 3}.png</href></Icon><LatLonBox>${box(0.01 * (i + 1))}</LatLonBox></GroundOverlay>`
  })
  await openNavara(page, 'many.kml', `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>many</name>${items.join('')}</Document></kml>`, errors)
  await page.waitForTimeout(20_000)
  expect(errors).toHaveLength(0)
})
