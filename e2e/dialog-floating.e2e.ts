import { type Locator, type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** プロパティのダイアログ（情報 3 種・編集 5 種）の移動と最小化 */
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>試験</name>
<Folder><name>F</name><Placemark><name>a</name><Point><coordinates>139.7,35.7</coordinates></Point></Placemark></Folder>
<Placemark><name>c</name><Point><coordinates>139.69,35.69</coordinates></Point></Placemark></Document></kml>`

const open = async (page: Page) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await dropText(page, 'd.kml', KML)
  await page.locator('.kml-tree-caret').first().waitFor({ state: 'attached' })
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const box = async (d: Locator) => (await d.boundingBox())!

/** 見出しの帯のドラッグで左上の端へ動かし、最小化して開き直す。入力は残る */
async function moveAndMinimize(page: Page, d: Locator) {
  await expect(d).toBeVisible()
  const before = await box(d)
  const bar = (await d.locator('.dialog-titlebar h3').boundingBox())!
  await page.mouse.move(bar.x + 5, bar.y + 5)
  await page.mouse.down()
  await page.mouse.move(bar.x + 5 - 100, bar.y + 5 + 10, { steps: 5 })
  await page.mouse.up()
  const moved = await box(d)
  expect(moved.x).toBeCloseTo(before.x - 100, 0)
  expect(moved.y).toBeCloseTo(before.y + 10, 0)

  const field = d.locator('input:not([type]), input[type="text"]').first()
  const editable = (await field.count()) > 0 && (await field.isEditable())
  if (editable) await field.fill('入力中')
  await d.getByRole('button', { name: 'ダイアログを最小化' }).click()
  await expect(d.getByRole('button', { name: 'OK' })).toBeHidden()
  expect((await box(d)).height).toBeLessThan(60)
  expect((await box(d)).width).toBeLessThan(before.width)
  await d.getByRole('button', { name: 'ダイアログを開く' }).click()
  if (editable) await expect(field).toHaveValue('入力中')

  // 画面の外へは出ない。ダブルクリックで元の位置へ
  const grip = d.getByRole('button', { name: 'ダイアログを移動' })
  const g = (await grip.boundingBox())!
  await page.mouse.move(g.x + 5, g.y + 5)
  await page.mouse.down()
  await page.mouse.move(-500, -500, { steps: 5 })
  await page.mouse.up()
  expect((await box(d)).x).toBeCloseTo(0, 0)
  expect((await box(d)).y).toBeCloseTo(0, 0)
  await grip.press('ArrowRight')
  expect((await box(d)).x).toBeCloseTo(16, 0)
  await grip.dblclick()
  await expect.poll(async () => Math.round((await box(d)).x)).toBe(Math.round(before.x))
}

const properties = async (page: Page, target: Locator) => {
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
}

test('情報のダイアログ（KML・フォルダ・ツリーの項目）', async ({ page }, info) => {
  await open(page)
  const d = dialog(page)
  for (const [name, target] of [
    ['kml', page.locator('.kml-name').first()],
    ['folder', page.locator('.folder-header', { hasText: '保留' })],
  ] as const) {
    await properties(page, target)
    await moveAndMinimize(page, d)
    await page.screenshot({ path: info.outputPath(`${name}.png`) })
    await page.keyboard.press('Escape')
    await expect(d).toHaveCount(0)
  }
  await page.locator('.kml-tree-caret').first().click()
  const item = page.locator('.kml-tree-label[title="F"]')
  await properties(page, item)
  await moveAndMinimize(page, d)
  // 最小化中は、後ろのツリーを操作できる。文書を編集したら、位置がずれないように閉じる
  await d.getByRole('button', { name: 'ダイアログを最小化' }).click()
  page.once('dialog', (x) => void x.accept())
  await page.locator('.kml-tree-label[title="c"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '削除' }).click()
  await expect(page.locator('.kml-tree-label[title="c"]')).toHaveCount(0)
  await expect(d).toHaveCount(0)
})

for (const [menu, file] of [['目印', 'placemark'], ['パス', 'path'], ['ポリゴン', 'polygon'], ['イメージ オーバーレイ', 'image'], ['フォト オーバーレイ', 'photo'], ['3Dモデル', 'model']] as const) {
  test(`編集のダイアログ（${menu}）`, async ({ page }, info) => {
    await open(page)
    await page.locator('.kml-name').first().click({ button: 'right' })
    await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
    await page.getByRole('menuitem', { name: menu, exact: true }).click()
    const d = dialog(page)
    await moveAndMinimize(page, d)
    await page.screenshot({ path: info.outputPath(`${file}.png`) })
    await d.getByRole('button', { name: 'ダイアログを最小化' }).click()
    await page.screenshot({ path: info.outputPath(`${file}-min.png`) })
    // 開き直すと、同じ場所で、最小化はしていない
    await d.getByRole('button', { name: 'ダイアログを開く' }).click()
    await d.getByRole('button', { name: 'キャンセル' }).click()
    await expect(d).toHaveCount(0)
  })
}
