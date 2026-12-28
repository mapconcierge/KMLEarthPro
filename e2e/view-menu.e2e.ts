import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'

const bar = (page: Page) => page.getByRole('menubar')
const toggle = async (page: Page, name: string) => {
  await bar(page).getByRole('menuitem', { name: '表示', exact: true }).click()
  await page.locator('.context-menu').getByRole('menuitemcheckbox', { name }).click()
}
const checked = async (page: Page, name: string) => {
  await bar(page).getByRole('menuitem', { name: '表示', exact: true }).click()
  const v = await page.locator('.context-menu').getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked')
  await page.keyboard.press('Escape')
  return v
}
const mapWidth = async (page: Page) => (await page.locator('.map-area').boundingBox())!.width
const grid = (page: Page, engine: string) => page.evaluate((e) => (window as any).__kmlEarthPro.debug[`grid-${e}`]?.() ?? null, engine)

test('表示 ▸ サイドバー: 隠すと地図が広がり、戻すと元どおり。状態は保たれる', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('.sidebar')).toBeVisible()
  const before = await mapWidth(page)
  expect(await checked(page, 'サイドバー')).toBe('true')
  await toggle(page, 'サイドバー')
  await expect(page.locator('.sidebar')).toBeHidden()
  expect(await mapWidth(page)).toBe(before + 280)
  await expect.poll(async () => (await page.locator('.maplibregl-canvas').boundingBox())!.width).toBe(before + 280)
  await page.reload()
  await expect(page.locator('.sidebar')).toBeHidden()
  await toggle(page, 'サイドバー')
  await expect(page.locator('.sidebar')).toBeVisible()
  expect(await mapWidth(page)).toBe(before)
})

test('表示 ▸ グリッド: 3 エンジンで描かれ、緯度経度の表示の設定に合わせる', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  expect(await checked(page, 'グリッド')).toBe('false')
  await toggle(page, 'グリッド')
  expect(await checked(page, 'グリッド')).toBe('true')
  for (const [engine, label] of [['maplibre', 'MapLibre GL JS'], ['navara', 'Navara 3D'], ['cesium', 'CesiumJS']] as const) {
    await page.getByRole('button', { name: new RegExp(label) }).click()
    await expect.poll(async () => (await grid(page, engine))?.lines.length ?? 0, { timeout: 90_000 }).toBeGreaterThan(3)
    // 地球全体が見える高さでは、経線も緯線も、複数描かれる
    await expect.poll(async () => (await grid(page, engine)).labels.map((l: any) => l.text).filter((s: string) => /°[EW]?$/.test(s) && !/[NS]$/.test(s)).length).toBeGreaterThan(3)
    expect((await grid(page, engine)).labels.map((l: any) => l.text).join()).toMatch(/°[NS]/)
    await page.waitForTimeout(5000)
    await page.screenshot({ path: `test-results/grid-${engine}.png` })
  }
  await bar(page).getByRole('menuitem', { name: 'KML Earth Pro', exact: true }).click()
  await page.locator('.context-menu').getByRole('menuitem', { name: '設定...' }).click()
  await page.getByLabel('Military Grid Reference System（MGRS）').check()
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await expect.poll(async () => (await grid(page, 'cesium'))?.labels.map((l: any) => l.text).join() ?? '').not.toMatch(/°/)
  // 設定ダイアログで OK しても、グリッドはオンのまま
  expect(await checked(page, 'グリッド')).toBe('true')
  await toggle(page, 'グリッド')
  await expect.poll(() => grid(page, 'cesium')).toBeNull()
})
