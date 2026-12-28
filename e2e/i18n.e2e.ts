import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText } from './helpers'

/** 英語の画面に、日本語が残っていないこと。言語の切り替えは、再読み込みなしで反映されること */
const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>
<Folder><name>f</name><Placemark><name>p</name><TimeStamp><when>2020-01-01</when></TimeStamp><Point><coordinates>139.76,35.68</coordinates></Point></Placemark></Folder></Document></kml>`

/** 画面の文字と、読み上げ名・ツールチップ・入力欄の案内のうち、日本語を含むもの（言語の選択肢の「日本語」は除く） */
const japanese = (page: Page) =>
  page.evaluate(() => {
    const ja = /[぀-ヿ㐀-鿿]/
    const out = new Set<string>()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!
      if (!el.closest('script, style, canvas, .maplibregl-marker') && ja.test(n.textContent ?? '')) out.add(n.textContent!.trim())
    }
    for (const el of document.querySelectorAll('[aria-label], [title], [placeholder], [label]'))
      for (const a of ['aria-label', 'title', 'placeholder', 'label']) {
        const v = el.getAttribute(a)
        if (v && ja.test(v)) out.add(v)
      }
    out.delete('日本語')
    return [...out]
  })

const bar = (page: Page) => page.getByRole('menubar')
const choose = async (page: Page, menu: string, item: string) => {
  await bar(page).getByRole('menuitem', { name: menu, exact: true }).click()
  await page.locator('.context-menu').getByRole('menuitem', { name: item, exact: true }).click()
}

test.use({ locale: 'en-US' })

test('システムが英語なら、メニュー・ダイアログ・一覧が英語になる', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const found: string[] = []
  const check = async (where: string) => found.push(...(await japanese(page)).map((s) => `${where}: ${s}`))
  await check('start')
  await dropText(page, 'd.kml', KML)
  await page.locator('.kml-tree-caret').first().click()
  await page.getByRole('button', { name: /Sightseeing Tour/ }).click()
  await page.locator('.country-header', { hasText: 'Japan' }).click()
  await check('panel')

  for (const menu of ['KML Earth Pro', 'File', 'Edit', 'Add']) {
    await bar(page).getByRole('menuitem', { name: menu, exact: true }).click()
    await check(`menu ${menu}`)
    await page.keyboard.press('Escape')
  }
  await page.locator('.kml-name', { hasText: /^d$/ }).click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /Add/ }).hover()
  await check('context menu')
  await page.locator('.context-menu').getByRole('menuitem', { name: 'Properties / Get Info' }).click()
  await check('layer properties')
  await page.keyboard.press('Escape')

  await choose(page, 'KML Earth Pro', 'About KML Earth Pro')
  await check('about')
  await page.keyboard.press('Escape')
  await choose(page, 'KML Earth Pro', 'Settings...')
  for (const tab of ['View', 'Navigation', 'General']) {
    await page.getByRole('tab', { name: tab }).click()
    await check(`settings ${tab}`)
  }
  await page.getByRole('button', { name: 'Cancel' }).click()

  for (const item of ['Placemark', 'Path', 'Polygon', 'Model', 'Photo Overlay', 'Image Overlay', 'Tour']) {
    await choose(page, 'Add', item)
    await page.getByRole('dialog').first().waitFor()
    await page.waitForTimeout(1000)
    await check(`add ${item}`)
    for (const tab of await page.getByRole('dialog').getByRole('tab').all()) {
      await tab.click()
      await check(`add ${item} tab`)
    }
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).first().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  expect([...new Set(found)]).toEqual([])
})

test('設定の「全般」で言語を切り替えると、読み込んだレイヤーはそのままで画面が切り替わり、再読み込みしても保たれる', async ({ page }) => {
  await page.goto('./')
  await dropText(page, 'd.kml', KML)
  await expect(page.locator('.kml-name', { hasText: /^d$/ })).toBeVisible()
  await choose(page, 'KML Earth Pro', 'Settings...')
  await page.getByRole('tab', { name: 'General' }).click()
  await page.getByLabel('日本語').check()
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(bar(page)).toContainText('ファイル')
  await expect(page.getByRole('heading', { name: '場所' })).toBeVisible()
  await expect(page.locator('.kml-name', { hasText: /^d$/ })).toBeVisible()
  await page.reload()
  await expect(bar(page)).toContainText('ファイル')
})
