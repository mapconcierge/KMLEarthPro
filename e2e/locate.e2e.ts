import { expect, test } from './fixtures'
import { poseOf } from './helpers'

/** 右上の「現在地」ボタンと、バージョン表記のリンク */
const HERE = { latitude: 34.6937, longitude: 135.5023, accuracy: 20 } // 大阪

const ENGINES = [
  ['MapLibre GL JS', '2d-maplibre'],
  ['Navara 3D', '3d-navara'],
  ['CesiumJS', '3d-cesium'],
] as const

test('バージョン表記は、リリース一覧を新しいタブで開くリンク', async ({ page }) => {
  await page.goto('')
  const link = page.locator('a.app-version')
  await expect(link).toHaveText(/^v\d+\.\d+\.\d+$/)
  await expect(link).toHaveAttribute('href', 'https://github.com/mapconcierge/KMLEarthPro/releases')
  await expect(link).toHaveAttribute('target', '_blank')
})

for (const [label, engine] of ENGINES) {
  test(`${label}: 「現在地」で、現在地へ移動する`, async ({ page }) => {
    await page.context().grantPermissions(['geolocation'])
    await page.context().setGeolocation(HERE)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    if (engine !== '2d-maplibre') await page.getByRole('button', { name: new RegExp(label) }).click()
    const button = page.getByRole('button', { name: '現在地へ移動' })
    await expect(button).toBeEnabled({ timeout: 60_000 })
    await button.click()
    // カメラは、現在地の少し南の上空から北を見る
    await expect
      .poll(
        async () => {
          const p = await poseOf(page, engine)
          return !!p && Math.abs(p.lng - HERE.longitude) < 0.005 && p.lat < HERE.latitude && p.lat > HERE.latitude - 0.03 && p.height < 3000
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    await page.screenshot({ path: test.info().outputPath('located.png') })
  })
}

test('位置情報が許可されていないときは、理由を知らせて、動かない', async ({ page }) => {
  await page.goto('')
  await page.locator('.map-view').waitFor()
  const button = page.getByRole('button', { name: '現在地へ移動' })
  await expect(button).toBeEnabled({ timeout: 60_000 })
  const before = await poseOf(page, '2d-maplibre')
  await button.click()
  await expect(page.getByRole('alert')).toContainText('許可されていません', { timeout: 20_000 })
  await expect(button).toBeEnabled()
  expect((await poseOf(page, '2d-maplibre'))?.lng).toBeCloseTo(before.lng, 3)
})

/** 高地では、地表の高さを調べてから飛ぶ（楕円体高 0 m を地面とみなすと、カメラが地面より下になる） */
const SUMMIT = { latitude: 35.3606, longitude: 138.7274, accuracy: 20 } // 富士山頂（楕円体高 約 3,800 m）

for (const [label, engine] of ENGINES) {
  test(`${label}: 高地の現在地では、地表の上に移動する`, async ({ page }) => {
    await page.context().grantPermissions(['geolocation'])
    await page.context().setGeolocation(SUMMIT)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    if (engine !== '2d-maplibre') await page.getByRole('button', { name: new RegExp(label) }).click()
    const button = page.getByRole('button', { name: '現在地へ移動' })
    await expect(button).toBeEnabled({ timeout: 60_000 })
    await button.click()
    await expect
      .poll(
        async () => {
          const p = await poseOf(page, engine)
          return !!p && Math.abs(p.lng - SUMMIT.longitude) < 0.005 && p.lat < SUMMIT.latitude && p.lat > SUMMIT.latitude - 0.03 && p.height > 4200 && p.height < 5500
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    await page.waitForTimeout(15_000)
    await page.screenshot({ path: test.info().outputPath('summit.png') })
  })
}

/** 取得を待つ間に別の操作で移動したら、あとから現在地で上書きしない */
for (const how of ['検索で移動', '地図を操作'] as const) {
  test(`現在地を待つ間に${how}したら、現在地へは移動しない`, async ({ page }) => {
    // 位置の取得が 4 秒かかる状態にする
    await page.addInitScript((here) => {
      navigator.geolocation.getCurrentPosition = (success) => void setTimeout(() => success({ coords: here, timestamp: Date.now() } as unknown as GeolocationPosition), 4000)
    }, HERE)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    const button = page.getByRole('button', { name: '現在地へ移動' })
    await expect(button).toBeEnabled({ timeout: 60_000 })
    await button.click()
    await expect(button).toBeDisabled()
    if (how === '検索で移動') {
      const box = page.getByRole('searchbox')
      await box.fill('43.0621, 141.3544') // 札幌
      await box.press('Enter')
      await page.locator('.search-result').first().click()
      await expect.poll(async () => (await poseOf(page, '2d-maplibre'))?.lng ?? 0, { timeout: 30_000 }).toBeCloseTo(141.3544, 2)
    } else {
      const map = (await page.locator('.map-area').boundingBox())!
      await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
      await page.mouse.down()
      await page.mouse.move(map.x + map.width / 2 + 80, map.y + map.height / 2, { steps: 5 })
      await page.mouse.up()
    }
    await expect(button).toBeEnabled({ timeout: 30_000 }) // 取得が終わった
    await page.waitForTimeout(5000)
    expect(Math.abs((await poseOf(page, '2d-maplibre'))!.lng - HERE.longitude)).toBeGreaterThan(1)
  })
}

/** 待つ間に初めて開くエンジンへ切り替えても、そのエンジンの準備を待って移動する */
for (const [label, engine] of ENGINES.slice(1)) {
  test(`現在地を待つ間に ${label} へ切り替えても、現在地へ移動する`, async ({ page }) => {
    // 位置の取得が 0.1 秒で返る（切り替え先のエンジンは、まだ準備中）
    await page.addInitScript((here) => {
      navigator.geolocation.getCurrentPosition = (success) => void setTimeout(() => success({ coords: here, timestamp: Date.now() } as unknown as GeolocationPosition), 100)
    }, HERE)
    await page.goto('')
    await page.locator('.map-view').waitFor()
    const button = page.getByRole('button', { name: '現在地へ移動' })
    await expect(button).toBeEnabled({ timeout: 60_000 })
    // 地形をオフにすると高さがすぐ分かるので、エンジンの準備より先に移動の番が来る
    await page.getByRole('checkbox', { name: '地形' }).uncheck()
    // ボタンを押して、同じ描画の中で切り替える
    const name = label
    await page.evaluate((n) => {
      ;(document.querySelector('.locate-button') as HTMLButtonElement).click()
      ;[...document.querySelectorAll('button')].find((b) => b.textContent?.includes(n))!.click()
    }, name)
    const near = async () => {
      const p = await poseOf(page, engine)
      return !!p && Math.abs(p.lng - HERE.longitude) < 0.005 && p.lat < HERE.latitude && p.lat > HERE.latitude - 0.03 && p.height < 3000
    }
    await expect.poll(near, { timeout: 90_000 }).toBe(true)
    await page.waitForTimeout(8000) // あとからカメラの引き継ぎで戻されないこと
    expect(await near()).toBe(true)
  })
}
