import type { Page, Route } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, poseOf } from './helpers'

/** KML が参照する外部アイコン画像が返ってこなくても描き、あとから届いたらアイコンに描き直すこと */
const ICON = 'https://icons.example.test/pin.png'
const kml = (color?: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>icons</name>
<Placemark><name>LABELTEXT</name><Style><IconStyle>${color ? `<color>${color}</color>` : ''}<scale>2</scale><Icon><href>${ICON}</href></Icon></IconStyle></Style>
<Point><coordinates>139.763,35.682</coordinates></Point></Placemark></Document></kml>`

/** 単色の 64px の PNG */
const png = async (page: Page, fill: string) =>
  Buffer.from(
    await page.evaluate((fill) => {
      const c = document.createElement('canvas')
      c.width = c.height = 64
      const g = c.getContext('2d')!
      g.fillStyle = fill
      g.fillRect(0, 0, 64, 64)
      return c.toDataURL('image/png').split(',')[1]
    }, fill),
    'base64',
  )

/** 要求を止めておき、release() で応える（以後の要求にはすぐ応える） */
async function holdIcon(page: Page) {
  const held: Route[] = []
  let body: Buffer | undefined
  const answer = (r: Route) => r.fulfill({ body: body!, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  await page.context().route(ICON, (r) => (body ? answer(r) : void held.push(r)))
  return {
    count: () => held.length,
    release: async (png: Buffer) => {
      body = png
      for (const r of held) await answer(r).catch(() => {})
    },
  }
}

/** 画面の中の赤い画素の数（アイコンが描かれたかの確認。Navara は色調の調整で少し淡くなる。着色ありの代わりの円も赤いが、小さい） */
const redPixels = async (page: Page) => {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    // 左の列・上のメニュー・下の帯を除いた地図の範囲
    const d = g.getImageData(400, 100, img.width - 500, img.height - 200).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 120) n++
    return n
  }, shot)
}

/** アイコン（赤い範囲）の中にある白い画素の数（手前に出たラベルの文字） */
const labelPixelsOnIcon = async (page: Page) => {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(400, 100, img.width - 500, img.height - 200).data
    const w = img.width - 500
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
    for (let i = 0; i < d.length; i += 4) {
      if (!(d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 120)) continue
      const x = (i / 4) % w, y = Math.floor(i / 4 / w)
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    let n = 0
    // 縁の背景（薄い灰色）を数えないよう、内側だけを見る
    for (let y = y0 + 5; y < y1 - 4; y++)
      for (let x = x0 + 5; x < x1 - 4; x++) {
        const i = (y * w + x) * 4
        if (d[i] > 190 && d[i + 1] > 190 && d[i + 2] > 190) n++
      }
    return n
  }, shot)
}

const maplibreLayers = (page: Page) =>
  page.evaluate(() => ((window as any).__kmlEarthPro.debug['maplibre-map']?.()?.getStyle().layers as { id: string }[]).map((l) => l.id).filter((id) => id.startsWith('kml-')))

test.use({ serviceWorkers: 'block' }) // 画像の要求を page.route で止めるため

for (const [label, color, fill] of [['そのまま', undefined, '#ff0000'], ['着色あり', 'ff0000ff', '#ffffff']] as const) {
  test(`MapLibre: アイコン（${label}）が返らなくても描き、届いたら描き直す`, async ({ page }) => {
    const icon = await holdIcon(page)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await dropText(page, 'icons.kml', kml(color))
    await expect.poll(async () => (await poseOf(page, '2d-maplibre'))?.height ?? Infinity, { timeout: 30_000 }).toBeLessThan(5000)
    await expect.poll(async () => (await maplibreLayers(page)).some((id) => id.endsWith('-point')), { timeout: 15_000 }).toBe(true)
    expect(icon.count(), 'アイコンの要求を実際に止めている').toBeGreaterThan(0)
    expect(await redPixels(page)).toBeLessThan(200)

    await icon.release(await png(page, fill))
    await expect.poll(() => redPixels(page), { timeout: 30_000 }).toBeGreaterThan(400)
    expect((await maplibreLayers(page)).some((id) => id.includes('-icon'))).toBe(true)
  })

  test(`Navara: アイコン（${label}）が返らなくても描き、届いたら描き直す`, async ({ page }) => {
    const icon = await holdIcon(page)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await page.getByRole('button', { name: /Navara/ }).click()
    await dropText(page, 'icons.kml', kml(color))
    const drawn = () => page.evaluate(() => ((window as any).__kmlEarthPro.debug['rendered-navara']?.() as string[] | undefined)?.length ?? 0)
    await expect.poll(drawn, { timeout: 60_000 }).toBe(1)
    await expect.poll(async () => (await poseOf(page, '3d-navara'))?.height ?? Infinity, { timeout: 30_000 }).toBeLessThan(5000)
    expect(await redPixels(page)).toBeLessThan(200)

    await icon.release(await png(page, fill))
    await expect.poll(() => redPixels(page), { timeout: 60_000 }).toBeGreaterThan(400)
    // ラベルがアイコンの裏に回らないこと
    await expect.poll(() => labelPixelsOnIcon(page), { timeout: 30_000 }).toBeGreaterThan(30)
  })
}

// CesiumJS は画像の読み込みを待たずに描くので、直す前から止まらない（そのままであることを確かめる）
test('CesiumJS: アイコンが返らなくても移動し、届いたらアイコンが出る', async ({ page }) => {
  const icon = await holdIcon(page)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.getByRole('button', { name: /CesiumJS/ }).click()
  await dropText(page, 'icons.kml', kml())
  await expect.poll(async () => (await poseOf(page, '3d-cesium'))?.height ?? Infinity, { timeout: 60_000 }).toBeLessThan(5000)
  expect(icon.count(), 'アイコンの要求を実際に止めている').toBeGreaterThan(0)
  await icon.release(await png(page, '#ff0000'))
  await expect.poll(() => redPixels(page), { timeout: 60_000 }).toBeGreaterThan(400)
})

// Navara のラベル用フォント（Google Fonts）。定義の CSS と、字形のファイルのどちらが返らなくても描くこと
for (const [label, pattern] of [['定義の CSS', /fonts\.googleapis\.com\/css2/], ['字形のファイル', /fonts\.gstatic\.com\//]] as const) {
  test(`Navara: ラベルのフォント（${label}）が返らなくても描き、届いたらラベルを出す`, async ({ page }) => {
    const held: Route[] = []
    let open = false
    await page.context().route(pattern, (r) => (open ? r.continue() : void held.push(r)))
    const icon = await holdIcon(page)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    await icon.release(await png(page, '#ff0000')) // アイコンはすぐ返す
    await page.getByRole('button', { name: /Navara/ }).click()
    await dropText(page, 'icons.kml', kml())
    await expect.poll(async () => (await poseOf(page, '3d-navara'))?.height ?? Infinity, { timeout: 30_000 }).toBeLessThan(5000)
    await expect.poll(() => redPixels(page), { timeout: 30_000 }).toBeGreaterThan(400)
    expect(held.length, 'フォントの要求を実際に止めている').toBeGreaterThan(0)
    expect(await labelPixelsOnIcon(page)).toBeLessThan(30)

    open = true
    for (const r of held) await r.continue().catch(() => {})
    await expect.poll(() => labelPixelsOnIcon(page), { timeout: 60_000 }).toBeGreaterThan(30)
  })
}
