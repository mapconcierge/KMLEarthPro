import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { readFileSync } from 'node:fs'
import { dropText } from './helpers'

/** 「保留」フォルダ: 右クリックのメニュー（追加・削除・まとめて保存・プロパティ）、フォルダの作成、レイヤーのドラッグでの配置変更 */

const doc = (name: string, lng: number) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name>
<Style id="s"><IconStyle><scale>1</scale></IconStyle></Style>
<Placemark><name>${name}-p</name><styleUrl>#s</styleUrl><Point><coordinates>${lng},35.7</coordinates></Point></Placemark></Document></kml>`

const rendered = (page: Page) => page.evaluate(() => (window as any).__kmlEarthPro.debug['rendered-maplibre']() as string[])
/** 一覧のレイヤー名（画面の上から順） */
const layerNames = (page: Page) => page.locator('.kml-list .kml-name').allTextContents()
const folderHeader = (page: Page, name: string) => page.locator('.folder', { has: page.locator('.folder-header', { hasText: name }) }).first()

async function drop(page: Page, name: string, lng: number) {
  const n = await page.locator('.kml-entry').count()
  await dropText(page, `${name}.kml`, doc(name, lng))
  await expect(page.locator('.kml-entry')).toHaveCount(n + 1)
}

test('保留の右クリック・フォルダ作成・ドラッグでの配置変更・まとめて保存・削除', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await drop(page, 'A', 139.7)
  await drop(page, 'B', 139.72)
  await drop(page, 'C', 139.74)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(3)
  expect(await layerNames(page)).toEqual(['A', 'B', 'C'])

  // 保留のメニュー: 削除は無い。追加 ▸ フォルダを作成
  await folderHeader(page, '保留').click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await expect(menu.getByRole('menuitem')).toHaveText(['追加▸', 'コピー', '貼り付け', '場所をKML保存...', '場所をKMZ保存...', '保留フォルダ内をクリア', 'プロパティ/情報を取得'])
  await menu.getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('旅行'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await expect(folderHeader(page, '旅行')).toBeVisible()

  // さらにその下にフォルダ（旅行 ▸ 追加 ▸ フォルダを作成）
  await folderHeader(page, '旅行').click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('国内'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await expect(folderHeader(page, '国内')).toBeVisible()

  // ドラッグ: B をフォルダ「旅行」へ、C を「国内」へ
  await page.locator('.kml-entry', { hasText: /^▸?\s*B/ }).locator('.kml-name').dragTo(folderHeader(page, '旅行'))
  await expect(page.locator('.subfolder', { has: folderHeader(page, '旅行') }).locator('.kml-name', { hasText: /^B$/ })).toHaveCount(1)
  await page.locator('.kml-entry').filter({ has: page.locator('.kml-name', { hasText: /^C$/ }) }).locator('.kml-name').dragTo(folderHeader(page, '国内'))
  const countIn = async (folder: string) => (await page.locator('.folder', { has: page.locator('.folder-header', { hasText: folder }) }).first().locator('.folder-count').textContent())
  await expect.poll(() => countIn('国内')).toBe('1')
  await expect.poll(() => countIn('旅行')).toBe('2') // B + 国内の C
  await expect.poll(() => countIn('保留')).toBe('3')
  expect(await rendered(page)).toHaveLength(3) // 描画は変わらない

  // 配置変更（並べ替え）: 旅行の中で、B を C... 順序は、保留の直下の A を、B の後ろへ（別フォルダへ移る）
  await page.locator('.kml-entry').filter({ has: page.locator('.kml-name', { hasText: /^A$/ }) }).locator('.kml-name').dragTo(
    page.locator('.kml-entry').filter({ has: page.locator('.kml-name', { hasText: /^B$/ }) }),
    { targetPosition: { x: 40, y: 20 } },
  )
  await expect.poll(() => countIn('旅行')).toBe('3') // A, B, C
  // 旅行の中の表示順は、子フォルダ（国内の C）→ レイヤー（B の後ろに A）
  await expect.poll(() => layerNames(page)).toEqual(['C', 'B', 'A'])

  // まとめて保存: 旅行（B・A・国内の C）を KML に
  await folderHeader(page, '旅行').click({ button: 'right' })
  const dl = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '場所をKML保存...' }).click()
  const saved = await dl
  expect(saved.suggestedFilename()).toBe('旅行.kml')
  const text = readFileSync((await saved.path())!, 'utf8')
  for (const n of ['A-p', 'B-p', 'C-p']) expect(text).toContain(`<name>${n}</name>`)
  expect(text).toContain('<name>国内</name>')
  expect((text.match(/<Style id="/g) ?? []).length).toBe(3) // 3 つの文書の同名スタイル "s" が衝突せず、二重にも出ない
  expect(new Set(text.match(/<Style id="[^"]+"/g)).size).toBe(3)

  // プロパティ: 名前の変更
  await folderHeader(page, '国内').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  const dialog = page.getByRole('dialog', { name: 'プロパティ' })
  await expect(dialog).toContainText('レイヤー 1')
  await dialog.getByLabel('名前').fill('国内旅行')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(folderHeader(page, '国内旅行')).toBeVisible()

  // 削除: キャンセルなら残る。承認すると、中のレイヤーも描画から消える
  page.once('dialog', (d) => void d.dismiss())
  await folderHeader(page, '旅行').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '削除' }).click()
  await expect(folderHeader(page, '旅行')).toBeVisible()
  page.once('dialog', (d) => {
    expect(d.message()).toContain('中の 3 件')
    void d.accept()
  })
  await folderHeader(page, '旅行').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '削除' }).click()
  await expect(page.locator('.kml-entry')).toHaveCount(0)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 30_000 }).toBe(0)
  await expect(page.getByText('KML/KMZ ファイルを地図へドロップして開く')).toBeVisible()
})

