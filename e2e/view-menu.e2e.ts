import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, setPose } from './helpers'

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

test('CesiumJS: グリッドの線が重なる位置をクリックしても、下の地物が選べる', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  // 北緯 35 度の緯線（グリッドの線）が、ポリゴンの中を横切る
  await dropText(page, 'g.kml', '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>g</name><Placemark><name>area</name><description>inside</description><Style><PolyStyle><color>7fff0000</color></PolyStyle></Style><Polygon><outerBoundaryIs><LinearRing><coordinates>139,34 141,34 141,36 139,36 139,34</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>')
  await toggle(page, 'グリッド')
  await page.getByRole('button', { name: /CesiumJS/ }).click()
  await page.waitForFunction(() => (window as any).__kmlEarthPro.camera.getState().access['3d-cesium']?.get(), null, { timeout: 90_000 })
  await page.waitForTimeout(3000)
  await setPose(page, '3d-cesium', { lng: 139.8, lat: 35, height: 600_000, heading: 0, pitch: -90, roll: 0 })
  await expect.poll(async () => (await grid(page, 'cesium'))?.lines.some((l: number[][]) => l.every((p) => p[1] === 35)) ?? false, { timeout: 90_000 }).toBe(true)
  await page.waitForTimeout(8000)
  const box = (await page.locator('.cesium-viewer canvas').first().boundingBox())!
  await page.screenshot({ path: 'test-results/grid-pick-cesium.png' })
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('.kml-balloon-body')).toContainText('inside')
})

test('CesiumJS: グリッドの線は、すぐに描かれ、カメラを動かして描き直す間も消えない', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await page.getByRole('button', { name: /CesiumJS/ }).click()
  await page.waitForFunction(() => (window as any).__kmlEarthPro.camera.getState().access['3d-cesium']?.get(), null, { timeout: 90_000 })
  await setPose(page, '3d-cesium', { lng: 139.3, lat: 35.4, height: 200_000, heading: 0, pitch: -90, roll: 0 })
  await page.waitForTimeout(8000)
  /** グリッドの色（橙）の画素の数 */
  const orange = async () => {
    const shot = (await page.screenshot({ clip: { x: 300, y: 100, width: 900, height: 560 } })).toString('base64')
    return page.evaluate(async (s) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + s
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] > 80 && d[i + 1] < 160 && d[i + 2] < 70) n++
      return n
    }, shot)
  }
  const before = await orange()
  await toggle(page, 'グリッド')
  await expect.poll(async () => (await orange()) - before, { timeout: 4000, intervals: [200] }).toBeGreaterThan(1500)
  // 少しずつ動かして、何度も描き直させる
  for (let i = 1; i <= 8; i++) {
    await setPose(page, '3d-cesium', { lng: 139.3 + i * 0.07, lat: 35.4, height: 200_000, heading: 0, pitch: -90, roll: 0 })
    await page.waitForTimeout(150)
    expect((await orange()) - before).toBeGreaterThan(1500)
  }
  // 差し替え前の層は残らない
  await expect
    .poll(() => page.evaluate(() => (window as any).__kmlEarthPro.debug['cesium-viewer']().imageryLayers.length))
    .toBeLessThanOrEqual(6)
})
