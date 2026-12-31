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
