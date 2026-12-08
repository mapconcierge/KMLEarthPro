import { expect, test, type Page } from '@playwright/test'
import { dropText, switchEngine } from './helpers'

/** 「追加 ▸ パス」: クリックで点を追加・パン（ドラッグ）では追加しない・点のドラッグ・中点の挿入・削除・Undo/Redo・OK/キャンセル・既存の LineString の編集 */

const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7671</longitude><latitude>35.6812</latitude><range>2500</range></LookAt>
<Folder><name>F</name><open>1</open><Placemark><name>a</name><Point><coordinates>139.7671,35.6812</coordinates></Point></Placemark>
<Placemark><name>route</name><LineString><tessellate>1</tessellate><coordinates>139.760,35.675,5 139.770,35.680,6 139.780,35.688,7</coordinates></LineString></Placemark></Folder></Document></kml>`

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS', hook: 'rendered-maplibre' },
  { id: '3d-navara', label: 'Navara 3D', hook: 'rendered-navara' },
  { id: '3d-cesium', label: 'CesiumJS', hook: 'rendered-cesium' },
] as const

const rendered = (page: Page, hook: string) => page.evaluate((h) => (window as any).__kmlEarthPro.debug[h]() as string[], hook)
const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const count = async (page: Page) => Number(await page.getByTestId('path-count').textContent())
const lineCoords = (page: Page, name: string) =>
  page.evaluate((n) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    const find = (f: any): any => (f.name === n && f.geometry ? f : (f.children ?? []).map(find).find(Boolean))
    const f = find(e.doc.root)
    return f ? { c: f.geometry.coordinates as number[][], style: f.style ?? null, type: f.geometry.type } : null
  }, name)
const addPath = async (page: Page) => {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'パス', exact: true }).click()
}
/** 地図（キャンバス）のクリック。ダイアログ（右上）に掛からない位置で */
const clickMap = async (page: Page, x: number, y: number) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.up()
}
const center = async (page: Page, testId: string, i: number) => {
  const b = (await page.getByTestId(testId).nth(i).boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

for (const eng of ENGINES) {
  test(`${eng.label}: パスの入力（クリックで点・パンでは増えない・ドラッグ・中点の挿入・削除・Undo/Redo・OK）`, async ({ page }) => {
    test.setTimeout(300_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'A.kml', A)
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(4000)

    // ① ダイアログ「新しいパス」。点は 0・OK は無効（グレー）。元に戻す・やり直すも無効
    await addPath(page)
    const dlg = dialog(page)
    await expect(dlg).toContainText('新しいパス')
    await expect(dlg.getByLabel('名前')).toHaveValue('無題 - パス')
    expect(await count(page)).toBe(0)
    await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
    await expect(dlg.getByRole('button', { name: '元に戻す' })).toBeDisabled()
    await expect(dlg.getByRole('button', { name: 'やり直す' })).toBeDisabled()
    const okColor = await dlg.getByRole('button', { name: '元に戻す' }).evaluate((el) => getComputedStyle(el).color)
    expect(okColor).toBe('rgb(102, 102, 102)') // 無効はグレー

    // ② 地図をクリックして点を追加（3 点）。距離が出る。編集中の地図クリックは、Placemark を選択しない
    await clickMap(page, 480, 420)
    await expect.poll(() => count(page), { timeout: 15_000 }).toBe(1)
    await clickMap(page, 600, 470)
    await clickMap(page, 700, 400)
    await expect.poll(() => count(page), { timeout: 15_000 }).toBe(3)
    await expect(page.getByTestId('path-length')).not.toHaveText('0.0 m')
    expect(await page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().selection)).toBeNull()
    // Cesium 標準の情報パネル（3D Tiles の建物など）も出さない
    await expect(page.locator('.cesium-infoBox-visible')).toHaveCount(0)
    await expect(page.getByTestId('path-vertex')).toHaveCount(3)
    await expect(page.getByTestId('path-mid')).toHaveCount(2)
    await expect(page.getByTestId('path-line')).toBeVisible()

    // ③ 地図のドラッグ（パン）では、点は増えない
    await page.mouse.move(500, 600)
    await page.mouse.down()
    await page.mouse.move(540, 620, { steps: 6 })
    await page.mouse.move(580, 640, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(800)
    expect(await count(page)).toBe(3)

    // ④ 点をドラッグすると、その位置に動く（離した位置に一致）。クリックだけでは、履歴が増えない
    const v1 = await center(page, 'path-vertex', 1)
    await page.mouse.move(v1.x, v1.y)
    await page.mouse.down()
    await page.mouse.move(v1.x + 30, v1.y + 20, { steps: 5 })
    await page.mouse.move(v1.x + 60, v1.y + 40, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(1500)
    const v1b = await center(page, 'path-vertex', 1)
    expect(Math.abs(v1b.x - (v1.x + 60))).toBeLessThan(4)
    expect(Math.abs(v1b.y - (v1.y + 40))).toBeLessThan(4)
    expect(await count(page)).toBe(3)

    // ⑤ 中点のドラッグで、点が挿入される（3 → 4）
    const m0 = await center(page, 'path-mid', 0)
    await page.mouse.move(m0.x, m0.y)
    await page.mouse.down()
    await page.mouse.move(m0.x, m0.y - 25, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => count(page), { timeout: 15_000 }).toBe(4)
    await page.waitForTimeout(800)

    // ⑥ 点を選んで Delete で削除（4 → 3）、右クリックで削除（3 → 2）
    const v0 = await center(page, 'path-vertex', 0)
    await page.mouse.click(v0.x, v0.y)
    await expect(page.getByTestId('path-vertex').nth(0)).toHaveClass(/selected/)
    await page.keyboard.press('Delete')
    await expect.poll(() => count(page)).toBe(3)
    const vLast = await center(page, 'path-vertex', 2)
    await page.mouse.click(vLast.x, vLast.y, { button: 'right' })
    await expect.poll(() => count(page)).toBe(2)

    // ⑦ Undo / Redo（ボタンとショートカット）。やり直しが無いときは、やり直すはグレー
    await dlg.getByRole('button', { name: '元に戻す' }).click()
    await expect.poll(() => count(page)).toBe(3)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => count(page)).toBe(4)
    await expect(dlg.getByRole('button', { name: 'やり直す' })).toBeEnabled()
    await dlg.getByRole('button', { name: 'やり直す' }).click()
    await expect.poll(() => count(page)).toBe(3)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(() => count(page)).toBe(2)
    await expect(dlg.getByRole('button', { name: 'やり直す' })).toBeDisabled()
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => count(page)).toBe(4)
    // 新しい編集（点の追加）で、やり直しは消える
    await clickMap(page, 520, 560)
    await expect.poll(() => count(page)).toBe(5)
    await expect(dlg.getByRole('button', { name: 'やり直す' })).toBeDisabled()

    // ⑧ 2 点未満では OK 不可（全消去 → 1 点）。2 点以上で OK 可。名前・スタイルを変えて OK → LineString が A の F の末尾に入る
    await dlg.getByRole('button', { name: '全消去' }).click()
    await expect.poll(() => count(page)).toBe(0)
    await clickMap(page, 520, 500)
    await expect.poll(() => count(page)).toBe(1)
    await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
    await expect(dlg.getByText('OK には、点が 2 つ以上必要です')).toBeVisible()
    await clickMap(page, 650, 520)
    await expect.poll(() => count(page)).toBe(2)
    await expect(dlg.getByRole('button', { name: 'OK' })).toBeEnabled()
    await dlg.getByLabel('名前', { exact: true }).fill('私のパス')
    await dlg.getByRole('tab', { name: 'スタイル' }).click()
    await dlg.getByLabel('線の幅').fill('6')
    await dlg.getByLabel('線の色').fill('#ff0000')
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect(page.getByTestId('path-vertex')).toHaveCount(0)
    await expect.poll(() => lineCoords(page, '私のパス'), { timeout: 30_000 }).not.toBeNull()
    const saved = (await lineCoords(page, '私のパス'))!
    expect(saved.type).toBe('LineString')
    expect(saved.c).toHaveLength(2)
    expect(saved.c.every((c) => c[2] === 0)).toBe(true)
    expect(saved.style.line).toMatchObject({ width: 6, color: { hex: '#ff0000' } })
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
  })
}

test('キャンセルで何も増えない・Esc でも閉じる・パネルのフォルダの「パス」は新しい KML レイヤー', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(4000)
  const dlg = dialog(page)
  await addPath(page)
  await clickMap(page, 500, 450)
  await clickMap(page, 620, 480)
  await expect.poll(() => count(page)).toBe(2)
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  await expect(page.getByTestId('path-vertex')).toHaveCount(0)
  await expect(dlg).toBeHidden()
  expect(await lineCoords(page, '無題 - パス')).toBeNull()
  // Esc
  await addPath(page)
  await clickMap(page, 500, 450)
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()

  // 十字カーソル（編集中だけ）
  await addPath(page)
  const cursor = () => page.evaluate(() => getComputedStyle(document.querySelector('.map-area canvas')!).cursor)
  expect(await cursor()).toBe('crosshair')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  expect(await cursor()).not.toBe('crosshair')

  // パネルのフォルダ（保留）の「追加 ▸ パス」→ 新しい KML レイヤー
  await page.locator('.folder', { has: page.locator('.folder-header', { hasText: '保留' }) }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'パス', exact: true }).click()
  await clickMap(page, 500, 450)
  await clickMap(page, 640, 470)
  await expect.poll(() => count(page)).toBe(2)
  await dlg.getByLabel('名前', { exact: true }).fill('パネルのパス')
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(page.locator('.kml-list .kml-name', { hasText: /^パネルのパス$/ })).toHaveCount(1)
})

test('既存の LineString の「プロパティ」で、点を編集できる（OK で反映・キャンセルで元のまま）', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(4000)
  const dlg = dialog(page)
  const open = async () => {
    const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
    if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
    await page.locator('.kml-tree-label[title="route"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    await expect(dlg).toContainText('パスの編集')
  }
  const before = (await lineCoords(page, 'route'))!
  await open()
  expect(await count(page)).toBe(3)
  await expect(dlg.getByLabel('名前')).toHaveValue('route')
  // 点をドラッグ → キャンセル: 変わらない
  const v = await center(page, 'path-vertex', 1)
  await page.mouse.move(v.x, v.y)
  await page.mouse.down()
  await page.mouse.move(v.x + 60, v.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  expect((await lineCoords(page, 'route'))!.c).toEqual(before.c)

  // 点を動かして、1 点削除、1 点追加 → OK: 座標が変わる（動かした点の高度は保つ）。スタイルは触っていないので付かない
  await open()
  const v1 = await center(page, 'path-vertex', 1)
  await page.mouse.move(v1.x, v1.y)
  await page.mouse.down()
  await page.mouse.move(v1.x + 50, v1.y + 30, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  await clickMap(page, 480, 560)
  await expect.poll(() => count(page)).toBe(4)
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect.poll(async () => (await lineCoords(page, 'route'))!.c.length, { timeout: 30_000 }).toBe(4)
  const after = (await lineCoords(page, 'route'))!
  expect(after.c[0]).toEqual(before.c[0]) // 触っていない点は、そのまま
  expect(after.c[1][0]).not.toBe(before.c[1][0]) // 動かした点
  expect(after.c[1][2]).toBe(before.c[1][2]) // 高度は保つ
  expect(after.c[3][2]).toBe(0) // 新しい点
  expect(after.style).toBeNull()
})
