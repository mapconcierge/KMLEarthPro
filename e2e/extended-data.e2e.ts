import { type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** プロパティの「拡張データ」タブ: 表の編集（OK で反映）と CSV のダウンロード */
const data = (hole: string, par: string) => `<ExtendedData><Data name="hole"><value>${hole}</value></Data><Data name="par"><value>${par}</value></Data></ExtendedData>`
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>golf</name>
<Folder><name>F</name><open>1</open>
<Placemark><name>club</name>${data('1', '4')}<Point><coordinates>139.7,35.7</coordinates></Point></Placemark>
<Placemark><name>lake</name>${data('5', '5')}<LineString><coordinates>139.7,35.7 139.71,35.71</coordinates></LineString></Placemark></Folder>
<Placemark><name>plain</name><Point><coordinates>139.69,35.69</coordinates></Point></Placemark></Document></kml>`

const open = async (page: Page) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await dropText(page, 'golf.kml', KML)
  await page.locator('.kml-tree-caret').first().click()
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const item = (page: Page, name: string) => page.locator(`.kml-tree-label[title="${name}"]`)
const properties = async (page: Page, name: string) => {
  await item(page, name).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await expect(dialog(page)).toBeVisible()
}
const tab = (page: Page) => dialog(page).getByRole('tab', { name: '拡張データ' })
const csv = async (page: Page) => {
  const [file] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('button', { name: 'CSVでダウンロード' }).click()])
  return { name: file.suggestedFilename(), text: readFileSync((await file.path())!, 'utf8') }
}

for (const name of ['club', 'lake']) {
  test(`${name}: 値を編集して OK すると反映され、キャンセルすると変わらない`, async ({ page }, info) => {
    await open(page)
    await properties(page, name)
    await tab(page).click()
    const par = dialog(page).getByLabel('par')
    const before = await par.inputValue()
    await par.fill('9')
    await dialog(page).getByRole('button', { name: 'キャンセル' }).click()
    await properties(page, name)
    await tab(page).click()
    await expect(par).toHaveValue(before)
    await par.fill('3')
    // Enter は OK ではない
    await par.press('Enter')
    await expect(dialog(page)).toBeVisible()
    // タブを行き来しても、入力は残る
    await dialog(page).getByRole('tab', { name: '全般' }).click()
    await tab(page).click()
    await expect(par).toHaveValue('3')
    await page.screenshot({ path: info.outputPath(`${name}.png`) })
    const file = await csv(page)
    expect(file.name).toBe(`${name}.csv`)
    expect(file.text).toBe(`\ufeffname,hole,par\r\n${name},${name === 'club' ? 1 : 5},3\r\n`)
    await dialog(page).getByRole('button', { name: 'OK' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await properties(page, name)
    await tab(page).click()
    await expect(par).toHaveValue('3')
  })
}

test('フォルダと KML は、属性テーブル。ExtendedData の無い地物には、タブを出さない', async ({ page }, info) => {
  await open(page)
  await properties(page, 'plain')
  await expect(dialog(page).getByRole('tab', { name: '全般' })).toBeVisible()
  await expect(tab(page)).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'キャンセル' }).click()

  await properties(page, 'F')
  await tab(page).click()
  await dialog(page).getByLabel('lake の hole').fill('18')
  await page.screenshot({ path: info.outputPath('folder.png') })
  expect((await csv(page)).text).toBe('\ufeffname,hole,par\r\nclub,1,4\r\nlake,18,5\r\n')
  await dialog(page).getByRole('button', { name: 'OK' }).click()

  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await tab(page).click()
  await expect(dialog(page).getByLabel('lake の hole')).toHaveValue('18')
  // ExtendedData の無い地物も 1 行。値を入れると、項目が足される
  await dialog(page).getByLabel('plain の par').fill('2')
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await tab(page).click()
  await expect(dialog(page).getByLabel('plain の par')).toHaveValue('2')
})

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmQPgAAAABJRU5ErkJggg=='
const OTHERS = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>others</name>
<GroundOverlay><name>ground</name>${data('1', '4')}<Icon><href>${png}</href></Icon><LatLonBox><north>35.71</north><south>35.69</south><east>139.71</east><west>139.69</west></LatLonBox></GroundOverlay>
<PhotoOverlay><name>photo</name>${data('2', '4')}<Icon><href>${png}</href></Icon><ViewVolume><leftFov>-20</leftFov><rightFov>20</rightFov><bottomFov>-15</bottomFov><topFov>15</topFov><near>10</near></ViewVolume><Point><coordinates>139.7,35.7,0</coordinates></Point></PhotoOverlay>
<Placemark><name>model</name>${data('3', '4')}<Model><Location><longitude>139.7</longitude><latitude>35.7</latitude><altitude>0</altitude></Location><Link><href>models/none.dae</href></Link></Model></Placemark></Document></kml>`

for (const name of ['ground', 'photo', 'model']) {
  test(`${name}: 拡張データを編集して OK すると反映される`, async ({ page }) => {
    await page.goto('./')
    await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
    await dropText(page, 'others.kml', OTHERS)
    await page.locator('.kml-tree-caret').first().click()
    await properties(page, name)
    await tab(page).click()
    await dialog(page).getByLabel('par').fill('8')
    await dialog(page).getByRole('button', { name: 'OK' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await properties(page, name)
    await tab(page).click()
    await expect(dialog(page).getByLabel('par')).toHaveValue('8')
  })
}

test('中に要素を持つ独自の値は、編集できない', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await dropText(page, 'n.kml', `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:camp="http://example.com/camp"><Document><name>n</name>
<Placemark><name>nest</name><ExtendedData><camp:location><camp:code>A</camp:code></camp:location><camp:plain>B</camp:plain></ExtendedData><Point><coordinates>139,35</coordinates></Point></Placemark></Document></kml>`)
  await page.locator('.kml-tree-caret').first().click()
  await properties(page, 'nest')
  await tab(page).click()
  await expect(dialog(page).getByLabel('location')).not.toBeEditable()
  await expect(dialog(page).getByLabel('plain')).toBeEditable()
})
