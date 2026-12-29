import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { countColors, dropBytes, dropText, overlayHoles, poseOf, sampleOverlay, setPose, settle, switchEngine, type Corners, type Pt } from './helpers'

/**
 * Navara の GroundOverlay。Navara には 1 枚画像を貼る手段が無いので、画像を XYZ タイルにして raster-tile に渡す
 * （Service Worker が要求を横取りし、ページが描く。src/adapters/navara-overlay.ts）。
 * fixtures の画像は「左半分が赤・右半分が青・左上に緑の目印」。Navara は描画全体で色がくすむので、色相で判定する。
 * 3D の建物が画像の一部を隠すので、期待の色の点が 1/3 以上あれば合格とする（MapLibre の E2E と同じ）。
 */

const FIXTURE = readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8')
const fixtureImage = () => Buffer.from(FIXTURE.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64')
const ICON = FIXTURE.match(/<Icon>.*?<\/Icon>/s)![0]

const BOX_A: Corners = [[139.76, 35.684], [139.766, 35.684], [139.766, 35.68], [139.76, 35.68]]
function rotated(): Corners {
  const [w, e, s, n, rot] = [139.768, 139.774, 35.68, 35.684, 30]
  const cx = (w + e) / 2, cy = (s + n) / 2, k = Math.cos((cy * Math.PI) / 180)
  const hw = ((e - w) / 2) * k, hh = (n - s) / 2, t = (rot * Math.PI) / 180
  const at = (x: number, y: number): Pt => [cx + (x * Math.cos(t) - y * Math.sin(t)) / k, cy + (x * Math.sin(t) + y * Math.cos(t))]
  return [at(-hw, hh), at(hw, hh), at(hw, -hh), at(-hw, -hh)]
}
const QUAD: Corners = [[139.761, 35.684], [139.765, 35.684], [139.766, 35.68], [139.76, 35.68]]

const kmlWith = (inner: string, name = 'o') =>
  `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name><GroundOverlay><name>${name}</name>${inner}</GroundOverlay></Document></kml>`
const BOX_XML = '<LatLonBox><north>35.684</north><south>35.68</south><east>139.766</east><west>139.76</west></LatLonBox>'

/**
 * 読み込んだ文書の場所へ、MapLibre のカメラが着くまで待つ。移動は地図の読み込みのあとに始まるので、
 * 「カメラが止まっている」だけでは、移動の前（地球全体の表示）で先へ進んでしまう
 */
async function arrive(page: Page) {
  await expect.poll(async () => (await poseOf(page, '2d-maplibre'))?.height ?? Infinity, { timeout: 90_000 }).toBeLessThan(100_000)
  await settle(page, '2d-maplibre')
}

/** 「描かれない」ことを確かめる前に待つ時間。描かれる場合の初回の描画は、地形ありで 3〜13 秒かかる */
const NOT_DRAWN_WAIT_MS = 20_000

async function navaraWith(page: Page, name: string, text: string) {
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, name, text)
  await arrive(page)
  await switchEngine(page, '3d-navara', 'Navara 3D')
}

async function expectDrawn(page: Page, corners: Corners, what: string) {
  let r = await countColors(page, '3d-navara', corners)
  const drawn = () => r.red >= Math.ceil(r.redN / 3) && r.blue >= Math.ceil(r.blueN / 3) && r.green >= 1
  // 描画にかかる時間は、地形の取得しだいで変わるので、描かれるまで待つ。描かれなければ、下の検査が理由を示す
  for (const end = Date.now() + 60_000; !drawn() && Date.now() < end; r = await countColors(page, '3d-navara', corners)) await page.waitForTimeout(1000)
  console.log(`${what} Navara: 赤 ${r.red}/${r.redN} 青 ${r.blue}/${r.blueN} 緑 ${r.green}/${r.greenN}`)
  expect(r.corners.every(Boolean), `${what}: 4 隅が画面に投影できる`).toBe(true)
  expect(r.red, `${what} の左半分が赤っぽい`).toBeGreaterThanOrEqual(Math.ceil(r.redN / 3))
  expect(r.blue, `${what} の右半分が青っぽい`).toBeGreaterThanOrEqual(Math.ceil(r.blueN / 3))
  expect(r.green, `${what} の左上が緑っぽい（向きが合っている）`).toBeGreaterThanOrEqual(1)
  return r.corners as Pt[]
}

