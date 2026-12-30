import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { test as defaults } from '@playwright/test'
import { expect, test } from './fixtures'
import { countColors, dropBytes, dropText, poseOf, type Corners } from './helpers'

/** 背景地図と地形のタイルが返ってこなくても、MapLibre で KML へ移動し、描画できること */
const FIXTURE = readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8')
/** 3D モデル 1 つの KMZ（画像と同じ辺りに置く） */
const MODEL = zipSync({
  'doc.kml': new TextEncoder().encode('<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>m</name><Model><Location><longitude>139.763</longitude><latitude>35.682</latitude></Location><Link><href>files/compass.glb</href></Link></Model></Placemark></kml>'),
  'files/compass.glb': new Uint8Array(readFileSync('fixtures/models/compass.glb')),
})
const BOX_A: Corners = [[139.76, 35.684], [139.766, 35.684], [139.766, 35.68], [139.76, 35.68]]

// 背景地図（既定の EOxCloudless を含む）・地形のタイルと、高さを読む DEM タイル
const HUNG = /tiles\.openfreemap\.org\/(planet|natural_earth)\/|tiles\.mapterhorn\.com\/\d|terrain\.reearth\.land\/mapterhorn|tiles\.maps\.eox\.at\//

test.use({ serviceWorkers: 'block' }) // タイルの要求を page.route で止めるため
defaults.use({ serviceWorkers: 'block' })

// test は背景を OpenFreeMap にそろえる。defaults は、利用者が最初に見る既定の背景（EOxCloudless）のまま
for (const [label, run] of [['OpenFreeMap', test], ['既定の EOxCloudless', defaults]] as const) run(`タイルが返ってこなくても、読み込んだ KML へ移動して描く（${label}）`, async ({ page }) => {
  let held = 0
  // 応答も失敗も返さない（回線が詰まった状態）
  await page.context().route(HUNG, () => { held++ })
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropText(page, '13.kml', FIXTURE)
  await expect.poll(async () => (await poseOf(page, '2d-maplibre'))?.height ?? Infinity, { timeout: 30_000 }).toBeLessThan(3000)
  await expect
    .poll(async () => {
      const r = await countColors(page, '2d-maplibre', BOX_A)
      return r.red >= Math.ceil(r.redN / 3) && r.blue >= Math.ceil(r.blueN / 3) && r.green >= 1
    }, { timeout: 30_000 })
    .toBe(true)
  expect(held, 'タイルの要求を実際に止めている').toBeGreaterThan(0)
  await page.screenshot({ path: test.info().outputPath('hung.png') })
})

test('タイルが返ってこなくても、3D モデルのレイヤーを足す', async ({ page }) => {
  await page.context().route(HUNG, () => {})
  await page.goto('')
  await page.locator('.map-view').waitFor()
  await dropBytes(page, 'model.kmz', Buffer.from(MODEL))
  await expect
    .poll(() => page.evaluate(() => !!(window as any).__kmlEarthPro.debug['maplibre-map']?.()?.getLayer('kml-models')), { timeout: 60_000 })
    .toBe(true)
})
