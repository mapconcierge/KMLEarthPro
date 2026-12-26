import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * GroundOverlay（地図画像）の描画。fixtures の画像は「左半分が赤・右半分が青・左上に緑の目印」なので、
 * 画像の 4 隅の画面座標（各エンジンの project）から画像内の点の位置を求め、その位置の画面の色を見て、
 * 位置・向き・回転が合っているかを確かめる。MapLibre と CesiumJS で行う（Navara は e2e/navara-overlay.e2e.ts）。
 * MapLibre は 3D の建物が画像の一部を隠すので、複数の点のうち 1/3 以上の一致で合格とする（位置は CesiumJS との 4 隅の
 * 画面座標の一致でも確かめる）。CesiumJS は建物を載せていないため、8 割以上の一致を求める（回転の向きの確認はこちらが担う）。
 */

type Pt = [number, number]
type Corners = [Pt, Pt, Pt, Pt] // 左上・右上・右下・左下（経度, 緯度）
const GROUND = 40 // 地表の楕円体高の目安（m）。東京駅付近

// fixtures と同じ値（回転ありは overlayCorners の結果を e2e からは使えないので、独立に計算する）
const BOX_A: Corners = [[139.76, 35.684], [139.766, 35.684], [139.766, 35.68], [139.76, 35.68]]
function rotated(): Corners {
  const [w, e, s, n, rot] = [139.768, 139.774, 35.68, 35.684, 30]
  const cx = (w + e) / 2, cy = (s + n) / 2, k = Math.cos((cy * Math.PI) / 180)
  const hw = ((e - w) / 2) * k, hh = (n - s) / 2, t = (rot * Math.PI) / 180
  const at = (x: number, y: number): Pt => [cx + (x * Math.cos(t) - y * Math.sin(t)) / k, cy + (x * Math.sin(t) + y * Math.cos(t))]
  return [at(-hw, hh), at(hw, hh), at(hw, -hh), at(-hw, -hh)]
}
const QUAD: Corners = [[139.761, 35.684], [139.765, 35.684], [139.766, 35.68], [139.76, 35.68]] // 左上・右上・右下・左下

const poseOf = (page: Page, engine: string) =>
  page.evaluate((e) => (window as any).__kmlEarthPro.camera.getState().access[e]?.get() ?? null, engine)

async function drop(page: Page, name: string, text: string) {
  await page.evaluate(([n, t]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([t], n))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, [name, text])
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
}

async function settle(page: Page, engine: string) {
  let prev = ''
  await expect
    .poll(async () => {
      const cur = JSON.stringify(await poseOf(page, engine))
      const stable = cur === prev
      prev = cur
      await page.waitForTimeout(1000)
      return stable
    }, { timeout: 60_000 })
    .toBe(true)
}

/** 4 隅の画面座標と、スクリーンショットのピクセル色から、画像内の (u, v) の位置の色を引く */
async function sample(page: Page, engine: string, corners: Corners, uv: [number, number][]) {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ({ engine, corners, uv, shot, h }) => {
      const access = (window as any).__kmlEarthPro.camera.getState().access[engine]
      const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
      const rect = canvas.getBoundingClientRect()
      const px: ([number, number] | null)[] = corners.map(([lng, lat]: [number, number]) => access.project(lng, lat, h))
      if (px.some((p) => !p)) return { corners: px, colors: [] as (number[] | null)[] }
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width; c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const scale = img.width / window.innerWidth
      const colors = uv.map(([u, v]: [number, number]) => {
        // 双線形補間（画像の u: 左→右、v: 上→下）
        const [tl, tr, br, bl] = px as [number, number][]
        const x = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0])
        const y = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1])
        const sx = (rect.left + x) * scale, sy = (rect.top + y) * scale
        if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) return null
        return Array.from(ctx.getImageData(Math.round(sx), Math.round(sy), 1, 1).data.slice(0, 3))
      })
      return { corners: px, colors }
    },
    { engine, corners, uv, shot, h: GROUND },
  )
}

