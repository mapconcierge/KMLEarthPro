import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, poseOf } from './helpers'

/** Navara のアイコンが hotSpot の位置に描かれ、ラベルがアイコン（無ければ円）の下に出ること */
const ICON = 'https://icons.example.test/pin.png'
/** ラベルは地図に無い色（マゼンタ）にして、画素で見分ける */
const kml = (icon: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>label</name>
<Placemark><name>LABELTEXT</name><Style>${icon}<LabelStyle><color>ffff00ff</color></LabelStyle></Style>
<Point><coordinates>139.763,35.682</coordinates></Point></Placemark></Document></kml>`
const iconStyle = (hotSpot: string) => `<IconStyle><scale>2</scale><Icon><href>${ICON}</href></Icon>${hotSpot}</IconStyle>`

type Box = { left: number; top: number; right: number; bottom: number }

/** 地図の中の赤（アイコン）とマゼンタ（ラベル）の範囲。座標は、地図の中央（点の位置）を原点にした画面 px */
const boxes = async (page: Page) => {
  const rect = (await page.locator('.map-area').boundingBox())!
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([shot, r]) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const cx = r.x + r.width / 2
      const cy = r.y + r.height / 2
      // 点のまわりだけを見る
      const x0 = Math.round(cx - 200)
      const y0 = Math.round(cy - 150)
      const d = g.getImageData(x0, y0, 400, 300).data
      const box = (match: (R: number, G: number, B: number) => boolean) => {
        let b: { left: number; top: number; right: number; bottom: number } | null = null
        for (let i = 0; i < d.length; i += 4) {
          if (!match(d[i], d[i + 1], d[i + 2])) continue
          const x = x0 + ((i / 4) % 400) - cx
          const y = y0 + Math.floor(i / 4 / 400) - cy
          b ??= { left: x, top: y, right: x, bottom: y }
          b.left = Math.min(b.left, x)
          b.right = Math.max(b.right, x + 1)
          b.top = Math.min(b.top, y)
          b.bottom = Math.max(b.bottom, y + 1)
        }
        return b
      }
      // Navara は色調の調整で少し淡くなる
      return { icon: box((R, G, B) => R > 180 && G < 120 && B < 120), label: box((R, G, B) => R > 170 && B > 170 && R - G > 60 && B - G > 60) }
    },
    [shot, rect] as const,
  )
}

test.use({ serviceWorkers: 'block' }) // 画像の要求を page.route で止めるため

async function open(page: Page, text: string) {
  await page.context().route(ICON, async (r) => {
    const body = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 64
      const g = c.getContext('2d')!
      g.fillStyle = '#ff0000'
      g.fillRect(0, 0, 64, 64)
      return c.toDataURL('image/png').split(',')[1]
    })
    await r.fulfill({ body: Buffer.from(body, 'base64'), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.getByRole('button', { name: /Navara/ }).click()
  await dropText(page, 'label.kml', kml(text))
  await expect.poll(async () => (await poseOf(page, '3d-navara'))?.height ?? Infinity, { timeout: 60_000 }).toBeLessThan(5000)
  await expect.poll(async () => (await boxes(page)).label !== null, { timeout: 60_000 }).toBe(true)
  await page.waitForTimeout(3000) // 移動が止まるのを待つ
}

const near = (actual: number, expected: number, what: string) => expect(Math.abs(actual - expected), `${what}: ${actual}（期待 ${expected}）`).toBeLessThanOrEqual(4)

/** ラベルが、下端 bottom のすぐ下に、点の左右中央で出ていること */
const labelBelow = (label: Box, bottom: number) => {
  expect(label.top, 'ラベルは下端より下').toBeGreaterThanOrEqual(bottom - 1)
  expect(label.top, 'ラベルは下端の近く').toBeLessThan(bottom + 20)
  near((label.left + label.right) / 2, 0, 'ラベルの左右中央')
}

// hotSpot と、64px で描くアイコンの期待する範囲（点が原点、右・下が正）
const CASES: [string, string, Box][] = [
  ['省略（中央）', '', { left: -32, top: -32, right: 32, bottom: 32 }],
  ['下端の中央', '<hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/>', { left: -32, top: -64, right: 32, bottom: 0 }],
  ['左下の角', '<hotSpot x="0" y="0" xunits="pixels" yunits="pixels"/>', { left: 0, top: -64, right: 64, bottom: 0 }],
]

for (const [label, hotSpot, expected] of CASES) {
  test(`Navara: hotSpot が${label}のアイコンの位置と、その下のラベル`, async ({ page }) => {
    await open(page, iconStyle(hotSpot))
    const b = await boxes(page)
    for (const side of ['left', 'top', 'right', 'bottom'] as const) near(b.icon![side], expected[side], `アイコンの${side}`)
    labelBelow(b.label!, expected.bottom)
  })
}

test('Navara: アイコンの無い点のラベルは、円の下に出る', async ({ page }) => {
  await open(page, '')
  labelBelow((await boxes(page)).label!, 6)
})