test('LatLonBox（回転なし・回転あり）が Navara で、MapLibre と同じ位置・向きに描かれる', async ({ page }) => {
  test.setTimeout(300_000)
  const warnings: string[] = []
  page.on('console', (m) => { if (m.type() === 'warning' && /GroundOverlay/.test(m.text())) warnings.push(m.text()) })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '13.kml', FIXTURE)
  await arrive(page)
  const ml = {
    box: (await sampleOverlay(page, '2d-maplibre', BOX_A, [])).corners as Pt[],
    rot: (await sampleOverlay(page, '2d-maplibre', rotated(), [])).corners as Pt[],
  }
  await switchEngine(page, '3d-navara', 'Navara 3D')
  const nv = { box: await expectDrawn(page, BOX_A, 'box'), rot: await expectDrawn(page, rotated(), '回転 30°') }
  const diff = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])))
  console.log('隅の画面座標の差（px）: box', diff(ml.box, nv.box).toFixed(1), '回転', diff(ml.rot, nv.rot).toFixed(1))
  expect(diff(ml.box, nv.box)).toBeLessThan(15)
  expect(diff(ml.rot, nv.rot)).toBeLessThan(15)
  expect(warnings, '描けているので「描けません」の警告は出ない').toEqual([])
})

test('gx:LatLonQuad（台形）が Navara で描かれる', async ({ page }) => {
  test.setTimeout(300_000)
  await navaraWith(page, 'quad.kml', readFileSync('fixtures/kml/gx/01-groundoverlay-latlonquad.kml', 'utf8'))
  await expectDrawn(page, QUAD, '台形')
})

test('KMZ 同梱の画像（日本語の名前・UTF-8 フラグ無し）が Navara で描かれる', async ({ page }) => {
  test.setTimeout(300_000)
  // Google Earth Pro の KMZ を再現: 日本語のファイル名を UTF-8 のバイト列で書き、ZIP の UTF-8 フラグを立てない（groundoverlay.e2e.ts と同じ）
  const enc = new TextEncoder()
  const kml = kmlWith(`<Icon><href>files/地図.png</href></Icon>${BOX_XML}`, '地図')
  const zip = zipSync({ 'doc.kml': [enc.encode(kml), { level: 0 }], 'files/XXXXXX.png': [fixtureImage(), { level: 0 }] })
  const raw = [...enc.encode('files/'), 0xe5, 0x9c, 0xb0, 0xe5, 0x9b, 0xb3, ...enc.encode('.png')]
  const needle = enc.encode('files/XXXXXX.png')
  for (let i = 0; i + needle.length <= zip.length; i++) if (needle.every((b, j) => zip[i + j] === b)) { zip.set(raw, i); i += needle.length - 1 }
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropBytes(page, 'jp.kmz', Buffer.from(zip))
  await arrive(page)
  await switchEngine(page, '3d-navara', 'Navara 3D')
  await expectDrawn(page, BOX_A, '日本語名の KMZ')
})