const isRed = (c: number[] | null) => !!c && c[0] > 170 && c[1] < 90 && c[2] < 90
const isBlue = (c: number[] | null) => !!c && c[2] > 170 && c[0] < 90 && c[1] < 90
const isGreen = (c: number[] | null) => !!c && c[1] > 130 && c[0] < 90 && c[2] < 90

// 画像内の点。左半分（u<0.5）は赤、右半分は青、左上（u<0.25, v<0.25）は緑
const RED_UV: [number, number][] = [0.1, 0.2, 0.3, 0.4].flatMap((u) => [0.4, 0.6, 0.8].map((v) => [u, v] as [number, number]))
const BLUE_UV: [number, number][] = [0.6, 0.7, 0.8, 0.9].flatMap((u) => [0.2, 0.4, 0.6, 0.8].map((v) => [u, v] as [number, number]))
const GREEN_UV: [number, number][] = [[0.08, 0.08], [0.15, 0.1], [0.1, 0.18], [0.2, 0.15]]

async function check(page: Page, engine: string, corners: Corners, what: string) {
  // 台形（quad）は、画像内の点の位置の補間がエンジンで微妙に違いうる（4 隅の位置は 1.2 px で一致するが、左上の緑は MapLibre 3/4・Cesium 2/4 だった）ため、緑は 1 点以上とする
  const need = engine === '3d-cesium' ? 0.8 : 1 / 3
  const needRed = Math.ceil(RED_UV.length * need)
  const needBlue = Math.ceil(BLUE_UV.length * need)
  const needGreen = engine === '3d-cesium' && what !== 'quad' ? 3 : 1
  const count = async () => {
    const r = await sample(page, engine, corners, [...RED_UV, ...BLUE_UV, ...GREEN_UV])
    const red = r.colors.slice(0, RED_UV.length).filter(isRed).length
    const blue = r.colors.slice(RED_UV.length, RED_UV.length + BLUE_UV.length).filter(isBlue).length
    const green = r.colors.slice(RED_UV.length + BLUE_UV.length).filter(isGreen).length
    return { r, red, blue, green }
  }
  // カメラが止まっても、地図画像はまだ描かれていないことがあるので、描かれるのを待つ（時間切れのときは、下の expect が内訳を示す）
  let last = await count()
  for (const until = Date.now() + 30_000; Date.now() < until && !(last.red >= needRed && last.blue >= needBlue && last.green >= needGreen); ) {
    await page.waitForTimeout(1000)
    last = await count()
  }
  const { r, red, blue, green } = last
  expect(r.corners.every(Boolean), `${what}（${engine}）: 4 隅が画面内に投影できる`).toBe(true)
  console.log(`${what} ${engine}: 赤 ${red}/${RED_UV.length} 青 ${blue}/${BLUE_UV.length} 緑 ${green}/${GREEN_UV.length}`)
  expect(red, `${what}（${engine}）の左半分が赤`).toBeGreaterThanOrEqual(needRed)
  expect(blue, `${what}（${engine}）の右半分が青`).toBeGreaterThanOrEqual(needBlue)
  expect(green, `${what}（${engine}）の左上が緑（向きが合っている）`).toBeGreaterThanOrEqual(needGreen)
  return r.corners as Pt[]
}

async function toEngine(page: Page, id: string, label: string) {
  const ref = await poseOf(page, '2d-maplibre')
  await page.getByText(label, { exact: false }).first().click()
  await expect
    .poll(async () => {
      const p = await poseOf(page, id)
      return p && Math.abs(p.lng - ref.lng) < 1e-3 && Math.abs(p.lat - ref.lat) < 1e-3 && Math.abs(p.height - ref.height) / ref.height < 0.01
    }, { timeout: 90_000, intervals: [1000] })
    .toBe(true)
  await page.waitForTimeout(4000)
}

