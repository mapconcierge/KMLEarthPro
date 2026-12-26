import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { JSDOM } from 'jsdom'
import { dropText } from './helpers'
import { elementFacts } from '../tests/kml-facts'

/** 扱わない要素を含む KML を、実ブラウザで読んで保存しても、要素と値が残る。3 エンジンで読んでもエラーが出ない */
test('読み込んだ内容を、保存で失わない', async ({ page }) => {
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => /KML load failed/.test(m.text()) && errors.push(m.text()))
  const src = readFileSync('fixtures/kml/preserve-all.kml', 'utf8')
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'all.kml', src)
  for (const label of ['Navara 3D', 'CesiumJS', 'MapLibre GL JS']) {
    await page.getByRole('button', { name: new RegExp(label) }).click()
    await page.waitForTimeout(6000)
  }

  // 名前を変えて（文書を作り直して）から保存する
  await page.locator('.kml-name').first().click({ button: 'right' })
  const downloading = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '場所をKML保存...' }).click()
  const saved = readFileSync((await (await downloading).path())!, 'utf8')

  ;(globalThis as any).DOMParser = new JSDOM('').window.DOMParser
  const after = elementFacts(saved)
  expect([...elementFacts(src)].filter(([k, n]) => (after.get(k) ?? 0) < n).map(([k]) => k)).toEqual([])
  expect(errors).toEqual([])
})
