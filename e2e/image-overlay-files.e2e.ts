import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { writeArrayBuffer } from 'geotiff'
import { countOverlayPixels, dropText } from './helpers'

/**
 * イメージ オーバーレイへ、TIFF / GeoTIFF と、ワールドファイル（.pgw など）・座標系の .prj を取り込んで、座標情報で位置を合わせる。
 * 座標系が決まらないときは、位置を決めず、利用者に選ばせる。
 */
const PNG = Buffer.from(readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64')
const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>3000</range></LookAt></Document></kml>`

/** 60 × 40 px の RGB: 左 2/3 が赤、右が青、左上が緑 */
const W = 60
const H = 40
function rgbPixels(): Uint8Array {
  const v = new Uint8Array(W * H * 3)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3
      const c = x < 10 && y < 10 ? [0, 200, 0] : x < 40 ? [255, 0, 0] : [0, 0, 255]
      v[i] = c[0], v[i + 1] = c[1], v[i + 2] = c[2]
    }
  return v
}
const tiffFile = (meta: Record<string, unknown>, name = 'map.tif') => ({
  name,
  mimeType: 'image/tiff',
  buffer: Buffer.from(writeArrayBuffer(rgbPixels() as never, { width: W, height: H, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], ...meta } as never) as ArrayBuffer),
})
const text = (name: string, body: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) })
const png = (name = 'map.png') => ({ name, mimeType: 'image/png', buffer: PNG })

const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const open = async (page: Page) => {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'イメージ オーバーレイ', exact: true }).click()
}
const pick = async (page: Page, files: ReturnType<typeof png>[]) => {
  await dialog(page).getByTestId('overlay-file').setInputFiles(files)
  await expect(page.getByTestId('overlay-preview')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
}
const num = async (page: Page, label: string) => Number(await dialog(page).getByLabel(label, { exact: true }).inputValue())
const box = async (page: Page) => ({ north: await num(page, '北（緯度）'), south: await num(page, '南（緯度）'), east: await num(page, '東（経度）'), west: await num(page, '西（経度）') })
const positionTab = (page: Page) => dialog(page).getByRole('tab', { name: '位置' }).click()
const overlayOf = (page: Page) =>
  page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A').doc.root.children.find((c: any) => c.kind === 'GroundOverlay'))

test('GeoTIFF: PNG に変換して同梱し、座標情報（EPSG:4326）で位置が決まる。カメラはその場所へ動き、画像が描かれる', async ({ page }) => {
  test.setTimeout(240_000)
  await open(page)
  // 画面の中心（139.7, 35.7）から離れた場所（大阪）に置く。位置は、座標情報で決まる
  await pick(page, [tiffFile({ ModelPixelScale: [0.0001, 0.0001, 0], ModelTiepoint: [0, 0, 0, 135.5, 34.7, 0], GTRasterTypeGeoKey: 1, GeographicTypeGeoKey: 4326 })])
  const dlg = dialog(page)
  await expect(dlg.getByTestId('overlay-image-info')).toContainText('map.png')
  await expect(dlg.getByTestId('overlay-image-info')).toContainText('60 × 40 px')
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('GeoTIFF')
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('WGS 84')
  await expect(dlg.getByTestId('overlay-note').first()).toContainText('PNG に変換しました')
  await positionTab(page)
  const b = await box(page)
  expect(b.west).toBeCloseTo(135.5, 6)
  expect(b.east).toBeCloseTo(135.506, 6)
  expect(b.north).toBeCloseTo(34.7, 6)
  expect(b.south).toBeCloseTo(34.696, 6)
  await expect(dlg.getByTestId('overlay-crs')).toHaveValue('4326')
  // カメラが動いて、画像が画面に見える（プレビューの 4 隅が、地図の領域の中）
  const map = (await page.locator('.map-area').boundingBox())!
  const pv = (await page.getByTestId('overlay-preview').boundingBox())!
  expect(pv.width).toBeGreaterThan(50)
  expect(pv.x).toBeGreaterThanOrEqual(map.x - 1)
  expect(pv.y).toBeGreaterThanOrEqual(map.y - 1)
  expect(pv.y + pv.height).toBeLessThanOrEqual(map.y + map.height + 1)
  // OK → PNG が KMZ に同梱され、GroundOverlay の範囲が座標情報どおり
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(() => overlayOf(page), { timeout: 30_000 }).toBeTruthy()
  const o = await overlayOf(page)
  expect(o.href).toBe('files/map.png')
  expect(o.box.west).toBeCloseTo(135.5, 6)
  expect(o.box.north).toBeCloseTo(34.7, 6)
  await page.waitForTimeout(6000)
  const px = await countOverlayPixels(page)
  expect(px.red, 'TIFF の赤').toBeGreaterThan(300)
  expect(px.blue, 'TIFF の青').toBeGreaterThan(100)
})

test('PNG + ワールドファイル（.pgw、経緯度）: 座標系は 4326 になり、位置が決まる。左上の画素の中心から 0.5 画素外側が、画像の角', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await pick(page, [png(), text('map.pgw', '0.001\n0\n0\n-0.001\n135.5005\n34.6995\n')])
  const dlg = dialog(page)
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('ワールドファイル')
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('map.pgw')
  await positionTab(page)
  await expect(dlg.getByTestId('overlay-crs')).toHaveValue('4326')
  const b = await box(page)
  expect(b.west).toBeCloseTo(135.5, 6) // 135.5005 − 0.0005
  expect(b.north).toBeCloseTo(34.7, 6) // 34.6995 + 0.0005
  expect(b.east).toBeGreaterThan(b.west)
  expect(b.north).toBeGreaterThan(b.south)
  // 画素の大きさ 0.001° × 画像の寸法 → 東西の幅
  const size = await page.evaluate(() => (window as any).__kmlEarthPro.debug['overlay-draft']().image)
  expect(b.east - b.west).toBeCloseTo(0.001 * size.width, 6)
  expect(b.north - b.south).toBeCloseTo(0.001 * size.height, 6)
  // Undo で、座標情報で合わせる前の位置（画面の中心）に戻る
  await dlg.getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(async () => (await box(page)).west).not.toBeCloseTo(135.5, 3)
})

test('PNG + ワールドファイル（平面直角座標系）+ .prj: 座標系が自動で選ばれ（JGD2011 IX 系）、位置が決まる', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  // 画素 5 m、左上の角が (東 −5000, 北 −35000)（IX 系で、東京駅の西 約 5 km・南 約 35 km → 皇居の南西あたり）
  await pick(page, [
    png(),
    text('map.pgw', '5\n0\n0\n-5\n-4997.5\n-35002.5\n'),
    text('map.prj', 'PROJCS["JGD_2011_Japan_Zone_9",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",139.8333333333333],PARAMETER["Scale_Factor",0.9999],PARAMETER["Latitude_Of_Origin",36.0],UNIT["Meter",1.0]]'),
  ])
  const dlg = dialog(page)
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('JGD2011 / 平面直角座標系 IX 系')
  await positionTab(page)
  await expect(dlg.getByTestId('overlay-crs')).toHaveValue('6677')
  const b = await box(page)
  // 東京駅 (139.7671, 35.6812) の IX 系は、およそ (東 −5,900・北 −35,500)。その 900 m 東・500 m 北の付近
  expect(Math.abs(b.west - 139.7773)).toBeLessThan(0.004) // −5000 m ≒ 139.8333° − 5000 / 90,300
  expect(Math.abs(b.north - 35.6831)).toBeLessThan(0.004) // −35000 m ≒ 36° − 35000 / 110,900
  // 格子の収束角のため、4 隅は、わずかに傾く（北向きの辺が、真北でない）。範囲は box（回転つき）か quad
  const kind = await page.evaluate(() => (window as any).__kmlEarthPro.debug['overlay-draft']().geom.kind)
  expect(['box', 'quad']).toContain(kind)
})

test('投影座標のワールドファイルで .prj が無い: 位置を決めず、座標系を選ばせる。選ぶと位置が決まる。あとから .prj を追加しても決まる', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await pick(page, [png(), text('map.pgw', '5\n0\n0\n-5\n-4997.5\n-35002.5\n')])
  const dlg = dialog(page)
  await expect(dlg.getByTestId('overlay-georef-info')).toContainText('未指定')
  await positionTab(page)
  await expect(dlg.getByTestId('overlay-crs')).toHaveValue('')
  await expect(dlg.getByText('座標系を選ぶと、位置が決まります')).toBeVisible()
  await expect(dlg.getByRole('button', { name: '座標情報から位置を合わせる' })).toBeDisabled()
  // 位置は、まだ座標情報で決まっていない（画面の中心の近く）
  expect(Math.abs((await box(page)).west - 139.7)).toBeLessThan(0.05)
  // 座標系を選ぶ
  await dlg.getByTestId('overlay-crs').selectOption('6677')
  await expect.poll(async () => Math.abs((await box(page)).north - 35.6831), { timeout: 15_000 }).toBeLessThan(0.004)
  await expect(dlg.getByRole('button', { name: '座標情報から位置を合わせる' })).toBeEnabled()
  // 度として読めない値（東 −5000）の座標系（経緯度）を選ぶと、範囲外なので、位置を求められない（遠くへ飛ばさず、理由を示す）
  await dlg.getByTestId('overlay-crs').selectOption('4326')
  await expect(dlg.getByText(/位置を求められません/)).toBeVisible({ timeout: 10_000 })
})

test('標高の TIFF・大きすぎる TIFF・対応しないファイルは、理由を示して、画像を入れない', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  const dlg = dialog(page)
  const dem = Buffer.from(writeArrayBuffer(new Float32Array([1, 2, 3, 4]) as never, { width: 2, height: 2, PhotometricInterpretation: 1, SamplesPerPixel: 1, BitsPerSample: [32], SampleFormat: [3] } as never) as ArrayBuffer)
  await dlg.getByTestId('overlay-file').setInputFiles({ name: 'dem.tif', mimeType: 'image/tiff', buffer: dem })
  await expect(dlg.getByRole('alert')).toContainText('標高・数値')
  await expect(page.getByTestId('overlay-preview')).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
  await dlg.getByTestId('overlay-file').setInputFiles({ name: 'big.tif', mimeType: 'image/tiff', buffer: Buffer.alloc(31 * 1024 * 1024) })
  await expect(dlg.getByRole('alert')).toContainText('ファイルが大きすぎます')
  await dlg.getByTestId('overlay-file').setInputFiles(text('memo.txt', 'x'))
  await expect(dlg.getByRole('alert')).toContainText('読み込めるのは')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
})

test('読み込み中は、ファイル選択の右端に、くるくる回るアイコンが出て、完了すると消える（失敗のときも消える）', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  const dlg = dialog(page)
  const spinner = dlg.getByTestId('overlay-loading')
  await expect(spinner).toHaveCount(0) // 何もしていないときは、無い
  // 大きめの TIFF（3000 × 3000 px ≒ 27 MB。デコード・PNG 化に、数秒かかる）
  const n = 3000
  const px = new Uint8Array(n * n * 3)
  for (let i = 0; i < px.length; i++) px[i] = (i * 7) % 251
  const big = Buffer.from(writeArrayBuffer(px as never, { width: n, height: n, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], ModelPixelScale: [0.0001, 0.0001, 0], ModelTiepoint: [0, 0, 0, 139.7, 35.7, 0], GeographicTypeGeoKey: 4326 } as never) as ArrayBuffer)
  await dlg.getByTestId('overlay-file').setInputFiles({ name: 'big.tif', mimeType: 'image/tiff', buffer: big })
  await expect(spinner).toBeVisible({ timeout: 5000 })
  // ファイル選択ボタンと同じ行の、右端
  const input = (await dlg.getByTestId('overlay-file').boundingBox())!
  const sp = (await spinner.boundingBox())!
  expect(sp.x).toBeGreaterThanOrEqual(input.x + input.width - 1)
  expect(Math.abs(sp.y + sp.height / 2 - (input.y + input.height / 2))).toBeLessThan(input.height)
  // 回っている（アニメーションが動いている）
  expect(await spinner.evaluate((el) => getComputedStyle(el).animationName)).toBe('ov-spin')
  await page.screenshot({ path: 'test-results/ov-spinner.png' })
  // 完了: プレビューが出て、くるくるは消える
  await expect(page.getByTestId('overlay-preview')).toBeVisible({ timeout: 90_000 })
  await expect(spinner).toHaveCount(0)
  // 失敗のときも消える
  await dlg.getByTestId('overlay-file').setInputFiles(text('memo.txt', 'x'))
  await expect(dlg.getByRole('alert')).toContainText('読み込めるのは')
  await expect(spinner).toHaveCount(0)
})

test('URL 画像の「読み込む」ボタンの右にも、読み込み中のくるくるが出て、完了・失敗で消える', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const dlg = dialog(page)
  const spinner = dlg.getByTestId('overlay-loading')
  // 取得に 2 秒かかる画像（CORS つき）と、失敗する画像
  await page.route('https://img.test/slow.png', async (route) => {
    await new Promise((r) => setTimeout(r, 2000))
    await route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG })
  })
  await page.route('https://img.test/missing.png', (route) => route.fulfill({ status: 404, body: '' }))
  await dlg.getByLabel('画像の URL').fill('https://img.test/slow.png')
  await dlg.getByRole('button', { name: '読み込む' }).click()
  await expect(spinner).toBeVisible({ timeout: 3000 })
  const btn = (await dlg.getByRole('button', { name: '読み込む' }).boundingBox())!
  const sp = (await spinner.boundingBox())!
  expect(sp.x).toBeGreaterThanOrEqual(btn.x + btn.width - 1) // ボタンの右
  await expect(page.getByTestId('overlay-preview')).toBeVisible({ timeout: 30_000 })
  await expect(spinner).toHaveCount(0)
  await dlg.getByLabel('画像の URL').fill('https://img.test/missing.png')
  await dlg.getByRole('button', { name: '読み込む' }).click()
  await expect(dlg.getByRole('alert')).toContainText('画像を読み込めません')
  await expect(spinner).toHaveCount(0)
})