test('LatLonBox（回転なし・回転あり）が MapLibre と CesiumJS で同じ位置・向きに描かれる', async ({ page }) => {
  test.setTimeout(240_000)
  const warnings: string[] = []
  page.on('console', (m) => { if (m.type() === 'warning' && /GroundOverlay/.test(m.text())) warnings.push(m.text()) })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await drop(page, '13-groundoverlay.kml', readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8'))
  await settle(page, '2d-maplibre')
  const ml = { box: await check(page, '2d-maplibre', BOX_A, 'box'), rot: await check(page, '2d-maplibre', rotated(), '回転 30°') }

  await toEngine(page, '3d-cesium', 'CesiumJS')
  const ce = { box: await check(page, '3d-cesium', BOX_A, 'box'), rot: await check(page, '3d-cesium', rotated(), '回転 30°') }

  // 同じカメラなら 4 隅の画面座標は一致する（MapLibre は地形の標高とジオイド高の推定の分だけ誤差が出る）
  const diff = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])))
  console.log('隅の画面座標の差（px）: box', diff(ml.box, ce.box).toFixed(1), '回転', diff(ml.rot, ce.rot).toFixed(1))
  expect(diff(ml.box, ce.box)).toBeLessThan(15)
  expect(diff(ml.rot, ce.rot)).toBeLessThan(15)

  // Navara も描く（タイルを Service Worker 経由で渡す。描画の確認は navara-overlay.e2e.ts）。以前の「未対応」の警告は出ない
  await page.getByText('Navara 3D', { exact: false }).first().click()
  await page.waitForTimeout(15_000)
  expect(warnings, 'Navara でも描けるので、GroundOverlay の警告は出ない').toEqual([])
})

test('gx:LatLonQuad（台形）が MapLibre と CesiumJS で同じ位置に描かれる', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  // 3D の建物が画像の一部を隠すので、OFF にする
  for (const name of ['PLATEAU 建築物', '建物（全世界）']) await page.getByRole('checkbox', { name }).uncheck()
  await drop(page, 'quad.kml', readFileSync('fixtures/kml/gx/01-groundoverlay-latlonquad.kml', 'utf8'))
  await settle(page, '2d-maplibre')
  const ml = await check(page, '2d-maplibre', QUAD, 'quad')
  await toEngine(page, '3d-cesium', 'CesiumJS')
  const ce = await check(page, '3d-cesium', QUAD, 'quad')
  const d = Math.max(...ml.map((p, i) => Math.hypot(p[0] - ce[i][0], p[1] - ce[i][1])))
  console.log('quad 隅の画面座標の差（px）:', d.toFixed(1))
  expect(d).toBeLessThan(15)
})

// ---- 外部（http(s)）の画像。サーバーが CORS を許可しているかで挙動が分かれる ----

const fixtureImage = () => {
  const m = readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)!
  return Buffer.from(m[1], 'base64')
}
const externalKml = (href: string) =>
  `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>ext</name><GroundOverlay><name>ext</name><Icon><href>${href}</href></Icon>` +
  `<LatLonBox><north>35.684</north><south>35.68</south><east>139.766</east><west>139.76</west></LatLonBox></GroundOverlay></Document></kml>`