test('KML レイヤーとツリー内のフォルダの「追加 ▸ フォルダを作成」は、KML の中に Folder を作る', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await drop(page, 'A', 139.7)
  await page.locator('.kml-tree-caret').first().click()

  // レイヤーの右クリック: ルートに作る
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('新規F'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await expect(page.locator('.kml-tree-label[title="新規F"]')).toBeVisible()

  // ツリー内のフォルダの右クリック: その中に作る
  // 空のフォルダは飛べない（aria-disabled）が、右クリックはできる
  await page.locator('.kml-tree-label[title="新規F"]').click({ button: 'right', force: true })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('入れ子F'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await expect(page.locator('.kml-tree-label[title="入れ子F"]')).toBeVisible()

  // Placemark には「追加」が無い
  await page.locator('.kml-tree-label[title="A-p"]').click({ button: 'right' })
  await expect(page.locator('.context-menu').getByRole('menuitem', { name: /追加/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('保留の保存は保存時刻つきのファイル名・保留フォルダ内をクリア（保留だけのメニュー）', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await drop(page, 'A', 139.7)
  await drop(page, 'B', 139.72)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 60_000 }).toBe(2)

  // 保留の KML / KMZ 保存: 保留_YYYYMMDDTHHMMSS（保存時のローカル時刻）
  for (const ext of ['kml', 'kmz'] as const) {
    await folderHeader(page, '保留').click({ button: 'right' })
    const dl = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: `場所を${ext.toUpperCase()}保存...` }).click()
    const name = (await dl).suggestedFilename()
    expect(name).toMatch(new RegExp(`^保留_\\d{8}T\\d{6}\\.${ext}$`))
    const m = /_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\./.exec(name)!
    const stamped = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime()
    expect(Math.abs(Date.now() - stamped)).toBeLessThan(60_000) // いまの時刻
  }

  // 作ったフォルダの保存は、従来どおりフォルダ名のみ。クリアのメニューは保留だけ
  await folderHeader(page, '保留').click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  page.once('dialog', (d) => void d.accept('旅行'))
  await page.getByRole('menuitem', { name: 'フォルダを作成' }).click()
  await page.locator('.kml-entry').filter({ has: page.locator('.kml-name', { hasText: /^B$/ }) }).locator('.kml-name').dragTo(folderHeader(page, '旅行'))
  await folderHeader(page, '旅行').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '保留フォルダ内をクリア' })).toHaveCount(0)
  const dl = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '場所をKML保存...' }).click()
  expect((await dl).suggestedFilename()).toBe('旅行.kml')

  // クリア: キャンセルなら残る。承認すると、保留直下と作ったフォルダの中の、すべてのレイヤーが消える（フォルダは残る）
  page.once('dialog', (d) => void d.dismiss())
  await folderHeader(page, '保留').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '保留フォルダ内をクリア' }).click()
  await expect(page.locator('.kml-entry')).toHaveCount(2)
  page.once('dialog', (d) => {
    expect(d.message()).toContain('2 件')
    void d.accept()
  })
  await folderHeader(page, '保留').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '保留フォルダ内をクリア' }).click()
  await expect(page.locator('.kml-entry')).toHaveCount(0)
  await expect.poll(() => rendered(page).then((r) => r.length), { timeout: 30_000 }).toBe(0)
  await expect(folderHeader(page, '旅行')).toBeVisible()
})