test('外部画像: CORS を許可していれば描かれ、許可していなければ警告して描かない', async ({ page }) => {
  test.setTimeout(300_000)
  const img = fixtureImage()
  // 本物の HTTP サーバー（CORS あり / なし）。Service Worker 自身の fetch は Playwright の page.route で横取りできないので、route は使わない。
  // （route.fulfill は CORS ヘッダーを自動で補うので、許可なしの再現にも向かない）
  const serve = async (cors: boolean) => {
    const server: Server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png', ...(cors ? { 'access-control-allow-origin': '*' } : {}) })
      res.end(img)
    })
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/overlay.png` }
  }
  const ok = await serve(true)
  const ng = await serve(false)
  try {
    const warnings: string[] = []
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await dropText(page, 'ok.kml', kmlWith(`<Icon><href>${ok.url}</href></Icon>${BOX_XML}`, 'ok'))
    await arrive(page)
    await switchEngine(page, '3d-navara', 'Navara 3D')
    await expectDrawn(page, BOX_A, 'CORS あり')

    await dropText(page, 'ng.kml', kmlWith(`<Icon><href>${ng.url}</href></Icon><LatLonBox><north>35.694</north><south>35.69</south><east>139.766</east><west>139.76</west></LatLonBox>`, 'ng'))
    await expect.poll(() => warnings.some((w) => w.includes('[Navara] GroundOverlay の画像を読み込めません')), { timeout: 60_000 }).toBe(true)
  } finally {
    ok.server.close()
    ng.server.close()
  }
})

test('富士山（標高差 2.5 km）の上でも、オーバーレイが地形に沿い、穴が空かない', async ({ page }) => {
  test.setTimeout(400_000)
  // 自前メッシュで試したときは、格子の間で尾根が板を突き抜けて穴だらけになった。raster-tile は Navara が地表に貼るので沿う
  const fuji = kmlWith(`${ICON}<LatLonBox><north>35.40</north><south>35.32</south><east>138.78</east><west>138.68</west></LatLonBox>`, 'fuji')
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, 'fuji.kml', fuji)
  await page.getByText('Navara 3D', { exact: false }).first().click()
  await expect.poll(async () => (await poseOf(page, '3d-navara'))?.height, { timeout: 90_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(8000)
  await setPose(page, '3d-navara', { lng: 138.73, lat: 35.2, height: 9000, heading: 0, pitch: -25, roll: 0 })
  // タイルが読み込み中は、まだ貼られていない部分が穴に見える。読み込みが済めば穴が無くなる（収束する）ことを確かめる
  const series: string[] = []
  await expect
    .poll(async () => {
      const r = await overlayHoles(page, [0.38, 0.56]) // 画像だけがある帯（遠景の地形や空を含めない）
      series.push(`${(r.holeFraction * 100).toFixed(1)}%/${r.overlayPixels}px`)
      return r.overlayPixels > 8_000 ? r.holeFraction : 1
    }, { timeout: 120_000, intervals: [4000], message: '尾根が画像を突き抜けた穴が、読み込み後も残っている' })
    .toBeLessThan(0.03)
  console.log('富士山: 穴の割合（画像色の画素数）の推移', series.join(' → '))
})

test('visibility=0 のオーバーレイは Navara で描かれない', async ({ page }) => {
  test.setTimeout(300_000)
  // 順序は XSD どおり: name → visibility → Icon → LatLonBox
  const doc = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><GroundOverlay><name>o</name><visibility>0</visibility>${ICON}${BOX_XML}</GroundOverlay></Document></kml>`
  await navaraWith(page, 'hidden.kml', doc)
  await page.waitForTimeout(NOT_DRAWN_WAIT_MS)
  const r = await countColors(page, '3d-navara', BOX_A)
  expect(r.red + r.blue + r.green, 'visibility=0 は描かれない').toBe(0)
  expect(r.corners.every(Boolean)).toBe(true)
})

test.describe('Region（Lod）', () => {
  const region = (min: number) =>
    `<Region><LatLonAltBox><north>35.684</north><south>35.68</south><east>139.766</east><west>139.76</west></LatLonAltBox><Lod><minLodPixels>${min}</minLodPixels><maxLodPixels>-1</maxLodPixels></Lod></Region>`
  const doc = (min: number) =>
    `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><GroundOverlay><name>o</name>${region(min)}${ICON}${BOX_XML}</GroundOverlay></Document></kml>`

  test('Lod を満たさない（minLodPixels が大きすぎる）と描かれない', async ({ page }) => {
    test.setTimeout(300_000)
    await navaraWith(page, 'never.kml', doc(1_000_000))
    await page.waitForTimeout(NOT_DRAWN_WAIT_MS)
    const r = await countColors(page, '3d-navara', BOX_A)
    expect(r.red + r.blue + r.green).toBe(0)
  })
  test('Lod を満たす（minLodPixels = 0）と描かれる', async ({ page }) => {
    test.setTimeout(300_000)
    await navaraWith(page, 'always.kml', doc(0))
    await expectDrawn(page, BOX_A, 'Region あり')
  })
})

test.describe('Service Worker が使えないとき', () => {
  test.use({ serviceWorkers: 'block' })
  test('Navara は落ちず、オーバーレイだけ描かず、その旨を警告する', async ({ page }) => {
    test.setTimeout(300_000)
    const warnings: string[] = []
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
    await navaraWith(page, 'sw.kml', FIXTURE)
    await expect.poll(() => warnings.some((w) => w.includes('Service Worker が使えない')), { timeout: 60_000 }).toBe(true)
    const r = await countColors(page, '3d-navara', BOX_A)
    expect(r.red + r.blue, 'オーバーレイは描かれない').toBe(0)
    // Navara 自体は動いている（ベースマップの窓口が読める）
    expect(await page.evaluate(() => (window as any).__kmlEarthPro.debug['navara-basemap']?.())).toBe(true)
  })
})
