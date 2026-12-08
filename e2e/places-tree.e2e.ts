import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { dropText, switchEngine } from './helpers'

/** 「場所」パネルのツリー（フォルダ・Placemark）の右クリック: 削除・名前の変更・保存。NetworkLink の先は読み取り専用 */

const CHILD = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>子</name>
<Placemark><name>child</name><Point><coordinates>139.71,35.71</coordinates></Point></Placemark></Document></kml>`
const kml = (origin: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>ツリー試験</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>3000</range></LookAt>
<Folder><name>F</name><open>1</open>
<Placemark><name>a</name><Point><coordinates>139.7,35.7</coordinates></Point></Placemark>
<Placemark><name>b</name><Point><coordinates>139.72,35.72</coordinates></Point></Placemark></Folder>
<Placemark><name>c</name><Point><coordinates>139.69,35.69</coordinates></Point></Placemark>
<NetworkLink><name>link</name><Link><href>${origin}/child.kml</href></Link></NetworkLink></Document></kml>`

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS', hook: 'rendered-maplibre' },
  { id: '3d-navara', label: 'Navara 3D', hook: 'rendered-navara' },
  { id: '3d-cesium', label: 'CesiumJS', hook: 'rendered-cesium' },
] as const

let server: Server
let origin = ''
test.beforeAll(async () => {
  server = createServer((_req, res) => res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/vnd.google-earth.kml+xml' }).end(CHILD))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => void server.close())

const rendered = (page: Page, hook: string) => page.evaluate((h) => (window as any).__kmlEarthPro.debug[h]() as string[], hook)
const label = (page: Page, text: string) => page.locator(`.kml-tree-label[title="${text}"]`).first()
const menuOn = async (page: Page, text: string) => {
  await label(page, text).click({ button: 'right' })
  return page.getByRole('menu')
}

for (const eng of ENGINES) {
  test(`${eng.label}: ツリーの右クリック（削除・名前の変更・保存・NetworkLink の先は読み取り専用）`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'tree.kml', kml(origin))
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
    await page.locator('.kml-tree-caret').first().click()
    await expect(label(page, 'c')).toBeVisible()
    const idBefore = (await rendered(page, eng.hook))[0]

    // メニューの項目
    const menu = await menuOn(page, 'c')
    await expect(menu.getByRole('menuitem')).toHaveText(['コピー', '貼り付け', '削除', '場所をKML保存...', '場所をKMZ保存...', 'プロパティ/情報を取得'])
    await page.keyboard.press('Escape')

    // 名前の変更: フォルダ F → F2。中身はそのまま、描画は作り直される（ID が変わる）
    await (await menuOn(page, 'F')).getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    const dialog = page.getByRole('dialog', { name: 'プロパティ' })
    await expect(dialog).toContainText('フォルダ')
    await expect(dialog).toContainText('Placemark 2')
    await dialog.getByLabel('名前').fill('F2')
    await dialog.getByRole('button', { name: 'OK' }).click()
    await expect(label(page, 'F2')).toBeVisible()
    await expect(label(page, 'a')).toBeVisible()
    await expect.poll(async () => (await rendered(page, eng.hook)).includes(idBefore), { timeout: 60_000 }).toBe(false)
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)

    // 保存: フォルダだけが KML になる
    await label(page, 'F2').click({ button: 'right' })
    const dl = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '場所をKML保存...' }).click()
    const saved = await dl
    expect(saved.suggestedFilename()).toBe('F2.kml')
    const text = readFileSync((await saved.path())!, 'utf8')
    expect(text).toContain('<name>a</name>')
    expect(text).toContain('<name>b</name>')
    expect(text).not.toContain('<name>c</name>')

    // 削除: Placemark c（確認でキャンセルなら残る）
    page.once('dialog', (d) => void d.dismiss())
    await (await menuOn(page, 'c')).getByRole('menuitem', { name: '削除' }).click()
    await expect(label(page, 'c')).toBeVisible()
    page.once('dialog', (d) => void d.accept())
    await (await menuOn(page, 'c')).getByRole('menuitem', { name: '削除' }).click()
    await expect(label(page, 'c')).toHaveCount(0)
    await expect(label(page, 'F2')).toBeVisible()

    // 削除: フォルダ（中の件数が確認に出る）
    page.once('dialog', (d) => {
      expect(d.message()).toContain('中の 2 件')
      void d.accept()
    })
    await (await menuOn(page, 'F2')).getByRole('menuitem', { name: '削除' }).click()
    await expect(label(page, 'F2')).toHaveCount(0)
    await expect(label(page, 'a')).toHaveCount(0)
    await expect(label(page, 'link')).toBeVisible() // 残りの項目は残る

    // 一覧の位置・名前は変わらない
    await expect(page.locator('.kml-entry')).toHaveCount(1)
    await expect(page.locator('.kml-name').first()).toHaveText('ツリー試験')
  })
}

test('NetworkLink の先の項目は、削除できない（読み取り専用）', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'tree.kml', kml(origin))
  await page.locator('.kml-tree-caret').first().click()
  // NetworkLink の行を開き、先の Placemark を右クリック
  await expect(label(page, 'link')).toBeVisible()
  await page.locator('.kml-tree-folder', { has: label(page, 'link') }).locator('.kml-tree-caret').click()
  await expect(label(page, 'child')).toBeVisible({ timeout: 30_000 })
  const menu = await menuOn(page, 'child')
  await expect(menu.getByRole('menuitem', { name: '削除' })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: '場所をKML保存...' })).toBeEnabled()
})
