import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** ツアーのエディタの録音（Chrome の擬似マイクを使う） */
test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
  permissions: ['microphone'],
})

test('マイクで録音した音声は WAV になり、KMZ に同梱される。録音中は OK を押せない', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), undefined, { timeout: 90_000 })
  await dropText(page, 'd.kml', '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name></Document></kml>')
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'ツアー', exact: true }).click()
  const editor = page.locator('.tour-editor')
  await editor.getByLabel('名前').fill('テストの旅')
  await editor.getByRole('button', { name: '＋音声' }).click()
  await editor.getByRole('button', { name: '● マイクで録音' }).click()
  await expect(editor.getByRole('status')).toContainText('録音中 1 秒')
  await expect(editor.getByRole('button', { name: 'OK' })).toBeDisabled()
  await expect(editor.getByRole('button', { name: '＋待ち' })).toBeDisabled()
  await editor.getByRole('button', { name: '■ 録音を終える' }).click()
  await expect(editor.getByLabel('音声の URL・パス')).toHaveValue(/^files\/recording-\d{8}-\d{6}\.wav$/)
  await expect.poll(() => editor.locator('audio').evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(0.8)
  await editor.getByRole('button', { name: 'OK' }).click()
  await page.locator('.kml-tree-caret').first().click()
  await page.getByRole('button', { name: /テストの旅/ }).click()
  await expect(page.locator('.tour-player output')).toHaveText('0:00 / 0:00')
  await expect(page.locator('.tour-player-error')).toHaveCount(0)
})
