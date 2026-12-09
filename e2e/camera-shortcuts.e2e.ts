import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { poseOf, setPose, switchEngine } from './helpers'

/**
 * ショートカットキー N（北を上）・U（直下視）・R（北を上＆直下視）: 3 エンジン共通。
 * 見ている地点（画面の中心の地表）を軸にカメラを回すので、画面の中心の地表の点は変わらない。入力欄の中では、キーは入力に使う
 */
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

// 見ている地点のずれの許容は 80 m（見ている範囲は約 2 km。MapLibre は、カメラ位置と中心・ズームの換算に、地形の標高の誤差が出る）
// 東京タワーの南から、方位 70°（東北東）・伏角 -40° で見る
const POSE = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 70, pitch: -40 }

/** 画面の中心の地表の点 */
const centerPoint = (page: Page, id: string) =>
  page.evaluate(async (e) => {
    const area = document.querySelector('.map-area')!.getBoundingClientRect()
    return (await (window as any).__kmlEarthPro.camera.getState().access[e].unproject(area.width / 2, area.height / 2)) as { lng: number; lat: number; height: number } | null
  }, id)
const dist = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => Math.hypot((a.lng - b.lng) * 91_000, (a.lat - b.lat) * 111_000)
const mod360 = (h: number) => ((h % 360) + 360) % 360
const northish = (h: number) => Math.min(mod360(h), 360 - mod360(h))

for (const eng of ENGINES) {
  test(`${eng.label}: N・U・R で、北を上・直下視・両方になる。見ている地点は動かない`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(8000)
    const before = (await poseOf(page, eng.id))!
    const target = (await centerPoint(page, eng.id))!
    expect(target, '画面の中心の地表が求まる').not.toBeNull()
    expect(Math.abs(mod360(before.heading) - 70)).toBeLessThan(2)

    // N: 方位 0°。伏角は変わらない。画面の中心の地表は同じ
    await page.keyboard.press('n')
    await expect.poll(async () => northish((await poseOf(page, eng.id))!.heading), { timeout: 20_000 }).toBeLessThan(1.5)
    await page.waitForTimeout(3000)
    const n = (await poseOf(page, eng.id))!
    expect(Math.abs(n.pitch - before.pitch)).toBeLessThan(3)
    expect(dist((await centerPoint(page, eng.id))!, target)).toBeLessThan(80)

    // U: 直下視。方位・画面の中心の地表は変わらない
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(6000)
    const target2 = (await centerPoint(page, eng.id))!
    await page.keyboard.press('u')
    await expect.poll(async () => (await poseOf(page, eng.id))!.pitch, { timeout: 20_000 }).toBeLessThan(-88.5)
    await page.waitForTimeout(3000)
    expect(dist((await centerPoint(page, eng.id))!, target2)).toBeLessThan(80)

    // R: 北を上＆直下視
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(6000)
    const target3 = (await centerPoint(page, eng.id))!
    await page.keyboard.press('r')
    await expect.poll(async () => (await poseOf(page, eng.id))!.pitch, { timeout: 20_000 }).toBeLessThan(-88.5)
    await page.waitForTimeout(3000)
    const r = (await poseOf(page, eng.id))!
    expect(northish(r.heading)).toBeLessThan(1.5)
    expect(dist((await centerPoint(page, eng.id))!, target3)).toBeLessThan(80)
    // カメラは見ている地点の真上（高さは、斜めのときの距離に相当）
    expect(dist(r, target3)).toBeLessThan(60)
  })

  test(`${eng.label}: 入力欄の中の N・U・R は、入力に使う（カメラは動かない）`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(6000)
    const before = (await poseOf(page, eng.id))!
    const search = page.getByPlaceholder(/地名/)
    await search.click()
    await page.keyboard.type('nur')
    await expect(search).toHaveValue('nur')
    await page.waitForTimeout(2000)
    const after = (await poseOf(page, eng.id))!
    expect(Math.abs(after.heading - before.heading)).toBeLessThan(1)
    expect(Math.abs(after.pitch - before.pitch)).toBeLessThan(1)
  })
}
