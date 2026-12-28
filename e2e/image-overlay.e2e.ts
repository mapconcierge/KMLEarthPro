import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { countOverlayPixels, dropText, setPose } from './helpers'

/**
 * 「追加 ▸ イメージ オーバーレイ」（ジオリファレンスエディタ）: 画像を選び、地図の上のハンドル・数値入力・コントロールポイントで位置を合わせ、
 * GroundOverlay として文書に入れる（画像は KMZ に同梱）。確定後は、3 エンジンで描かれる。既存の GroundOverlay の「プロパティ」で、位置を直せる
 */
// 赤・青・緑の 3 色の画像（既存の GroundOverlay の fixture と同じ）
const IMG = Buffer.from(readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64')
const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>3000</range></LookAt></Document></kml>`

const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const storeEntry = (page: Page) =>
  page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    return { children: e.doc.root.children, files: Object.keys(e.files ?? {}), resources: Object.keys(e.resources ?? {}) }
  })
const overlayOf = async (page: Page) => (await storeEntry(page)).children.find((c: any) => c.kind === 'GroundOverlay')
const addMenu = async (page: Page) => {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'イメージ オーバーレイ', exact: true }).click()
}
const open = async (page: Page) => {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
}
const pick = async (page: Page, name = 'map.png') => {
  await dialog(page).getByTestId('overlay-file').setInputFiles({ name, mimeType: 'image/png', buffer: IMG })
  await expect(page.getByTestId('overlay-preview')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(1500) // 4 隅の地表の高さが落ち着くまで
}
const num = async (page: Page, label: string) => Number(await dialog(page).getByLabel(label, { exact: true }).inputValue())
const box = async (page: Page) => ({ north: await num(page, '北（緯度）'), south: await num(page, '南（緯度）'), east: await num(page, '東（経度）'), west: await num(page, '西（経度）'), rotation: await num(page, '回転（度）') })
const center = async (page: Page, id: string, i = 0) => {
  const b = (await page.getByTestId(id).nth(i).boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const dragTo = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
  await page.mouse.move(to.x, to.y, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(1200)
}
const positionTab = (page: Page) => dialog(page).getByRole('tab', { name: '位置' }).click()

test('追加 ▸ イメージ オーバーレイ: 画像を選ぶまで OK は無効。選ぶとプレビューが出て、名前はファイル名になる。キャンセル・Esc で何も増えない', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await addMenu(page)
  const dlg = dialog(page)
  await expect(dlg).toContainText('新しいイメージ オーバーレイ')
  await expect(dlg.getByLabel('名前')).toHaveValue('無題 - イメージ オーバーレイ')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
  await expect(dlg.getByText('OK には、画像の選択が必要です')).toBeVisible()
  await expect(page.getByTestId('overlay-preview')).toHaveCount(0)
  await pick(page)
  await expect(dlg.getByLabel('名前')).toHaveValue('map')
  await expect(dlg.getByTestId('overlay-image-info')).toContainText('map.png')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeEnabled()
  // プレビューは、射影変換（matrix3d）で貼られ、半透明にできる
  const tf = await page.getByTestId('overlay-preview').evaluate((el) => (el as HTMLElement).style.transform)
  expect(tf).toMatch(/^matrix3d\(/)
  await dlg.getByRole('tab', { name: '表示' }).click()
  await dlg.getByLabel('不透明度').fill('0.5')
  await expect(page.getByTestId('overlay-preview')).toHaveCSS('opacity', '0.5')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.getByTestId('overlay-preview')).toHaveCount(0)
  expect(await overlayOf(page)).toBeUndefined()
  // Esc でも閉じる
  await addMenu(page)
  await pick(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  expect(await overlayOf(page)).toBeUndefined()
})

test('ハンドル: 辺の伸縮・中心の移動・回転・自由変形・Undo / Redo・数値入力が、地図の上の層と連動する。OK で GroundOverlay が入り、画像は同梱される', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  const dlg = dialog(page)
  await positionTab(page)
  const b0 = await box(page)
  expect(b0.rotation).toBe(0)
  expect(b0.east).toBeGreaterThan(b0.west)

  // 西の辺をドラッグ（東側は、ダイアログに隠れる）→ 西だけが動く（回転なしは、ほかの辺が、まったく動かない）
  const e = await center(page, 'overlay-edge', 3)
  await dragTo(page, e, { x: e.x - 60, y: e.y })
  const b1 = await box(page)
  expect(b1.west).toBeLessThan(b0.west)
  expect(b1.east).toBe(b0.east)
  expect(b1.north).toBe(b0.north)
  expect(b1.south).toBe(b0.south)

  // 中心をドラッグ → 全体が動く（大きさは変わらない）
  const c = await center(page, 'overlay-center')
  await dragTo(page, c, { x: c.x - 40, y: c.y + 30 })
  const b2 = await box(page)
  expect(b2.west).toBeLessThan(b1.west)
  expect(b2.south).toBeLessThan(b1.south)
  expect(b2.east - b2.west).toBeCloseTo(b1.east - b1.west, 5)
  expect(b2.north - b2.south).toBeCloseTo(b1.north - b1.south, 5)

  // 回転ハンドルを横へ → 回転が変わる
  const r = await center(page, 'overlay-rotate')
  const cc = await center(page, 'overlay-center')
  await dragTo(page, r, { x: cc.x + 120, y: cc.y - 60 })
  const b3 = await box(page)
  expect(Math.abs(b3.rotation)).toBeGreaterThan(5)

  // Undo → 回転が戻る。Redo → 回転が再び
  await dlg.getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(async () => (await box(page)).rotation).toBe(0)
  await dlg.getByRole('button', { name: 'やり直す' }).click()
  await expect.poll(async () => (await box(page)).rotation).toBeCloseTo(b3.rotation, 5)

  // 数値入力: 回転を 0 にして Enter → プレビューの輪郭の傾きが戻る。北を直すと、地図の上の層も動く
  await dlg.getByLabel('回転（度）', { exact: true }).fill('0')
  await dlg.getByLabel('回転（度）', { exact: true }).press('Enter')
  await expect.poll(async () => (await box(page)).rotation).toBe(0)
  const topBefore = (await center(page, 'overlay-edge', 2)).y
  await dlg.getByLabel('北（緯度）', { exact: true }).fill(String((await num(page, '北（緯度）')) + 0.002))
  await dlg.getByLabel('北（緯度）', { exact: true }).press('Enter')
  await page.waitForTimeout(800)
  expect((await center(page, 'overlay-edge', 2)).y, '北を増やすと、上辺が画面の上へ').toBeLessThan(topBefore - 5)

  // 自由変形: 隅を個別に動かすと 4 隅（quad）になる。「矩形に戻す」で矩形（box）へ
  await dlg.getByLabel('自由変形').check()
  await expect(page.getByTestId('overlay-edge')).toHaveCount(0) // 辺・回転のハンドルは、自由変形では出ない
  await expect(page.getByTestId('overlay-rotate')).toHaveCount(0)
  const k = await center(page, 'overlay-corner', 3) // 左上
  await dragTo(page, k, { x: k.x + 50, y: k.y + 40 })
  await expect(dlg.getByText('範囲の形式: 4 隅（gx:LatLonQuad）')).toBeVisible()
  await expect(dlg.getByLabel('左上の経度', { exact: true })).toBeVisible()
  await dlg.getByRole('button', { name: '矩形に戻す' }).click()
  await expect(dlg.getByText('範囲の形式: 矩形（LatLonBox）')).toBeVisible()

  // 自由変形で台形にして OK → gx:LatLonQuad で入る（4 隅）
  await dlg.getByLabel('自由変形').check()
  const k2 = await center(page, 'overlay-corner', 0) // 左下
  await dragTo(page, k2, { x: k2.x + 30, y: k2.y - 40 })
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(() => overlayOf(page), { timeout: 30_000 }).toBeTruthy()
  const o = await overlayOf(page)
  expect(o).toMatchObject({ kind: 'GroundOverlay', name: 'map', href: 'files/map.png' })
  expect(o.quad).toHaveLength(4)
  expect(o.box).toBeUndefined()
  const entry = await storeEntry(page)
  expect(entry.files, 'KMZ に同梱される').toEqual(['files/map.png'])
  expect(entry.resources).toEqual(['files/map.png'])
  // 層は閉じる
  await expect(page.getByTestId('overlay-preview')).toHaveCount(0)
})

test('コントロールポイント: 画像に点を打ち、地図の対応する場所をクリックすると、位置が自動で決まる。既知の配置を復元し、OK で入る', async ({ page }) => {
  test.setTimeout(300_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  const dlg = dialog(page)
  await positionTab(page)
  await dlg.getByRole('radio', { name: 'コントロールポイントで合わせる' }).click()
  const panel = page.getByTestId('overlay-image-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('overlay-edge')).toHaveCount(0) // ハンドルは、このモードでは出ない
  const view = page.getByTestId('overlay-image-view')
  const vb = (await view.boundingBox())!
  const natural = await panel.locator('img').evaluate((i: HTMLImageElement) => ({ w: i.naturalWidth, h: i.naturalHeight }))
  const ib = (await panel.locator('img').boundingBox())! // 表示中の画像（全体表示）
  // 画像上の点: 画像の (20%, 20%)・(80%, 20%)・(20%, 80%)
  const at = (fx: number, fy: number) => ({ x: ib.x + ib.width * fx, y: ib.y + ib.height * fy })
  // 地図上の対応する点（画面。パネル・ダイアログに掛からない所）: 横 200 px・縦 150 px の長方形
  const maps = [{ x: 560, y: 420 }, { x: 760, y: 420 }, { x: 560, y: 570 }]
  const imgPts = [at(0.2, 0.2), at(0.8, 0.2), at(0.2, 0.8)]
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(imgPts[i].x, imgPts[i].y)
    await expect(page.getByTestId('overlay-image-pin')).toHaveCount(i + 1)
    await expect(dlg.getByText('← 地図をクリックしてください')).toBeVisible()
    await page.mouse.click(maps[i].x, maps[i].y)
    await expect(dlg.getByText('← 地図をクリックしてください')).toHaveCount(0)
  }
  await expect(page.getByTestId('overlay-gcp-pin')).toHaveCount(3)
  await expect(dlg.getByTestId('overlay-fit-info')).toContainText('最大の誤差')
  await page.waitForTimeout(1500)
  // 復元した配置: 画像の幅 = 200 / 0.6、高さ = 150 / 0.6 → 左上 = (560 - 0.2 × 幅, 420 - 0.2 × 高さ)
  const W = 200 / 0.6
  const H = 150 / 0.6
  const expected = [
    { x: 560 - 0.2 * W, y: 420 - 0.2 * H }, // 左上
    { x: 560 - 0.2 * W + W, y: 420 - 0.2 * H }, // 右上
    { x: 560 - 0.2 * W + W, y: 420 - 0.2 * H + H }, // 右下
    { x: 560 - 0.2 * W, y: 420 - 0.2 * H + H }, // 左下
  ]
  const outline = await page.getByTestId('overlay-outline').getAttribute('points')
  const pts = outline!.split(' ').map((p) => p.split(',').map(Number)) // 左下・右下・右上・左上（4 隅の順）
  const got = [pts[3], pts[2], pts[1], pts[0]]
  const rect = (await page.locator('.map-area').boundingBox())!
  for (let i = 0; i < 4; i++) {
    expect(Math.abs(got[i][0] + rect.x - expected[i].x), `隅 ${i} の x`).toBeLessThan(4)
    expect(Math.abs(got[i][1] + rect.y - expected[i].y), `隅 ${i} の y`).toBeLessThan(4)
  }
  expect(vb.width).toBeGreaterThan(0)
  expect(natural.w).toBeGreaterThan(0)

  // 点の削除（一覧の ✕）で、2 組になると、範囲は据え置き・「あと 1 組」の案内
  await dlg.getByRole('button', { name: '点 3 を削除' }).click()
  await expect(page.getByTestId('overlay-gcp-pin')).toHaveCount(2)
  await expect(dlg.getByText('あと 1 組で、位置が決まります')).toBeVisible()
  // 戻して OK → ハンドルのモードに切り替え、そのまま確定
  await dlg.getByRole('radio', { name: 'ハンドルで合わせる' }).click()
  await expect(page.getByTestId('overlay-corner')).toHaveCount(4)
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(() => overlayOf(page), { timeout: 30_000 }).toBeTruthy()
  expect((await overlayOf(page)).href).toBe('files/map.png')
})

test('確定した GroundOverlay は、MapLibre・Navara・CesiumJS で描かれる。既存の GroundOverlay の「プロパティ」で位置を直せる（キャンセルでは変わらない）', async ({ page }) => {
  test.setTimeout(420_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  await expect.poll(() => overlayOf(page), { timeout: 30_000 }).toBeTruthy()
  await page.waitForTimeout(6000)
  // MapLibre: 画素（赤・青・緑）
  const ml = await countOverlayPixels(page)
  expect(ml.red, 'MapLibre の赤').toBeGreaterThan(500)
  expect(ml.blue, 'MapLibre の青').toBeGreaterThan(300)
  expect(ml.green, 'MapLibre の緑').toBeGreaterThan(100)

  // 既存の GroundOverlay の編集: ツリーの「プロパティ/情報を取得」で、同じダイアログ・同じ層が開く
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  const openProps = async () => {
    await page.locator('.kml-tree-label[title="map"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    await expect(dialog(page)).toContainText('イメージ オーバーレイの編集')
    await expect(page.getByTestId('overlay-preview')).toBeVisible()
  }
  const before = await overlayOf(page)
  await openProps()
  await positionTab(page)
  await dialog(page).getByLabel('回転（度）', { exact: true }).fill('25')
  await dialog(page).getByLabel('回転（度）', { exact: true }).press('Enter')
  await dialog(page).getByRole('button', { name: 'キャンセル' }).click()
  expect((await overlayOf(page)).box).toEqual(before.box) // キャンセルでは、変わらない
  await openProps()
  await dialog(page).getByLabel('名前', { exact: true }).fill('回した地図')
  await positionTab(page)
  await dialog(page).getByLabel('回転（度）', { exact: true }).fill('25')
  await dialog(page).getByLabel('回転（度）', { exact: true }).press('Enter')
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  await expect.poll(async () => (await overlayOf(page))?.name, { timeout: 30_000 }).toBe('回した地図')
  const after = await overlayOf(page)
  expect(after.box.rotation).toBe(25)
  expect(after.href, '画像は、そのまま（同梱の files/map.png）').toBe('files/map.png')
  expect(after.box.north).toBe(before.box.north)

  // Navara・CesiumJS でも、画像が描かれる（確定後の文書を、各エンジンが描く）
  await page.locator('.map-area').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
  for (const eng of [
    { id: '3d-navara', label: 'Navara 3D' },
    { id: '3d-cesium', label: 'CesiumJS' },
  ] as const) {
    // エンジンを切り替える（姿勢の引き継ぎは待たない。switchEngine は、MapLibre が表示中のときだけ使える）。直後に姿勢を指定する
    await page.getByText(eng.label, { exact: false }).first().click()
    await page.waitForTimeout(6000)
    await setPose(page, eng.id, { lng: 139.7, lat: 35.68, height: 6000, heading: 0, pitch: -90 })
    await expect
      .poll(async () => {
        const px = await countOverlayPixels(page)
        return px.red > 300 && px.blue > 100
      }, { timeout: 120_000, intervals: [4000], message: `${eng.label} で、画像が描かれる` })
      .toBe(true)
  }
})
