import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** 右クリックの「コピー」「貼り付け」: 地物・レイヤー・パネルのフォルダを、KML のソースとしてメモリへコピーし、アクティブな要素の位置に貼り付ける */

const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<Style id="s"><IconStyle><scale>1</scale></IconStyle></Style>
<Folder><name>F</name><open>1</open><Placemark><name>a</name><styleUrl>#s</styleUrl><Point><coordinates>139.70,35.70</coordinates></Point></Placemark><Placemark><name>b</name><Point><coordinates>139.71,35.70</coordinates></Point></Placemark></Folder>
<Placemark><name>c</name><Point><coordinates>139.73,35.70</coordinates></Point></Placemark></Document></kml>`
const B = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>B</name>
<Style id="s"><IconStyle><scale>2</scale></IconStyle></Style>
<Folder><name>H</name><open>1</open></Folder>
<Placemark><name>q</name><styleUrl>#s</styleUrl><Point><coordinates>139.74,35.70</coordinates></Point></Placemark></Document></kml>`

const rendered = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['rendered-maplibre']() as string[])
const shape = (page: Page, name: string) =>
  page.evaluate((n) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === n)
    const rec = (f: any): any => (f.children ? { [f.name ?? '']: f.children.map(rec) } : f.name)
    return e.doc.root.children.map(rec)
  }, name)
const styles = (page: Page, name: string) =>
  page.evaluate((n) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === n)
    return Object.fromEntries(Object.entries(e.doc.styles).map(([k, v]: any) => [k, v.icon?.scale]))
  }, name)
const label = (page: Page, text: string) => page.locator(`.kml-tree-label[title="${text}"]`).first()
const layerRow = (page: Page, name: string) => page.locator('.kml-entry').filter({ has: page.locator('.kml-name', { hasText: new RegExp(`^${name}$`) }) }).first().locator('.kml-item')
const folderHeader = (page: Page, name: string) => page.locator('.folder', { has: page.locator('.folder-header', { hasText: name }) }).first()
const pick = async (page: Page, item: string) => page.getByRole('menuitem', { name: item, exact: true }).click()

test('コピー・貼り付け（地物・レイヤー・パネルのフォルダ）', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await dropText(page, 'B.kml', B)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(2)
  for (const c of await page.locator('.kml-entry > .kml-item .kml-tree-caret').all()) await c.click()

  // ① 何もコピーしていないと、貼り付けは無効（3 種類のメニューすべて）。見た目もグレー（コピーの文字色と違い、押せないカーソル）
  const expectPasteDisabled = async () => {
    const paste = page.getByRole('menuitem', { name: '貼り付け', exact: true })
    await expect(paste).toBeDisabled()
    const style = await paste.evaluate((el) => ({ color: getComputedStyle(el).color, cursor: getComputedStyle(el).cursor }))
    const copy = await page.getByRole('menuitem', { name: 'コピー', exact: true }).evaluate((el) => getComputedStyle(el).color)
    expect(style.color, '無効な貼り付けは、コピーと違う（グレーの）色').not.toBe(copy)
    expect(style.color).toBe('rgb(102, 102, 102)')
    expect(style.cursor).toBe('default')
    // 無効なので、クリックしても何も起きない（メニューは開いたまま）
    await paste.click({ force: true })
    await expect(paste).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await label(page, 'q').click({ button: 'right' }) // ツリーの地物
  await expectPasteDisabled()
  await layerRow(page, 'B').locator('.kml-name').click({ button: 'right' }) // KML レイヤー
  await expectPasteDisabled()
  await folderHeader(page, '保留').click({ button: 'right' }) // パネルのフォルダ
  await expectPasteDisabled()
  expect(await shape(page, 'B')).toEqual([{ H: [] }, 'q']) // 何も貼られていない

  // ② Placemark a（Style #s = scale 1）をコピー → B のフォルダ H の中・Placemark q の直後・B のレイヤー名（ルートの末尾）へ貼り付け
  await label(page, 'a').click({ button: 'right' })
  await pick(page, 'コピー')
  await label(page, 'H').click({ button: 'right', force: true })
  await pick(page, '貼り付け')
  await expect.poll(() => shape(page, 'B')).toEqual([{ H: ['a'] }, 'q'])
  expect(await styles(page, 'B')).toEqual({ s: 2, 'm1-s': 1 }) // B の s（scale 2）はそのまま、貼った a の s は改名
  await label(page, 'q').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect.poll(() => shape(page, 'B')).toEqual([{ H: ['a'] }, 'q', 'a'])
  await layerRow(page, 'B').locator('.kml-name').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect.poll(() => shape(page, 'B')).toEqual([{ H: ['a'] }, 'q', 'a', 'a'])
  expect(await shape(page, 'A')).toEqual([{ F: ['a', 'b'] }, 'c']) // コピー元は変わらない

  // ③ パネルのフォルダへ貼り付け: 新しいレイヤー（名前＝a）として、そのフォルダの末尾に
  await folderHeader(page, '保留').click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('旅行'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await folderHeader(page, '旅行').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect(page.locator('.subfolder', { has: folderHeader(page, '旅行') }).locator('.kml-name', { hasText: /^a$/ })).toHaveCount(1)
  expect(await shape(page, 'a')).toEqual(['a'])

  // ④ レイヤー A をコピー → B のルートへ貼り付けると、名前つきフォルダ（A）として入る
  await layerRow(page, 'A').locator('.kml-name').click({ button: 'right' })
  await pick(page, 'コピー')
  await layerRow(page, 'B').locator('.kml-name').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect.poll(async () => (await shape(page, 'B')).at(-1)).toEqual({ A: [{ F: ['a', 'b'] }, 'c'] })

  // ⑤ コピー元を削除しても貼り付けられる（メモリの KML ソースから）。パネルのフォルダ（保留）のコピーも
  page.once('dialog', (d) => void d.accept())
  await layerRow(page, 'A').locator('.kml-name').click({ button: 'right' })
  await pick(page, 'レイヤを削除')
  await expect(page.locator('.kml-entry')).toHaveCount(2) // B と a（旅行の中）。A は消えた
  await folderHeader(page, '旅行').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect(page.locator('.subfolder', { has: folderHeader(page, '旅行') }).locator('.kml-name', { hasText: /^A$/ })).toHaveCount(1)

  await folderHeader(page, '旅行').click({ button: 'right' })
  await pick(page, 'コピー')
  await folderHeader(page, '保留').click({ button: 'right' })
  await pick(page, '貼り付け')
  await expect(page.locator('.kml-list > .kml-entry .kml-name', { hasText: /^旅行$/ })).toHaveCount(1) // 旅行の中身を持つ新しいレイヤー
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThanOrEqual(4)
})
