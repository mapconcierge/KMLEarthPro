import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { setPose } from './helpers'

/** MapLibre の星空: 地球の外側は黒で、星の canvas が、マウス操作（回転・傾け・移動）に合わせて動く */
const stars = (page: Page) =>
  page.locator('.map-starfield').evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!
    const d = g.getImageData(0, 0, c.width, c.height).data
    // 星の画素（アルファが高い）の数と、その位置の簡易な署名（行・列ごとの合計のハッシュ）
    let n = 0
    let sig = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 120) {
      n++
      const p = (i - 3) / 4
      sig = (sig * 31 + p) % 1_000_003
    }
    return { n, sig, w: c.width, h: c.height }
  })

test('MapLibre: 地球の外側は黒 #000000 で星が描かれ、視点の操作（方位・傾き・移動）に合わせて星空も動く', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(4000)
  const bg = await page.locator('.map-view-canvas').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bg).toBe('rgb(0, 0, 0)')
  // 地球全体が見える視点（星が画面の周りに見える）
  const globe = { lng: 139, lat: 30, height: 25_000_000, heading: 0, pitch: -89.9 }
  await setPose(page, '2d-maplibre', globe)
  await page.waitForTimeout(3000)
  const a = await stars(page)
  expect(a.n, '星が描かれている').toBeGreaterThan(40)

  // 方位を回す → 星の位置が変わる
  await setPose(page, '2d-maplibre', { ...globe, heading: 40 })
  await page.waitForTimeout(2500)
  const b = await stars(page)
  expect(b.sig).not.toBe(a.sig)
  // 地球を回す（経度を動かす）→ さらに変わる
  await setPose(page, '2d-maplibre', { ...globe, heading: 40, lng: 200 - 360 })
  await page.waitForTimeout(2500)
  const c = await stars(page)
  expect(c.sig).not.toBe(b.sig)
  // 同じ視点に戻すと、ほぼ同じ星空（固定の種で、視点だけで決まる。署名は 1 画素のずれで変わるので、星の画素数で比べる）
  await setPose(page, '2d-maplibre', globe)
  await page.waitForTimeout(2500)
  const a2 = await stars(page)
  expect(Math.abs(a2.n - a.n)).toBeLessThan(a.n * 0.2)
})
