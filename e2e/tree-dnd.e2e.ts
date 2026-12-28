import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** ツリーの地物のドラッグ・アンド・ドロップ: 同じレイヤー内（フォルダへ・順序・フォルダごと・子孫への移動は不可）と、別のレイヤーへ（スタイルの衝突を避ける） */

const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<Style id="s"><IconStyle><scale>1</scale></IconStyle></Style>
<Folder><name>F</name><open>1</open><Placemark><name>a</name><Point><coordinates>139.70,35.70</coordinates></Point></Placemark><Placemark><name>b</name><Point><coordinates>139.71,35.70</coordinates></Point></Placemark></Folder>
<Folder><name>G</name><open>1</open><Placemark><name>g</name><Point><coordinates>139.72,35.70</coordinates></Point></Placemark></Folder>
<Placemark><name>c</name><styleUrl>#s</styleUrl><Point><coordinates>139.73,35.70</coordinates></Point></Placemark></Document></kml>`
const B = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>B</name>
<Style id="s"><IconStyle><scale>2</scale></IconStyle></Style>
<Folder><name>H</name><open>1</open></Folder>
<Placemark><name>q</name><styleUrl>#s</styleUrl><Point><coordinates>139.74,35.70</coordinates></Point></Placemark></Document></kml>`

const rendered = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['rendered-maplibre']() as string[])
/** レイヤー（一覧の上から数えて n 番目）の文書の形（フォルダは { 名前: [子…] }、Placemark などは名前） */
const shape = (page: Page, n: number) =>
  page.evaluate((i) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.filter((x: any) => !x.parent)[i]
    const rec = (f: any): any => (f.children ? { [f.name ?? '']: f.children.map(rec) } : f.name)
    return rec(e.doc.root).A ?? rec(e.doc.root).B
  }, n)
const styles = (page: Page, n: number) =>
  page.evaluate((i) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.filter((x: any) => !x.parent)[i]
    return Object.fromEntries(Object.entries(e.doc.styles).map(([k, v]: any) => [k, v.icon?.scale]))
  }, n)
const label = (page: Page, text: string) => page.locator(`.kml-tree-label[title="${text}"]`).first()

test('ツリーの地物をドラッグして、フォルダ・順序・別のレイヤーへ移す', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await dropText(page, 'B.kml', B)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(2)
  for (const c of await page.locator('.kml-entry > .kml-item .kml-tree-caret').all()) await c.click()

  // ① Placemark c を、フォルダ F の中（行の中央）へ
  await label(page, 'c').dragTo(label(page, 'F').locator('xpath=ancestor::div[contains(@class,"kml-tree-folder")]'))
  await expect.poll(() => shape(page, 0)).toEqual([{ F: ['a', 'b', 'c'] }, { G: ['g'] }])

  // ② 同じフォルダ内で、b を a の手前へ（a の行の上端）
  await label(page, 'b').dragTo(label(page, 'a').locator('xpath=ancestor::li[1]'), { targetPosition: { x: 20, y: 2 } })
  await expect.poll(() => shape(page, 0)).toEqual([{ F: ['b', 'a', 'c'] }, { G: ['g'] }])

  // ③ フォルダ G を、フォルダ F の中へ（子孫ごと）
  await label(page, 'G').dragTo(label(page, 'F').locator('xpath=ancestor::div[contains(@class,"kml-tree-folder")]'))
  await expect.poll(() => shape(page, 0)).toEqual([{ F: ['b', 'a', 'c', { G: ['g'] }] }])

  // ④ フォルダ F を、自分の子孫 G の中へは移せない（変わらない）
  await label(page, 'F').dragTo(label(page, 'G').locator('xpath=ancestor::div[contains(@class,"kml-tree-folder")]'))
  await page.waitForTimeout(500)
  expect(await shape(page, 0)).toEqual([{ F: ['b', 'a', 'c', { G: ['g'] }] }])

  // ⑤ 別のレイヤーへ: c（スタイル #s を使う）を、レイヤー B のフォルダ H の中へ。B の同名スタイル s は内容が違うので、改名して持ち込む
  await label(page, 'c').dragTo(label(page, 'H').locator('xpath=ancestor::div[contains(@class,"kml-tree-folder")]'))
  await expect.poll(() => shape(page, 1)).toEqual([{ H: ['c'] }, 'q'])
  expect(await shape(page, 0)).toEqual([{ F: ['b', 'a', { G: ['g'] }] }])
  expect(await styles(page, 1)).toEqual({ s: 2, 'm1-s': 1 }) // B 自身の q は元の s（scale 2）のまま、移した c は m1-s（scale 1）
  const moved = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.filter((x: any) => !x.parent)[1]
    return [e.doc.root.children[0].children[0].styleUrl, e.doc.root.children[1].styleUrl]
  })
  expect(moved).toEqual(['#m1-s', '#s'])

  // ⑥ レイヤー名の行へドロップすると、そのレイヤーのルートの末尾へ（A の a を B のルートへ）
  await label(page, 'a').dragTo(page.locator('.kml-entry').nth(1).locator('.kml-item'))
  await expect.poll(() => shape(page, 1)).toEqual([{ H: ['c'] }, 'q', 'a'])
  expect(await shape(page, 0)).toEqual([{ F: ['b', { G: ['g'] }] }])

  // 描画は 2 つのレイヤーのまま（置き換えで ID は変わっても、描かれている）
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(2)
  await expect(page.locator('.kml-entry')).toHaveCount(2)
})

test('ツリーの地物を、パネルのフォルダ（保留・作ったフォルダ）へドラッグすると、新しいレイヤーとして置かれる', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(1)
  // パネルにフォルダ「旅行」を作る
  await page.locator('.folder', { has: page.locator('.folder-header', { hasText: '保留' }) }).first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('旅行'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  const header = page.locator('.folder', { has: page.locator('.folder-header', { hasText: '旅行' }) }).first()
  await expect(header).toBeVisible()
  await page.locator('.kml-entry > .kml-item .kml-tree-caret').first().click()

  // Placemark c（スタイル #s を使う）を、フォルダ「旅行」のヘッダーへ
  await label(page, 'c').dragTo(header)
  await expect(page.locator('.subfolder', { has: header }).locator('.kml-name', { hasText: /^c$/ })).toHaveCount(1)
  expect(await shape(page, 0)).toEqual([{ F: ['a', 'b'] }, { G: ['g'] }])
  // 新しいレイヤーは、使っていたスタイルを持ち、描かれている（A と新しいレイヤーの 2 つ）
  const created = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => x.name === 'c' && !x.parent)
    return { styles: Object.keys(e.doc.styles), styleUrl: e.doc.root.children[0].styleUrl, hasFile: !!e.file }
  })
  expect(created).toEqual({ styles: ['s'], styleUrl: '#s', hasFile: true })
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(2)

  // フォルダ F（Placemark a・b）を、保留のヘッダーへ → 中身を持つレイヤー「F」になる
  await label(page, 'F').dragTo(page.locator('.folder', { has: page.locator('.folder-header', { hasText: '保留' }) }).first())
  await expect(page.locator('.kml-list .kml-name', { hasText: /^F$/ })).toHaveCount(1)
  expect(await shape(page, 0)).toEqual([{ G: ['g'] }])
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(3)
})
