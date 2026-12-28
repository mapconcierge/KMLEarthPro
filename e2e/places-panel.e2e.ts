import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, switchEngine } from './helpers'

/**
 * 「場所」パネル: レイヤーのチェック（表示/非表示）と、右クリックメニュー（削除・名前をつけて保存・プロパティ）。
 * 描画の有無は、各エンジンが「いま描いている文書の ID」を返す DEV の窓口（rendered-*）で確かめる
 */

const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>パネル試験</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>3000</range></LookAt>
<Placemark><name>p</name><Point><coordinates>139.7,35.7</coordinates></Point></Placemark></Document></kml>`

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS', hook: 'rendered-maplibre' },
  { id: '3d-navara', label: 'Navara 3D', hook: 'rendered-navara' },
  { id: '3d-cesium', label: 'CesiumJS', hook: 'rendered-cesium' },
] as const

const rendered = (page: Page, hook: string) => page.evaluate((h) => (window as any).__kmlEarthPro.debug[h]() as string[], hook)

for (const eng of ENGINES) {
  test(`${eng.label}: チェックで表示/非表示、右クリックでプロパティ・削除`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'panel.kml', KML)
    await expect.poll(() => rendered(page, eng.hook), { timeout: 60_000 }).toHaveLength(1)

    const row = page.locator('.kml-item').first()
    const check = row.getByRole('checkbox')
    await expect(check).toBeChecked()
    // 非表示 → 描画が外れ、名前は無効（飛べない）。再表示 → 描画が戻る
    await check.uncheck()
    await expect.poll(() => rendered(page, eng.hook), { timeout: 30_000 }).toHaveLength(0)
    await expect(row.locator('.kml-name')).toBeDisabled()
    await check.check()
    await expect.poll(() => rendered(page, eng.hook), { timeout: 60_000 }).toHaveLength(1)

    // 右クリックメニューの 3 項目
    await row.locator('.kml-name').click({ button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['追加▸', 'コピー', '貼り付け', 'レイヤを削除', '場所をKML保存...', '場所をKMZ保存...', 'プロパティ/情報を取得'])

    // プロパティ: 名前と説明を変える。内容の情報が出る
    await menu.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    const dialog = page.getByRole('dialog', { name: 'プロパティ' })
    await expect(dialog).toContainText('Placemark 1')
    await expect(dialog).toContainText('ローカルファイル')
    await expect(dialog).toContainText('距離 3,000 m')
    await dialog.getByLabel('名前').fill('改名したレイヤー')
    await dialog.getByLabel('説明').fill('説明文')
    await dialog.getByRole('button', { name: 'OK' }).click()
    await expect(dialog).toBeHidden()
    await expect(row.locator('.kml-name')).toHaveText('改名したレイヤー')
    expect(await rendered(page, eng.hook)).toHaveLength(1) // 名前の変更では再描画しない

    // 場所をKML保存 / KMZ保存: ブラウザのダウンロードで保存される（保存ダイアログは使わない）
    for (const [item, ext] of [['場所をKML保存...', 'kml'], ['場所をKMZ保存...', 'kmz']] as const) {
      await row.locator('.kml-name').click({ button: 'right' })
      const download = page.waitForEvent('download')
      await page.getByRole('menuitem', { name: item }).click()
      expect((await download).suggestedFilename()).toBe(`改名したレイヤー.${ext}`)
    }

    // 削除: 確認 → 一覧と描画から消える。キャンセルなら残る
    page.once('dialog', (d) => void d.dismiss())
    await row.locator('.kml-name').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'レイヤを削除' }).click()
    await expect(page.locator('.kml-entry')).toHaveCount(1)
    page.once('dialog', (d) => void d.accept())
    await row.locator('.kml-name').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'レイヤを削除' }).click()
    await expect(page.locator('.kml-entry')).toHaveCount(0)
    await expect.poll(() => rendered(page, eng.hook), { timeout: 30_000 }).toHaveLength(0)
  })
}
