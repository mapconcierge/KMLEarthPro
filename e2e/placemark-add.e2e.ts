import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, switchEngine } from './helpers'

/** 「追加 ▸ 目印」: 画面中心に仮置きのピン（ドラッグ可）・ダイアログ（名前・緯度経度・スタイル）・OK/キャンセル */

const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>3000</range></LookAt>
<Folder><name>F</name><open>1</open><Placemark><name>a</name><Point><coordinates>139.70,35.70</coordinates></Point></Placemark></Folder></Document></kml>`

const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS', hook: 'rendered-maplibre' },
  { id: '3d-navara', label: 'Navara 3D', hook: 'rendered-navara' },
  { id: '3d-cesium', label: 'CesiumJS', hook: 'rendered-cesium' },
] as const

const rendered = (page: Page, hook: string) => page.evaluate((h) => (window as any).__kmlEarthPro.debug[h]() as string[], hook)
const shape = (page: Page) =>
  page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    const rec = (f: any): any => (f.children ? { [f.name ?? '']: f.children.map(rec) } : f.name)
    return e.doc.root.children.map(rec)
  })
/** ピンのホットスポット（座標に合わせる点）の画面位置（ページの CSS px）。ピンの画像の、左から x 割・下から y 割 */
const tip = (page: Page, hot = { x: 20 / 64, y: 2 / 64 }) =>
  page.getByTestId('draft-pin').evaluate((el, h) => {
    const r = el.getBoundingClientRect()
    return { x: r.left + h.x * r.width, y: r.bottom - h.y * r.height }
  }, hot)
/** ピンの先端が止まる（0.3 秒おきの 3 回が同じ位置）まで待って、その位置を返す（Navara は、離したあとに標高を取って、位置を正確に直す） */
async function settledTip(page: Page, timeout = 20_000) {
  let prev = await tip(page)
  let same = 0
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    await page.waitForTimeout(300)
    const cur = await tip(page)
    same = Math.hypot(cur.x - prev.x, cur.y - prev.y) < 0.5 ? same + 1 : 0
    prev = cur
    if (same >= 3) break
  }
  return prev
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const addMarker = async (page: Page) => {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: '目印', exact: true }).click()
}

for (const eng of ENGINES) {
  test(`${eng.label}: 追加 ▸ 目印（中心に仮置き・ドラッグ・緯度経度の連動・OK/キャンセル）`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'A.kml', A)
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(4000) // 視点が落ち着くまで

    // ① ダイアログは「無題 - 目印」で、名前が選択状態。ピンは、地図画面の中心に置かれる（先端が中心）
    await addMarker(page)
    const dlg = dialog(page)
    await expect(dlg).toContainText('新しいプレイスマーク')
    const name = dlg.getByLabel('名前')
    await expect(name).toHaveValue('無題 - 目印')
    expect(await name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, '無題 - 目印'.length])
    await expect(page.getByTestId('draft-pin')).toBeVisible()
    const area = await page.locator('.map-area').boundingBox()
    const t0 = await tip(page)
    expect(Math.abs(t0.x - (area!.x + area!.width / 2))).toBeLessThan(4)
    expect(Math.abs(t0.y - (area!.y + area!.height / 2))).toBeLessThan(4)
    const lat0 = Number(await dlg.getByLabel('緯度').inputValue())
    const lng0 = Number(await dlg.getByLabel('経度').inputValue())
    expect(Math.abs(lng0 - 139.7)).toBeLessThan(0.05) // 視点は A の中心付近

    // ② ピンをドラッグすると、緯度経度が連動し、ピンの先端は、離した画面位置に一致する（project の往復）
    const pin = page.getByTestId('draft-pin')
    const box = (await pin.boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + 30, { steps: 6 })
    await page.mouse.move(from.x + 120, from.y + 60, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => Number(await dlg.getByLabel('経度').inputValue()), { timeout: 10_000 }).not.toBe(lng0)
    const t1 = await settledTip(page)
    expect(Math.abs(t1.x - (t0.x + 120))).toBeLessThan(3)
    expect(Math.abs(t1.y - (t0.y + 60))).toBeLessThan(3)
    const lng1 = Number(await dlg.getByLabel('経度').inputValue())
    const lat1 = Number(await dlg.getByLabel('緯度').inputValue())
    expect(lng1).toBeGreaterThan(lng0) // 右へ
    expect(lat1).toBeLessThan(lat0) // 下（南）へ

    // ③ 緯度経度を入力すると、ピンが動く。範囲外は赤字（反映しない）
    await dlg.getByLabel('緯度').fill('95')
    await expect(dlg.getByLabel('緯度')).toHaveClass(/invalid/)
    await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
    await dlg.getByLabel('緯度').fill(String(lat0))
    await dlg.getByLabel('経度').fill(String(lng0))
    await expect.poll(async () => Math.abs((await tip(page)).x - t0.x), { timeout: 10_000 }).toBeLessThan(3)

    // ④ キャンセルで、何も増えない（ピンも消える）
    await dlg.getByRole('button', { name: 'キャンセル' }).click()
    await expect(page.getByTestId('draft-pin')).toHaveCount(0)
    await expect(dlg).toBeHidden()
    expect(await shape(page)).toEqual([{ F: ['a'] }])

    // ⑤ もう一度。名前・スタイルを変えて OK → A の末尾に Point の Placemark が入り、描かれる（保存の中身は Style・座標つき）
    await addMarker(page)
    await dlg.getByLabel('名前').fill('私の目印')
    await dlg.getByRole('tab', { name: 'スタイル' }).click()
    await dlg.getByRole('option', { name: '星' }).click()
    await dlg.getByLabel('アイコンの拡大縮小').fill('2')
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect(page.getByTestId('draft-pin')).toHaveCount(0)
    await expect.poll(() => shape(page)).toEqual([{ F: ['a'] }, '私の目印'])
    const saved = await page.evaluate(() => {
      const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
      const f = e.doc.root.children[1]
      return { coords: f.geometry.coordinates, mode: f.geometry.altitudeMode, scale: f.style.icon.scale, href: f.style.icon.href.slice(0, 22), color: f.style.icon.color.hex, hasHot: !!f.style.icon.hotSpot, label: f.style.label.scale }
    })
    expect(saved.href).toBe('data:image/png;base64,')
    expect(saved).toMatchObject({ mode: 'clampToGround', scale: 2, color: '#ffff00', hasHot: true, label: 1 })
    expect(saved.coords[0]).toBeCloseTo(lng0, 4)
    expect(saved.coords[1]).toBeCloseTo(lat0, 4)
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
    // ツリーに増える（レイヤーのツリーを開く）
    const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
    if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
    await expect(page.locator('.kml-tree-label[title="私の目印"]')).toBeVisible()
  })
}

test('既定は黄色のピン・スタイルの変更・パネルのフォルダの「目印」は新しい KML レイヤー・既存の Placemark の編集', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
  const dlg = dialog(page)

  // 既定: 黄色のピン（色 #ffff00・拡大 1.1・ラベル白）
  await addMarker(page)
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByLabel('アイコンの色')).toHaveValue('#ffff00')
  await expect(dlg.getByLabel('アイコンの拡大縮小')).toHaveValue('1.1')
  await expect(dlg.getByLabel('ラベルの色')).toHaveValue('#ffffff')
  await expect(dlg.getByRole('option', { name: 'ピン' })).toHaveAttribute('aria-selected', 'true')
  // 形・色を変えると、ピンの画像が変わる
  const src0 = await page.getByTestId('draft-pin').locator('img').getAttribute('src')
  await dlg.getByRole('option', { name: '丸' }).click()
  await expect.poll(() => page.getByTestId('draft-pin').locator('img').getAttribute('src')).not.toBe(src0)
  const src1 = await page.getByTestId('draft-pin').locator('img').getAttribute('src')
  await dlg.getByLabel('アイコンの色').fill('#ff0000')
  await expect.poll(() => page.getByTestId('draft-pin').locator('img').getAttribute('src')).not.toBe(src1)
  await dlg.getByRole('button', { name: 'キャンセル' }).click()

  // パネルのフォルダ（保留）の「追加 ▸ 目印」: OK で、新しい KML レイヤー（名前＝目印の名前）
  await page.locator('.folder', { has: page.locator('.folder-header', { hasText: '保留' }) }).first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: '目印', exact: true }).click()
  await dlg.getByLabel('名前').fill('パネルの目印')
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(page.locator('.kml-list .kml-name', { hasText: /^パネルの目印$/ })).toHaveCount(1)

  // 既存の Placemark の「プロパティ」: 同じダイアログで、名前・位置・スタイルを編集して OK で反映（スタイルを触らなければ、スタイルは付かない）
  await page.locator('.kml-entry').first().locator('.kml-tree-caret').click()
  await page.locator('.kml-tree-label[title="a"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await expect(dlg).toContainText('プレイスマークの編集')
  await expect(dlg.getByLabel('緯度')).toHaveValue('35.7')
  await dlg.getByLabel('名前').fill('a2')
  await dlg.getByLabel('経度').fill('139.71')
  await dlg.getByRole('button', { name: 'OK' }).click()
  const edited = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    const f = e.doc.root.children[0].children[0]
    return { name: f.name, coords: f.geometry.coordinates, style: f.style ?? null }
  })
  expect(edited).toEqual({ name: 'a2', coords: [139.71, 35.7, 0], style: null })
  // スタイルを変えて OK → Style が付く
  await page.locator('.kml-tree-label[title="a2"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await dlg.getByRole('option', { name: '四角' }).click()
  await dlg.getByRole('button', { name: 'OK' }).click()
  const styled = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    return e.doc.root.children[0].children[0].style?.icon?.href?.slice(0, 22)
  })
  expect(styled).toBe('data:image/png;base64,')
})

// Google 互換のアイコンの画像（外部）は、テストでは通信せず、ローカルの PNG で応じる（CORS・CORP つき。本番の COEP と同じ条件）
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
async function stubGoogleIcons(page: Page) {
  await page.route('https://maps.google.com/mapfiles/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } }),
  )
}

test('アイコンの種類（標準／Google互換）: 一覧のすべてのアイコン（464 個）を選べて、Style にその URL とホットスポットが入る', async ({ page }) => {
  test.setTimeout(180_000)
  await stubGoogleIcons(page)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
  const dlg = dialog(page)
  await addMarker(page)
  await dlg.getByRole('tab', { name: 'スタイル' }).click()

  // 既定は「標準」（内蔵の 8 種類）。「Google互換」へ切り替えると、16 カテゴリ・合計 464 個のアイコン
  await expect(dlg.getByRole('button', { name: '標準', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByRole('listbox', { name: 'アイコンの形' }).getByRole('option')).toHaveCount(8)
  await dlg.getByRole('button', { name: 'Google互換' }).click()
  // ダイアログの中身が、横にはみ出さない（色・不透明度・拡大縮小の行など）
  const fit = await dlg.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(fit.sw).toBeLessThanOrEqual(fit.cw)
  const cat = dlg.getByLabel('アイコンのカテゴリ')
  const options = await cat.locator('option').allTextContents()
  expect(options).toHaveLength(16)
  let total = 0
  for (const o of options) {
    await cat.selectOption({ label: o })
    total += await dlg.getByRole('listbox', { name: 'Google互換のアイコン' }).getByRole('option').count()
  }
  expect(total).toBe(464)

  // 絞り込み・選択: KML パドル → red-circle
  await cat.selectOption({ label: options.find((o) => o.startsWith('KML パドル（色別・記号）'))! })
  await dlg.getByLabel('アイコンを名前で絞り込む').fill('red-circle')
  const grid = dlg.getByRole('listbox', { name: 'Google互換のアイコン' })
  await expect(grid.getByRole('option')).toHaveCount(1)
  await grid.getByRole('option').click()
  await expect(grid.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await expect(dlg.getByLabel('アイコンの色')).toHaveValue('#ffffff') // Google のアイコンは、色（乗算）を白に
  // 仮置きのピンの画像も、その URL（白＝着色なしなので、元の URL のまま）
  await expect(page.getByTestId('draft-pin').locator('img')).toHaveAttribute('src', 'https://maps.google.com/mapfiles/kml/paddle/red-circle.png')
  // ピンの先端（ホットスポット）が、パドルの下端中央に合う（画面の中心）
  const area = await page.locator('.map-area').boundingBox()
  const t = await tip(page, { x: 0.5, y: 1 / 64 })
  expect(Math.abs(t.x - (area!.x + area!.width / 2))).toBeLessThan(4)
  expect(Math.abs(t.y - (area!.y + area!.height / 2))).toBeLessThan(4)

  // OK → Style に、その URL とパドルのホットスポット
  await dlg.getByRole('button', { name: 'OK' }).click()
  const saved = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    const f = e.doc.root.children.at(-1)
    return { name: f.name, icon: f.style.icon }
  })
  expect(saved.name).toBe('無題 - 目印')
  expect(saved.icon.href).toBe('https://maps.google.com/mapfiles/kml/paddle/red-circle.png')
  expect(saved.icon.hotSpot).toEqual({ x: 0.5, y: 1 / 64, xunits: 'fraction', yunits: 'fraction' })
  expect(saved.icon.color).toEqual({ hex: '#ffffff', opacity: 1 })

  // もう一度プロパティを開くと、「Google互換」で、そのアイコンが選ばれている。標準に戻すと、色が既定の黄色に戻る
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  await page.locator('.kml-tree-label[title="無題 - 目印"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByRole('button', { name: 'Google互換' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByLabel('アイコンのカテゴリ')).toHaveValue('KML パドル（色別・記号）')
  await expect(dlg.getByRole('listbox', { name: 'Google互換のアイコン' }).getByRole('option', { selected: true })).toHaveCount(1)
  await dlg.getByRole('button', { name: '標準', exact: true }).click()
  await dlg.getByRole('option', { name: '星' }).click()
  await expect(dlg.getByLabel('アイコンの色')).toHaveValue('#ffff00')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
})

test('アイコンの種類に maki・temaki: 全アイコンを選べて、画像（グリフ）がピンに反映され、プロパティを開き直すと選択が戻る', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
  const dlg = dialog(page)
  await addMarker(page)
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  const fit = async () => {
    const f = await dlg.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
    expect(f.sw).toBeLessThanOrEqual(f.cw)
  }

  // アイコンの種類のボタン（標準・Google互換・maki・temaki）は、折り返さず 1 行（高さが揃う）
  const heights = await dlg.locator('.pm-iconset button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  expect(heights).toHaveLength(4)
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1)

  // maki: 215 個。絞り込み → 選択 → ピンの画像が、その maki のグリフ（data: URI のパラメーターに名前）
  await dlg.getByRole('button', { name: 'maki', exact: true }).click()
  const makiGrid = dlg.getByRole('listbox', { name: 'maki のアイコン' })
  await expect(makiGrid.getByRole('option')).toHaveCount(215)
  await fit()
  await dlg.getByLabel('アイコンを名前で絞り込む').fill('restaurant')
  await expect.poll(() => makiGrid.getByRole('option').count()).toBeLessThan(20) // restaurant・restaurant-pizza など、名前に含むものだけ
  // ピンに表示される画像は、色（乗算）をかけた着色済みの画像なので、元の data: URI の印は見えない。画像が変わることと、選択状態で確かめる（印は、確定した Style の href で確かめる）
  const pinSrc = () => page.getByTestId('draft-pin').locator('img').getAttribute('src')
  const before = await pinSrc()
  await makiGrid.getByRole('option', { name: 'restaurant', exact: true }).click()
  await expect(makiGrid.getByRole('option', { name: 'restaurant', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(pinSrc).not.toBe(before)
  await expect(dlg.getByLabel('アイコンの画像の URL')).toHaveValue('') // data: URI は URL 欄に出さない

  // temaki: カテゴリ（グループ）と全アイコン（複数グループのものは、グループごとに出るので、名前の重複を除いて数える）
  await dlg.getByRole('button', { name: 'temaki', exact: true }).click()
  const temGrid = dlg.getByRole('listbox', { name: 'temaki のアイコン' })
  await expect(temGrid.getByRole('option').first()).toBeVisible({ timeout: 20_000 })
  const cat = dlg.getByLabel('アイコンのカテゴリ')
  await expect(cat.locator('option')).toHaveCount(1 + 38)
  const options = await cat.locator('option').allTextContents()
  expect(options[0]).toBe('すべて（557）')
  expect(options.length).toBe(1 + 38)
  expect(await temGrid.getByRole('option').count()).toBe(557)
  const names = new Set<string>()
  for (const o of options.slice(1)) {
    await cat.selectOption({ label: o })
    for (const n of await temGrid.getByRole('option').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!))) names.add(n)
  }
  expect(names.size).toBe(557)
  await cat.selectOption({ label: 'すべて（557）' })
  await dlg.getByLabel('アイコンを名前で絞り込む').fill('abseiling')
  const before2 = await pinSrc()
  await temGrid.getByRole('option', { name: 'abseiling', exact: true }).click()
  await expect(temGrid.getByRole('option', { name: 'abseiling', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(pinSrc).not.toBe(before2)

  // OK で確定 → Style の href に、グリフの印。プロパティを開き直すと、temaki と、そのアイコンが選ばれている
  await dlg.getByRole('tab', { name: '全般' }).click()
  await dlg.getByLabel('名前', { exact: true }).fill('グリフの目印')
  await dlg.getByRole('button', { name: 'OK' }).click()
  const href = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    return e.doc.root.children.at(-1).style.icon.href as string
  })
  expect(href).toMatch(/^data:image\/png;glyph=temaki\.abseiling;base64,/)
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  await page.locator('.kml-tree-label[title="グリフの目印"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByRole('button', { name: 'temaki', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dlg.getByRole('listbox', { name: 'temaki のアイコン' }).getByRole('option', { selected: true })).toHaveAttribute('aria-label', 'abseiling')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
})

// Issue #13: Temaki の大部分（485 個）が、viewBox 15×15 なのに 50 で描かれ、アイコンが左上に小さく出ていた。
// 全アイコン（maki 215・temaki 557）を、実際の Canvas で描き、グリフが円の中央に、決まった大きさで描かれていることを画素で確かめる
test('maki・temaki の全アイコンで、グリフが円の中央に収まる（左上に小さく出ない。Issue #13）', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  const result = await page.evaluate(async () => {
    // 開発サーバーのモジュールを、そのまま読む（ページの base に合わせて URL を作る）
    const mod = (path: string) => import(/* @vite-ignore */ new URL(path, location.href).href)
    const { glyphHref } = await mod('src/kml/glyph-icon.ts')
    const sets = [
      { set: 'maki' as const, mod: await mod('src/kml/glyph-icons/maki.data.ts') },
      { set: 'temaki' as const, mod: await mod('src/kml/glyph-icons/temaki.data.ts') },
    ]
    const bad: string[] = []
    let n = 0
    const sizes: Record<string, number> = {}
    for (const { set, mod } of sets) {
      for (const ic of mod.ICONS as unknown as [string, string[], ...unknown[]][]) {
        const [name, paths] = ic
        // viewBox は、アイコンごと（Maki は 3 番目、Temaki は 4 番目。無ければ、そのセットの既定）
        const own = (set === 'maki' ? ic[2] : ic[3]) as [number, number] | undefined
        const vb = own ?? [mod.VIEW_BOX, mod.VIEW_BOX]
        const href = glyphHref(set, name, paths, vb)
        const img = new Image()
        img.src = href
        await img.decode()
        const c = document.createElement('canvas')
        c.width = c.height = 128
        const g = c.getContext('2d')!
        g.drawImage(img, 0, 0)
        const px = g.getImageData(0, 0, 128, 128).data
        // グリフ（濃い灰色 #262626）の画素。縁（半径 ≒ 60）は除く
        let x0 = 999, y0 = 999, x1 = -1, y1 = -1, count = 0
        for (let y = 0; y < 128; y++)
          for (let x = 0; x < 128; x++) {
            const i = (y * 128 + x) * 4
            if (Math.hypot(x - 64, y - 64) > 52) continue
            if (px[i + 3] > 128 && px[i] < 110 && px[i + 1] < 110 && px[i + 2] < 110) {
              count++
              if (x < x0) x0 = x
              if (x > x1) x1 = x
              if (y < y0) y0 = y
              if (y > y1) y1 = y
            }
          }
        n++
        const w = x1 - x0 + 1
        const h = y1 - y0 + 1
        const longSide = Math.max(w, h)
        const cx = (x0 + x1) / 2
        const cy = (y0 + y1) / 2
        sizes[name] = longSide
        // 長い辺は 128 × 0.56 ≒ 72 px（細い図形・傾いた図形でも 40〜80 に収まる）。中心は、円の中央から大きくずれない
        // vertex（頂点を表す小さな点）だけは、図形そのものが viewBox に対して小さい（設計どおり）ので、下限の対象外
        if (set === 'temaki' && name === 'vertex') {
          if (count === 0 || Math.abs(cx - 64) > 14 || Math.abs(cy - 64) > 14) bad.push(`${set}/${name}: 中心(${cx},${cy}) 画素${count}`)
          continue
        }
        if (count === 0 || longSide < 40 || longSide > 82 || Math.abs(cx - 64) > 14 || Math.abs(cy - 64) > 14) bad.push(`${set}/${name}: ${longSide}px 中心(${cx},${cy}) 画素${count}`)
      }
    }
    return { n, bad: bad.slice(0, 20), badCount: bad.length }
  })
  expect(result.n).toBe(215 + 557)
  expect(result.bad, `範囲外のアイコン ${result.badCount} 個`).toEqual([])
})

for (const eng of ENGINES) {
  test(`${eng.label}: 既存の Placemark のプロパティで、ピンをドラッグして位置を変えられる（OK で反映・キャンセルで元のまま）`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (eng.id !== '2d-maplibre') await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'A.kml', A)
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(4000)
    const coords = () =>
      page.evaluate(() => {
        const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
        const f = e.doc.root.children[0].children[0]
        return { name: f.name, c: f.geometry.coordinates as number[], style: f.style ?? null }
      })
    const before = await coords()
    const dlg = dialog(page)
    const open = async () => {
      const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
      if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
      await page.locator('.kml-tree-label[title="a"]').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
      await expect(dlg).toContainText('プレイスマークの編集')
    }

    // ① プロパティを開くと、その Placemark の位置に、ドラッグできるピンが出る（先端が、project した位置に一致）
    await open()
    await expect(page.getByTestId('draft-pin')).toBeVisible()
    await expect(dlg.getByLabel('経度')).toHaveValue(String(before.c[0]))
    const projected = await page.evaluate(([e, lng, lat, h]) => {
      const a = (window as any).__kmlEarthPro.camera.getState().access[e as string]
      const r = document.querySelector('.map-area')!.getBoundingClientRect()
      const p = a.project(lng, lat, h)
      return p ? { x: r.left + p[0], y: r.top + p[1] } : null
    }, [eng.id, before.c[0], before.c[1], 0] as const)
    const t0 = await tip(page)
    if (eng.id === '2d-maplibre') expect(Math.hypot(t0.x - projected!.x, t0.y - projected!.y)).toBeLessThan(4) // 3D は地形の高さで、数 px〜ずれうる

    // ② ピンをドラッグすると、緯度経度が連動する。OK で、その Placemark の位置が変わる（名前・高度はそのまま、スタイルは付かない）
    const box = (await page.getByTestId('draft-pin').boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 })
    await page.mouse.move(from.x + 90, from.y + 45, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => Number(await dlg.getByLabel('経度').inputValue()), { timeout: 10_000 }).toBeGreaterThan(before.c[0])
    // Navara は、標高の取得を挟むので、ドラッグを離したあとも、少しの間、位置が更新される。止まるのを待つ
    let last = ''
    await expect
      .poll(async () => {
        const cur = `${await dlg.getByLabel('経度').inputValue()},${await dlg.getByLabel('緯度').inputValue()}`
        const same = cur === last
        last = cur
        await page.waitForTimeout(500)
        return same
      }, { timeout: 20_000 })
      .toBe(true)
    expect(Number(await dlg.getByLabel('緯度').inputValue())).toBeLessThan(before.c[1]) // 下へ動かしたので南
    const draggedLng = Number(await dlg.getByLabel('経度').inputValue())
    const draggedLat = Number(await dlg.getByLabel('緯度').inputValue())
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect(page.getByTestId('draft-pin')).toHaveCount(0)
    await expect.poll(async () => (await coords()).c[0], { timeout: 30_000 }).toBeCloseTo(draggedLng, 5)
    const after = await coords()
    expect(after.c[1]).toBeCloseTo(draggedLat, 5)
    expect(after.c[2]).toBe(before.c[2]) // 高度は保つ
    expect(after).toMatchObject({ name: 'a', style: null })
    await expect.poll(() => rendered(page, eng.hook).then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)

    // ③ もう一度開いて、ドラッグしてから、キャンセル → 位置は、そのまま
    await open()
    const box2 = (await page.getByTestId('draft-pin').boundingBox())!
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 3)
    await page.mouse.down()
    await page.mouse.move(box2.x + 120, box2.y + 80, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(600)
    await dlg.getByRole('button', { name: 'キャンセル' }).click()
    await expect(page.getByTestId('draft-pin')).toHaveCount(0)
    const kept = await coords()
    expect(kept.c[0]).toBeCloseTo(after.c[0], 7)
    expect(kept.c[1]).toBeCloseTo(after.c[1], 7)
  })
}

// 標高タイルの応答が遅くても、ドラッグ中のピンは、標高の取得を待たずに追従する（Navara）。
// 以前は、動かした先の標高タイルの取得を 1 回ごとに待ったので、ピンがポインターに大きく遅れた（E2E が回線の状況で不安定だった原因）
test('Navara 3D: 標高タイルの応答が遅くても、ドラッグ中のピンはポインターに追従し、離したあと正確な位置に落ち着く', async ({ page }) => {
  test.setTimeout(240_000)
  await page.route(/terrain\.reearth\.land/, async (r) => {
    await new Promise((x) => setTimeout(x, 800))
    await r.continue()
  })
  await page.goto('/')
  await page.waitForTimeout(3000)
  await switchEngine(page, '3d-navara', 'Navara 3D', 2000)
  await dropText(page, 'A.kml', A)
  await expect.poll(() => rendered(page, 'rendered-navara').then((r) => r.length), { timeout: 60_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(6000)
  await addMarker(page)
  await expect(page.getByTestId('draft-pin')).toBeVisible()
  const t0 = await settledTip(page)
  const pin = page.getByTestId('draft-pin')
  const box = (await pin.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 6 })
  await page.mouse.move(from.x + 120, from.y + 60, { steps: 6 })
  // 離す前（ドラッグ中）。ポインターを止めて 0.4 秒後に、ピンはほぼ追従している（標高の取得待ちで引きずられない）
  await page.waitForTimeout(400)
  const during = await tip(page)
  expect(Math.hypot(during.x - (t0.x + 120), during.y - (t0.y + 60)), 'ドラッグ中、ピンはポインターに追従する').toBeLessThan(25)
  await page.mouse.up()
  // 離したあと、正確な位置に落ち着く
  const settled = await settledTip(page)
  expect(Math.abs(settled.x - (t0.x + 120))).toBeLessThan(3)
  expect(Math.abs(settled.y - (t0.y + 60))).toBeLessThan(3)
})
