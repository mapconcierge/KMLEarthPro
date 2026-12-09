import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { setPose } from './helpers'

/**
 * Cesium の建物（PLATEAU・建物（全世界））: 回線が遅くても、チェックを外すと読み込みが止まり、外したままになる。
 * PLATEAU は、最大 12 件のタイルセットを直列で読み込む。以前は、読み込みの途中でチェックを外しても、確認せずに読み込みを続けたので、
 * 1 件に数秒かかる回線では、外したあとも建物が増え続け、全件が終わるまで（数十秒）消えなかった（E2E が時間帯で不安定だった原因）。
 * 外部の応答を route で遅らせて再現する
 */
const TOKYO_POSE = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 0, pitch: -35 }
const state = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['cesium-buildings']() as { plateau: number; global: boolean })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function openCesium(page: Page) {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.waitForFunction(() => !!(window as any).__kmlEarthPro.debug['cesium-buildings'], undefined, { timeout: 60_000 })
}

test('回線が遅くても、PLATEAU のチェックを外すと、読み込みが止まって 0 件のまま（外したあとに増えない）', async ({ page }) => {
  test.setTimeout(240_000)
  // PLATEAU の tileset.json を、1 件ごとに 2.5 秒遅らせる
  await page.route(/assets\.cms\.plateau\.reearth\.io.*tileset\.json$/, async (r) => {
    await sleep(2500)
    await r.continue()
  })
  await openCesium(page)
  const plateau = page.getByRole('checkbox', { name: /PLATEAU/ })
  await plateau.uncheck()
  await setPose(page, '3d-cesium', TOKYO_POSE)
  await page.waitForTimeout(3000)
  await plateau.check()
  await page.waitForTimeout(300)
  await plateau.uncheck()
  // 外したあと 20 秒間、1 秒ごとに数える。1 件でも載ったら失敗（以前は 20 秒で 0 → 7〜9 件に増えた）
  const counts: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000)
    counts.push((await state(page)).plateau)
  }
  expect(counts.join(','), '外したあと、PLATEAU は載らない').toBe(counts.map(() => 0).join(','))
  // もう一度オンにすれば、読み込める（読み込みが止まったまま・固まったままにならない）
  await plateau.check()
  await expect.poll(async () => (await state(page)).plateau, { timeout: 90_000, intervals: [2000] }).toBeGreaterThan(0)
})

test('回線が遅くても、建物（全世界）のチェックを外すと、読み込み完了後に載らない', async ({ page }) => {
  test.setTimeout(240_000)
  await openCesium(page)
  const global = page.getByRole('checkbox', { name: /建物（全世界）/ })
  await setPose(page, '3d-cesium', TOKYO_POSE)
  await expect.poll(async () => (await state(page)).global, { timeout: 90_000, intervals: [2000] }).toBe(true)
  await global.uncheck()
  await expect.poll(async () => (await state(page)).global, { timeout: 30_000 }).toBe(false)
  // 以降の tileset.json を 5 秒遅らせて、読み込み中にオフへ戻す
  await page.route(/buildings\.reearth\.land\/tileset\.json$/, async (r) => {
    await sleep(5000)
    await r.continue()
  })
  await global.check()
  await page.waitForTimeout(300)
  await global.uncheck()
  const seen: boolean[] = []
  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(1000)
    seen.push((await state(page)).global)
  }
  expect(seen.some(Boolean), `外したあと、読み込みが終わっても載らない: ${seen.join(',')}`).toBe(false)
})
