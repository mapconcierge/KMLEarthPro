import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { readFileSync } from 'node:fs'

/**
 * 検索ボックス。Nominatim は page.route で差し替え（本物へは送らない）。
 * 結果を選ぶとカメラがその位置へ移ること、座標入力は外部へ送らないことを確かめる。
 */

const OSAKA = { lat: '34.6937', lon: '135.5023' }
const NOMINATIM = /nominatim\.openstreetmap\.org\/search/

const poseOf = (page: Page, engine: string) =>
  page.evaluate((e) => (window as any).__kmlEarthPro.camera.getState().access[e]?.get() ?? null, engine)

/** 飛行が終わる（姿勢が止まる）のを待ち、目的地が画面の中央付近（中心から縦横とも 12% 以内）に映ることを確かめる */
async function expectCenteredOn(page: Page, lng: number, lat: number, engine = '2d-maplibre', before?: unknown) {
  // 飛行の開始（姿勢がクリック前から変わる）を待つ。標高の取得などで開始が遅れることがある
  if (before !== undefined) {
    await expect.poll(async () => JSON.stringify(await poseOf(page, engine)) !== JSON.stringify(before), { timeout: 30_000, intervals: [200] }).toBe(true)
  }
  let prev = ''
  await expect
    .poll(async () => {
      const cur = JSON.stringify(await poseOf(page, engine))
      const stable = cur === prev
      prev = cur
      await page.waitForTimeout(800)
      return stable
    }, { timeout: 30_000 })
    .toBe(true)
  const r = await page.evaluate(
    ([lng, lat, engine]) => {
      const access = (window as any).__kmlEarthPro.camera.getState().access[engine]
      const c = [...document.querySelectorAll('canvas')].map((e) => e.getBoundingClientRect()).find((x) => x.width > 0)!
      return { p: access.project(lng, lat, 0) as [number, number] | null, w: c.width, h: c.height }
    },
    [lng, lat, engine] as const,
  )
  expect(r.p).not.toBeNull()
  expect(Math.abs(r.p![0] - r.w / 2) / r.w).toBeLessThan(0.12)
  expect(Math.abs(r.p![1] - r.h / 2) / r.h).toBeLessThan(0.12)
}

async function stubNominatim(page: Page) {
  const urls: string[] = []
  await page.route(NOMINATIM, (route) => {
    urls.push(route.request().url())
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify([
        { ...OSAKA, display_name: '大阪市, 大阪府, 日本', boundingbox: ['34.5', '34.8', '135.3', '135.7'] },
      ]),
    })
  })
  return urls
}

test('地名を Enter で検索し、結果を選ぶとそこへ飛ぶ', async ({ page }) => {
  const urls = await stubNominatim(page)
  await page.goto('')
  const box = page.getByLabel('場所を検索')
  await box.fill('大阪')
  expect(urls).toHaveLength(0) // 入力中は送らない
  await box.press('Enter')
  const hit = page.getByRole('button', { name: /大阪市, 大阪府, 日本/ })
  await expect(hit).toBeVisible()
  expect(urls).toHaveLength(1)
  expect(new URL(urls[0]).searchParams.get('q')).toBe('大阪')
  await expect(page.getByText('Nominatim へ送られます')).toBeVisible()

  const before = await poseOf(page, '2d-maplibre')
  await hit.click()
  await expectCenteredOn(page, Number(OSAKA.lon), Number(OSAKA.lat), '2d-maplibre', before)
})

test('座標入力は外部へ送らず、そこへ飛ぶ', async ({ page }) => {
  const urls = await stubNominatim(page)
  await page.goto('')
  const box = page.getByLabel('場所を検索')
  await box.fill('34.7025, 135.4959')
  await box.press('Enter')
  const before = await poseOf(page, '2d-maplibre')
  await page.getByRole('button', { name: /34\.70250, 135\.49590/ }).click()
  await expectCenteredOn(page, 135.4959, 34.7025, '2d-maplibre', before)
  expect(urls).toHaveLength(0)
})

test('Nominatim の失敗は握りつぶさず画面に出す', async ({ page }) => {
  await page.route(NOMINATIM, (route) => route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*' }, body: '' }))
  await page.goto('')
  const box = page.getByLabel('場所を検索')
  await box.fill('パリ')
  await box.press('Enter')
  await expect(page.getByText(/地名検索に失敗しました（HTTP 429）/)).toBeVisible()
})

// 飛行の処理はエンジンごとに別実装なので、MapLibre 以外でも対象が画面中央に来ることを確かめる
for (const e of [
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
]) {
  test(`${e.label} でも検索結果が画面中央に映る`, async ({ page }) => {
    await stubNominatim(page)
    await page.goto('')
    await page.getByText(e.label, { exact: false }).first().click()
    const box = page.getByLabel('場所を検索')
    await box.fill('大阪')
    await box.press('Enter')
    const hit = page.getByRole('button', { name: /大阪市, 大阪府, 日本/ })
    // エンジンの初期化が終わるまで、結果は選べない（fliers が未登録）
    await expect(hit).toBeEnabled({ timeout: 60_000 })
    const before = await poseOf(page, e.id)
    await hit.click()
    await expectCenteredOn(page, Number(OSAKA.lon), Number(OSAKA.lat), e.id, before)
  })
}

test('読み込み済み KML の Placemark 名を検索でき、選ぶとそこへ飛ぶ（外部へは KML の内容を送らない）', async ({ page }) => {
  const xml = readFileSync('fixtures/kml/valid/12-altitude.kml', 'utf8')
  const urls = await stubNominatim(page)
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await page.evaluate((xml) => {
    const dt = new DataTransfer()
    dt.items.add(new File([xml], '12-altitude.kml'))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, xml)
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })

  const box = page.getByLabel('場所を検索')
  await box.fill('point clamp')
  await box.press('Enter')
  // ドロップ直後の自動の飛行が終わってから、検索で飛ぶ
  await page.waitForTimeout(6000)
  const before = await poseOf(page, '2d-maplibre')
  await page.locator('.search-result', { hasText: 'KML' }).filter({ hasText: 'point clamp' }).click()
  // 検索文字列は地名検索にも送られる（KML の内容ではなく、入力した文字列だけ）
  expect(urls.every((u) => new URL(u).searchParams.get('q') === 'point clamp')).toBe(true)
  await expectCenteredOn(page, 139.76, 35.69, '2d-maplibre', before)
})