test('外部画像（CORS 許可あり）は MapLibre と CesiumJS の両方で描かれる', async ({ page }) => {
  test.setTimeout(240_000)
  await page.route('https://img.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: fixtureImage() }))
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await drop(page, 'ext.kml', externalKml('https://img.test/overlay.png'))
  await settle(page, '2d-maplibre')
  await check(page, '2d-maplibre', BOX_A, '外部画像')
  await toEngine(page, '3d-cesium', 'CesiumJS')
  await check(page, '3d-cesium', BOX_A, '外部画像')
})

test('外部画像（CORS 許可なし）は、MapLibre は警告して描かず、CesiumJS は白い面を出さずに外す', async ({ page }) => {
  test.setTimeout(240_000)
  // CORS ヘッダーを付けない本物の HTTP サーバー（Playwright の route.fulfill は CORS ヘッダーを自動で補うので使えない）
  const img = fixtureImage()
  const server: Server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end(img)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/overlay.png`
  try {
    const warnings: string[] = []
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await drop(page, 'ext.kml', externalKml(url))
    await settle(page, '2d-maplibre')
    await expect.poll(() => warnings.some((w) => w.includes('[MapLibre] GroundOverlay の画像を読み込めません')), { timeout: 30_000 }).toBe(true)
    const ml = await sample(page, '2d-maplibre', BOX_A, RED_UV)
    expect(ml.colors.filter(isRed).length, 'MapLibre は何も描かない').toBe(0)

    await toEngine(page, '3d-cesium', 'CesiumJS')
    await expect.poll(() => warnings.some((w) => w.includes('[Cesium] GroundOverlay の画像を取得できない')), { timeout: 30_000 }).toBe(true)
    const ce = await sample(page, '3d-cesium', BOX_A, [...RED_UV, ...BLUE_UV])
    const white = ce.colors.filter((c) => !!c && c[0] > 235 && c[1] > 235 && c[2] > 235).length
    expect(white, 'CesiumJS は白い面を描かない').toBe(0)
    expect(ce.colors.filter(isRed).length, 'CesiumJS も画像を描かない').toBe(0)
  } finally {
    server.close()
  }
})

// ---- KMZ 同梱画像の日本語のファイル名 ----

/**
 * Google Earth Pro などが作る KMZ を再現する: 日本語のファイル名を UTF-8 のバイト列で書きながら、ZIP の UTF-8 フラグ（bit 11）を立てない。
 * （fflate は、フラグが無い名前を Latin-1 として読むので、href の `files/地図.png` と一致せず、MapLibre が画像を引けなかった）
 */
function kmzWithUnflaggedJapaneseName(): Buffer {
  const kml =
    `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><GroundOverlay><name>地図</name><Icon><href>files/地図.png</href></Icon>` +
    `<LatLonBox><north>35.684</north><south>35.68</south><east>139.766</east><west>139.76</west></LatLonBox></GroundOverlay></kml>`
  const enc = new TextEncoder()
  const zip = zipSync({ 'doc.kml': [enc.encode(kml), { level: 0 }], 'files/XXXXXX.png': [fixtureImage(), { level: 0 }] })
  const raw = [...enc.encode('files/'), 0xe5, 0x9c, 0xb0, 0xe5, 0x9b, 0xb3, ...enc.encode('.png')] // files/地図.png（UTF-8）
  const needle = enc.encode('files/XXXXXX.png')
  for (let i = 0; i + needle.length <= zip.length; i++) {
    if (needle.every((b, j) => zip[i + j] === b)) {
      zip.set(raw, i)
      i += needle.length - 1
    }
  }
  return Buffer.from(zip)
}

test('KMZ 同梱画像の名前が日本語（UTF-8 フラグ無し）でも、MapLibre と CesiumJS で描かれる', async ({ page }) => {
  test.setTimeout(240_000)
  const warnings: string[] = []
  page.on('console', (m) => { if (m.type() === 'warning' && /GroundOverlay/.test(m.text())) warnings.push(m.text()) })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  const b64 = kmzWithUnflaggedJapaneseName().toString('base64')
  await page.evaluate((b) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], 'jp.kmz'))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, b64)
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
  await settle(page, '2d-maplibre')
  await check(page, '2d-maplibre', BOX_A, '日本語名の KMZ')
  expect(warnings, '画像を解決できない警告が出ていない').toEqual([])
  await toEngine(page, '3d-cesium', 'CesiumJS')
  await check(page, '3d-cesium', BOX_A, '日本語名の KMZ')
})
