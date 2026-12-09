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

/** カメラの方位・伏角の時系列（ms 間隔）。page 内で rAF ごとに読む */
const record = (page: Page, id: string, ms: number) =>
  page.evaluate(
    ([e, duration]) =>
      new Promise<{ t: number; heading: number; pitch: number }[]>((resolve) => {
        const a = (window as any).__kmlEarthPro.camera.getState().access[e as string]
        const out: { t: number; heading: number; pitch: number }[] = []
        const t0 = performance.now()
        const tick = () => {
          const p = a.get()
          if (p) out.push({ t: performance.now() - t0, heading: p.heading > 180 ? p.heading - 360 : p.heading, pitch: p.pitch })
          if (performance.now() - t0 < (duration as number)) requestAnimationFrame(tick)
          else resolve(out)
        }
        tick()
      }),
    [id, ms] as const,
  )

for (const eng of ENGINES) {
  test(`${eng.label}: N・U は、カメラの向きを滑らかに（アニメーションで）動かす。途中のフレームがあり、行き過ぎない`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(8000)

    // N: 方位 70° → 0°。途中の値が複数あり、単調に減る
    const series = record(page, eng.id, 2500)
    await page.waitForTimeout(100)
    await page.keyboard.press('n')
    const hs = (await series).map((s) => s.heading)
    const middle = hs.filter((h) => h > 5 && h < 65)
    expect(middle.length, `途中のフレーム（方位 5〜65°）: ${hs.map((h) => h.toFixed(0)).join(',')}`).toBeGreaterThanOrEqual(3)
    expect(Math.abs(hs.at(-1)!)).toBeLessThan(1.5)
    expect(Math.max(...hs), '方位は 70° を超えて回らない').toBeLessThan(72)
    expect(Math.min(...hs), '0° を行き過ぎない').toBeGreaterThan(-3)

    // U: 伏角 -40° → -90°。途中のフレームがある
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(6000)
    const series2 = record(page, eng.id, 2500)
    await page.waitForTimeout(100)
    await page.keyboard.press('u')
    const ps = (await series2).map((s) => s.pitch)
    expect(ps.filter((p) => p < -45 && p > -85).length, `途中のフレーム（伏角 -45〜-85°）: ${ps.map((p) => p.toFixed(0)).join(',')}`).toBeGreaterThanOrEqual(3)
    expect(ps.at(-1)!).toBeLessThan(-88.5)
  })
}

test('MapLibre: アニメーションの途中でマウスを押すと、そこで止まる（操作と競合しない）。もう一度 N で続きから北へ', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await setPose(page, '2d-maplibre', POSE)
  await page.waitForTimeout(6000)
  await page.keyboard.press('n')
  await page.waitForTimeout(250) // 動き出して、途中
  await page.mouse.move(700, 500)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(300)
  const stopped = (await poseOf(page, '2d-maplibre'))!
  await page.waitForTimeout(1500)
  const later = (await poseOf(page, '2d-maplibre'))!
  expect(Math.abs(later.heading - stopped.heading), '止まったあとは動かない').toBeLessThan(1)
  expect(northish(later.heading), '途中で止まっている（北まで行っていない）').toBeGreaterThan(3)
  await page.keyboard.press('n')
  await expect.poll(async () => northish((await poseOf(page, '2d-maplibre'))!.heading), { timeout: 20_000 }).toBeLessThan(1.5)
})

// マウスで動かしたあと（Navara は、標高の取得が完了しなくなる）でも、N・U・R が効く。
// setPose だけで動かすテストでは、この状態にならず、見逃していた（本番で Navara のみショートカットが効かなかった）
for (const eng of ENGINES) {
  test(`${eng.label}: 地図をマウスでドラッグして動かしたあとでも、N・U・R が効く`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(8000)
    // 実際のマウス操作（左ドラッグ）
    await page.mouse.move(700, 450)
    await page.mouse.down()
    for (let i = 0; i < 12; i++) await page.mouse.move(700 + i * 12, 450, { steps: 2 })
    await page.mouse.up()
    await page.waitForTimeout(1500)
    const heading = (await poseOf(page, eng.id))!.heading
    expect(northish(heading), 'ドラッグのあとも、方位は北向きではない').toBeGreaterThan(20)

    await page.keyboard.press('n')
    await expect.poll(async () => northish((await poseOf(page, eng.id))!.heading), { timeout: 25_000, message: 'N: 北を上' }).toBeLessThan(1.5)
    await setPose(page, eng.id, POSE)
    await page.waitForTimeout(3000)
    await page.mouse.move(700, 450)
    await page.mouse.down()
    for (let i = 0; i < 6; i++) await page.mouse.move(700 + i * 10, 450, { steps: 2 })
    await page.mouse.up()
    await page.waitForTimeout(1000)
    await page.keyboard.press('u')
    await expect.poll(async () => (await poseOf(page, eng.id))!.pitch, { timeout: 25_000, message: 'U: 直下視' }).toBeLessThan(-88.5)
    await page.keyboard.press('r')
    await expect.poll(async () => northish((await poseOf(page, eng.id))!.heading), { timeout: 25_000, message: 'R: 北を上' }).toBeLessThan(1.5)
  })
}
