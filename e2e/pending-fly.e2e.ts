import { type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures'
import { dropText, poseOf } from './helpers'

/**
 * KML を読み込んだ直後の視点移動は、MapLibre の地図の読み込みが終わってから始まる。
 * 回線が遅くて移動の前にエンジンを切り替えても、移動が失われないことを、外部タイルを遅らせて確かめる
 */
const FIXTURE = readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8')
const DELAY_MS = 20_000

test.use({ serviceWorkers: 'block' }) // タイルの要求を page.route で遅らせるため

async function loadWithSlowTiles(page: Page) {
  await page.context().route(/tiles\.openfreemap\.org\/planet\/|tiles\.mapterhorn\.com\/\d/, async (r) => {
    await new Promise((ok) => setTimeout(ok, DELAY_MS))
    await r.continue().catch(() => {}) // テストの終了後
  })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '13.kml', FIXTURE)
  await page.waitForTimeout(2000)
}

const heightOf = async (page: Page, engine: string) => (await poseOf(page, engine))?.height ?? Infinity

for (const [id, label] of [['3d-navara', 'Navara 3D'], ['3d-cesium', 'CesiumJS']]) {
  test(`移動の前に ${label} へ切り替えても、読み込んだ場所へ移動する`, async ({ page }) => {
    await loadWithSlowTiles(page)
    expect(await heightOf(page, '2d-maplibre'), '切り替える時点では、まだ移動していない').toBeGreaterThan(1_000_000)
    await page.getByText(label).first().click()
    await expect.poll(() => heightOf(page, id), { timeout: 90_000 }).toBeLessThan(100_000)
  })
}

test('移動の前に利用者が地図を操作したら、移動は取り消す', async ({ page }) => {
  await loadWithSlowTiles(page)
  await page.locator('.maplibregl-canvas').click({ position: { x: 100, y: 100 } })
  await page.getByText('Navara 3D').first().click()
  await page.waitForTimeout(DELAY_MS + 10_000)
  expect(await heightOf(page, '3d-navara')).toBeGreaterThan(1_000_000)
})

test('着いたあとにカメラを動かして切り替えても、読み込んだ場所へ引き戻さない', async ({ page }) => {
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '13.kml', FIXTURE)
  await expect.poll(() => heightOf(page, '2d-maplibre'), { timeout: 90_000 }).toBeLessThan(100_000)
  await page.waitForTimeout(3000)
  // 利用者の操作を経ずにカメラを置く（取り消しではなく、「着いた」で解除されていることを確かめる）
  await page.evaluate(() => (window as any).__kmlEarthPro.camera.getState().access['2d-maplibre'].set({ lng: 2.35, lat: 48.85, height: 5000, heading: 0, pitch: -90, roll: 0 }))
  await page.waitForTimeout(2000)
  await page.getByText('Navara 3D').first().click()
  await page.waitForTimeout(15_000)
  expect((await poseOf(page, '3d-navara'))!.lng).toBeLessThan(10)
})
