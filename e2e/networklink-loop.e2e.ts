import { expect, test } from '@playwright/test'

/**
 * 自己参照の NetworkLink（Issue #10）。Cesium の KmlDataSource に NetworkLink を渡すと、同じ URL を際限なく取得して
 * タブがクラッシュする。NetworkLink を取り除いて linkManager に取得させるので、1 回取得して循環参照として止まるはず。
 */
const URL_CHAIN = 'https://loop.test/chain.kml'
const chain = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>CHAIN</name>
  <NetworkLink><name>loop</name><Link><href>${URL_CHAIN}</href></Link></NetworkLink>
  <Placemark><name>chain placemark</name><Point><coordinates>139.7671,35.6812</coordinates></Point></Placemark></Document></kml>`
const root = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>root</name>
  <NetworkLink><name>to chain</name><Link><href>${URL_CHAIN}</href></Link></NetworkLink></Document></kml>`

test('Cesium で自己参照の NetworkLink を開いても、取得は 1 回で止まりページは生きている', async ({ page }) => {
  let requests = 0
  await page.route(URL_CHAIN, (route) => {
    requests++
    return route.fulfill({ status: 200, contentType: 'application/vnd.google-earth.kml+xml', headers: { 'access-control-allow-origin': '*' }, body: chain })
  })
  let crashed = false
  page.on('crash', () => (crashed = true))

  await page.goto('')
  await page.getByText('CesiumJS', { exact: false }).first().click()
  await page.locator('.cesium-view').waitFor()
  await page.waitForTimeout(6000)
  await page.evaluate((xml) => {
    const dt = new DataTransfer()
    dt.items.add(new File([xml], 'root.kml'))
    document.querySelector('.cesium-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, root)

  // 循環参照のエラーが出るまで待つ（派生エントリのツリーを開く）
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(8000)
  expect(crashed, 'タブがクラッシュしていない').toBe(false)
  // ページが応答する
  expect(await page.evaluate(() => 1 + 1)).toBe(2)
  // 取得は、ルートの NetworkLink の 1 回だけ（その先の自己参照は、取得せず循環参照として止まる）
  expect(requests).toBe(1)
})
