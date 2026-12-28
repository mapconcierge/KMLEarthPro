import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, poseOf, setPose } from './helpers'

/** 上部メニューと設定ダイアログ、Ctrl / Shift のドラッグ（操作体系） */
const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>
<Folder><name>f</name><Placemark><name>p</name><Point><coordinates>139.76,35.68</coordinates></Point></Placemark></Folder></Document></kml>`
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

async function open(page: Page, engine = ENGINES[0] as (typeof ENGINES)[number]) {
  await page.goto('./')
  await page.getByRole('button', { name: new RegExp(engine.label) }).click()
  await page.waitForFunction((e) => (window as any).__kmlEarthPro?.camera.getState().access[e]?.get(), engine.id, { timeout: 90_000 })
}
const bar = (page: Page) => page.getByRole('menubar', { name: 'メニュー' })
const choose = async (page: Page, menu: string, ...items: string[]) => {
  await bar(page).getByRole('menuitem', { name: menu, exact: true }).click()
  for (const [i, name] of items.entries()) {
    const item = page.locator('.context-menu').getByRole('menuitem', { name, exact: true })
    if (i < items.length - 1) await item.hover()
    else await item.click()
  }
}
const names = (page: Page) => page.locator('.kml-tree-label').evaluateAll((all) => all.map((e) => e.getAttribute('title')))
const layer = (page: Page) => page.locator('.kml-name', { hasText: /^d$/ })

test('メニューの「開く」: 未選択なら保留に、KML の中のフォルダを選んでいれば Folder として取り込む', async ({ page }) => {
  await open(page)
  const file = (name: string, doc: string) => ({ name: `${name}.kml`, mimeType: 'application/vnd.google-earth.kml+xml', buffer: Buffer.from(doc) })
  await page.getByTestId('open-file').setInputFiles(file('d', KML))
  await expect(layer(page)).toBeVisible()
  await expect(page.locator('.kml-entry')).toHaveCount(1)

  await page.locator('.kml-tree-caret').first().click()
  await page.getByRole('button', { name: /^f/ }).click()
  await page.getByTestId('open-file').setInputFiles(file('x', KML.replace('<name>d</name>', '<name>inner</name>')))
  // f の中身は、目印 p と、取り込んだ Folder の 2 件
  await expect(page.getByRole('button', { name: /^f/ })).toContainText('2')
  await page.locator('.kml-tree-caret').nth(1).click()
  await expect(page.getByRole('button', { name: /^inner/ })).toBeVisible()
  await expect(page.locator('.kml-entry')).toHaveCount(1)
})

test('追加・コピー・貼り付け・削除・コンテンツを削除・場所全体のクリア・保存・プロパティ', async ({ page }) => {
  await open(page)
  await dropText(page, 'd.kml', KML)
  await expect(layer(page)).toBeVisible()
  page.on('dialog', (d) => void d.accept(d.type() === 'prompt' ? '追加フォルダ' : undefined))

  // 未選択: 追加は「保留」へ。削除・保存・プロパティは使えない
  await bar(page).getByRole('menuitem', { name: '編集' }).click()
  for (const n of ['削除', 'コンテンツを削除', 'プロパティ']) await expect(page.locator('.context-menu').getByRole('menuitem', { name: n, exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await choose(page, '追加', 'フォルダ')
  await expect(page.locator('.folder-header', { hasText: '追加フォルダ' })).toBeVisible()

  // レイヤーを選んで、KML の中にフォルダを作る
  await layer(page).click()
  await expect(page.locator('.kml-item.selected')).toHaveCount(1)
  await choose(page, '追加', 'フォルダ')
  await page.locator('.kml-tree-caret').first().click()
  expect(await names(page)).toEqual(['f', '追加フォルダ'])

  // 保存
  await layer(page).click()
  const download = page.waitForEvent('download')
  await choose(page, 'ファイル', '保存', '名前を付けて場所をKMZ保存')
  expect((await download).suggestedFilename()).toBe('d.kmz')

  // コピーして、整理用フォルダに貼り付ける
  await page.getByRole('button', { name: /^f/ }).click()
  await choose(page, '編集', 'コピー')
  await page.locator('.folder-header', { hasText: '追加フォルダ' }).click()
  await choose(page, '編集', '貼り付け')
  await expect(page.locator('.kml-entry')).toHaveCount(2)

  // プロパティ
  await page.locator('.folder-header', { hasText: '追加フォルダ' }).click()
  await choose(page, '編集', 'プロパティ')
  await expect(page.getByRole('dialog', { name: 'プロパティ' }).getByLabel('名前')).toHaveValue('追加フォルダ')
  await page.keyboard.press('Escape')

  // 削除（地物）と、コンテンツを削除
  await page.getByRole('button', { name: /^追加フォルダ/ }).last().waitFor()
  await layer(page).first().click()
  await choose(page, '編集', 'コンテンツを削除')
  await expect.poll(() => names(page)).toEqual([])
  await choose(page, '編集', '場所全体のクリア')
  await expect(page.locator('.kml-entry')).toHaveCount(0)
  await expect(page.locator('.folder-header', { hasText: '追加フォルダ' })).toBeVisible()
})

test('キーボードでメニューを操作できる。バージョン情報を開く', async ({ page }) => {
  await open(page)
  await bar(page).getByRole('menuitem', { name: 'KML Earth Pro', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page.locator('.context-menu button:focus')).toHaveText('KML Earth Pro のバージョン情報')
  await page.keyboard.press('Enter')
  const about = page.getByRole('dialog', { name: 'プロパティ' })
  await expect(about).toContainText('KML Earth Pro v')
  await expect(about).toContainText('CesiumJS')
  await page.keyboard.press('Escape')
  await expect(about).toHaveCount(0)
})

test('設定: 座標の書式と測定単位は画面下に反映し、再読み込みしても保たれる', async ({ page }) => {
  await open(page)
  const latlon = page.getByTestId('camera-latlon')
  await expect(latlon).toContainText('Lat,Lon')
  await choose(page, 'KML Earth Pro', '設定...')
  await page.getByLabel('Military Grid Reference System（MGRS）').check()
  await page.getByLabel('フィート、マイル').check()
  await page.getByLabel('起伏の強調度').fill('11')
  await expect(page.getByRole('button', { name: 'OK', exact: true })).toBeDisabled()
  await page.getByLabel('起伏の強調度').fill('3')
  await page.screenshot({ path: test.info().outputPath('settings.png') })
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(latlon).toHaveText(/MGRS: \d+[C-X] [A-Z]{2} \d{5} \d{5}/)
  await expect(page.getByTestId('camera-height')).toContainText('ft')
  await expect(page.locator('.maplibregl-ctrl-scale')).toContainText(/ft|mi/)
  expect(await page.evaluate(() => (window as any).__kmlEarthPro && JSON.parse(localStorage.getItem('kmlearthpro.settings')!).exaggeration)).toBe(3)
  await page.reload()
  await expect(latlon).toContainText('MGRS')
})

/** 東京の上空から、斜め 45 度で見る */
const START = { lng: 139.76, lat: 35.64, height: 4000, heading: 0, pitch: -45, roll: 0 }

async function dragWith(page: Page, key: 'Control' | 'Shift', dx: number, dy: number) {
  const area = (await page.locator('.map-area').boundingBox())!
  const x = area.x + area.width / 2 + 150
  const y = area.y + area.height / 2 + 100
  await page.keyboard.down(key)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up(key)
  await page.waitForTimeout(2500)
}

for (const engine of ENGINES) {
  for (const scheme of ['gep', 'maplibre', 'navara', 'cesium'] as const) {
    test(`${engine.label}: 操作体系 ${scheme} の Ctrl・Shift ドラッグ`, async ({ page }) => {
      await page.addInitScript((s) => localStorage.setItem('kmlearthpro.settings', JSON.stringify({ navScheme: s })), scheme)
      await open(page, engine)
      await page.waitForTimeout(3000)
      const run = async (key: 'Control' | 'Shift', dx: number, dy: number) => {
        await setPose(page, engine.id, START)
        await page.waitForTimeout(2500)
        const before = (await poseOf(page, engine.id))!
        await dragWith(page, key, dx, dy)
        const after = (await poseOf(page, engine.id))!
        const turn = ((((after.heading - before.heading) % 360) + 540) % 360) - 180
        return { turn, tilt: after.pitch - before.pitch, rise: after.height / before.height, moved: Math.abs(after.lng - before.lng) + Math.abs(after.lat - before.lat) }
      }
      const up = await run('Control', 0, -90)
      const right = await run('Control', 90, 0)
      if (scheme === 'gep') {
        expect(up.rise).toBeGreaterThan(1.3)
        expect(Math.abs(right.turn)).toBeLessThan(3)
      } else {
        expect(up.tilt).toBeGreaterThan(10) // 地平線へ
        expect(Math.sign(right.turn)).toBe(scheme === 'maplibre' ? -1 : 1)
        expect(Math.abs(right.turn)).toBeGreaterThan(10)
      }
      if (scheme === 'maplibre') {
        // 途中の高さを記録して、一度で切り替わらず、滑らかに寄ることを確かめる
        await page.evaluate((e) => {
          const seen: number[] = []
          ;(window as any).__heights = seen
          const tick = () => {
            const h = (window as any).__kmlEarthPro.camera.getState().access[e]?.get()?.height
            if (h) seen.push(Math.round(h))
            if (seen.length < 2000) requestAnimationFrame(tick)
          }
          setTimeout(tick, 0)
        }, engine.id)
        const box = await run('Shift', 200, 150)
        const heights: number[] = await page.evaluate(() => (window as any).__heights)
        const last = heights.at(-1)!
        expect(new Set(heights.filter((h) => h < START.height * 0.95 && h > last * 1.05)).size).toBeGreaterThan(5)
        expect(box.rise).toBeLessThan(0.7)
        return
      }
      const sup = await run('Shift', 0, -90)
      const sright = await run('Shift', 90, 0)
      if (scheme === 'gep') {
        expect(sup.tilt).toBeLessThan(-10) // 直下視へ
        expect(sright.turn).toBeGreaterThan(10)
      } else if (scheme === 'navara') {
        expect(Math.abs(sup.tilt) + Math.abs(sright.turn) + sup.moved + sright.moved).toBeLessThan(1)
      } else {
        expect(sup.tilt).toBeGreaterThan(5)
        expect(sright.turn).toBeGreaterThan(5)
        expect(sup.moved + sright.moved).toBeLessThan(0.002)
      }
    })
  }
}
