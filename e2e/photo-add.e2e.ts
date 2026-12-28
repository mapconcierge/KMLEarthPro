import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dropText, setPose } from './helpers'

/**
 * 「追加 ▸ フォト オーバーレイ」（PhotoOverlay の作成ツール）: 写真を選び、地図の上の ◎（写真の位置）・📷（撮影位置）・向き・視野の端のハンドルと、
 * ダイアログの数値で、位置・視点・視野を決める。OK で、位置 Point・視点 Camera・視体積 ViewVolume つきの PhotoOverlay が、写真を同梱して入る。
 * 確定したあと、マーカーをクリックすると、ビューアーが開く（作成から表示までの一連）
 */
const PNG = Buffer.from(readFileSync('fixtures/kml/valid/13-groundoverlay.kml', 'utf8').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)![1], 'base64') // 64 × 32
const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7</longitude><latitude>35.7</latitude><range>1500</range></LookAt></Document></kml>`

const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const draftOf = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).__kmlEarthPro.debug['photo-draft']())))
const photoOf = (page: Page) =>
  page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')?.doc.root.children.find((c: any) => c.kind === 'PhotoOverlay'))
const storeEntry = (page: Page) =>
  page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    return { files: Object.keys(e.files ?? {}), id: e.id }
  })

async function open(page: Page) {
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'A.kml', A)
  await page.waitForTimeout(3000)
}
const addMenu = async (page: Page) => {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'フォト オーバーレイ', exact: true }).click()
}
const pick = async (page: Page, name = 'view.png') => {
  await dialog(page).getByTestId('photo-file').setInputFiles({ name, mimeType: 'image/png', buffer: PNG })
  await expect(dialog(page).getByTestId('photo-image-info')).toContainText('64 × 32 px', { timeout: 15_000 })
}
const center = async (page: Page, id: string) => {
  const b = (await page.getByTestId(id).boundingBox())!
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
const viewTab = (page: Page) => dialog(page).getByRole('tab', { name: '視点と視野' }).click()
const num = async (page: Page, label: string) => Number(await dialog(page).getByLabel(label, { exact: true }).inputValue())
const tan = (d: number) => Math.tan((d * Math.PI) / 180)

test('追加 ▸ フォト オーバーレイ: 写真を選ぶまで OK は無効。選ぶと、名前がファイル名になり、地図の上に ◎・📷・扇形が出る。キャンセル・Esc で何も増えない', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await addMenu(page)
  const dlg = dialog(page)
  await expect(dlg).toContainText('新しいフォト オーバーレイ')
  await expect(dlg.getByLabel('名前')).toHaveValue('無題 - フォト オーバーレイ')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeDisabled()
  await expect(dlg.getByText('OK には、写真の選択が必要です')).toBeVisible()
  await expect(page.getByTestId('photo-point')).toBeVisible()
  await expect(page.getByTestId('photo-camera')).toBeVisible()
  await expect(page.getByTestId('photo-wedge')).toBeAttached()
  await pick(page)
  await expect(dlg.getByLabel('名前')).toHaveValue('view')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeEnabled()
  // 視体積は、写真の縦横比（64 × 32 = 2）になる
  const g = (await draftOf(page)).geo
  expect((tan(g.volume.rightFov) - tan(g.volume.leftFov)) / (tan(g.volume.topFov) - tan(g.volume.bottomFov))).toBeCloseTo(2, 6)
  // プレビュー（ビューアー）
  await dlg.getByRole('button', { name: 'プレビュー' }).click()
  await expect(page.getByTestId('photo-viewer')).toBeVisible()
  await dlg.getByRole('button', { name: 'プレビューを閉じる' }).click()
  await expect(page.getByTestId('photo-viewer')).toHaveCount(0)
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.getByTestId('photo-point')).toHaveCount(0)
  expect(await photoOf(page)).toBeUndefined()
  await addMenu(page)
  await pick(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  expect(await photoOf(page)).toBeUndefined()
})

test('ハンドル: 撮影位置・向き・視野の端・写真の位置をドラッグすると、数値が連動する。縦横比を保つ。Undo / Redo。地図クリックで写真の位置を置く', async ({ page }) => {
  test.setTimeout(240_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  await page.waitForTimeout(1500)
  const g0 = (await draftOf(page)).geo

  // 撮影位置（📷）を、右上へ → 経度が増え、緯度が増える
  const cam = await center(page, 'photo-camera')
  await dragTo(page, cam, { x: cam.x + 50, y: cam.y - 60 })
  const g1 = (await draftOf(page)).geo
  expect(g1.camera.lng).toBeGreaterThan(g0.camera.lng)
  expect(g1.camera.lat).toBeGreaterThan(g0.camera.lat)
  expect(g1.point).toEqual(g0.point) // 写真の位置は動かない

  // 左の視野の端を、外（左）へ → 左の視野が広がり、右は変わらず、上下が、写真の縦横比（2）を保つように変わる（向き = 北のとき、扇形は上向き）
  const g2 = (await draftOf(page)).geo
  const left = await center(page, 'photo-fov-left')
  await dragTo(page, left, { x: left.x - 60, y: left.y })
  const g3a = (await draftOf(page)).geo
  expect(g3a.volume.leftFov).toBeLessThan(g2.volume.leftFov)
  expect(g3a.volume.rightFov).toBe(g2.volume.rightFov)
  expect((tan(g3a.volume.rightFov) - tan(g3a.volume.leftFov)) / (tan(g3a.volume.topFov) - tan(g3a.volume.bottomFov)), '縦横比を保つ').toBeCloseTo(2, 5)

  // 向きのハンドルを、撮影位置の真右へ → heading ≒ 90
  const cam1 = await center(page, 'photo-camera')
  const head = await center(page, 'photo-heading')
  expect(Math.hypot(head.x - cam1.x, head.y - cam1.y)).toBeGreaterThan(40)
  await dragTo(page, head, { x: cam1.x + 150, y: cam1.y })
  const g3 = (await draftOf(page)).geo
  expect(g3.camera.heading, '真右 = 東').toBeGreaterThan(80)
  expect(g3.camera.heading).toBeLessThan(100)

  // 写真の位置（◎）を動かす → point が変わり、視点は変わらない
  const pin = await center(page, 'photo-point')
  await dragTo(page, pin, { x: pin.x - 40, y: pin.y - 30 })
  const g4 = (await draftOf(page)).geo
  expect(g4.point.lng).toBeLessThan(g3.point.lng)
  expect(g4.point.lat).toBeGreaterThan(g3.point.lat)
  expect(g4.camera).toEqual(g3.camera)

  // 数値欄が連動する
  await viewTab(page)
  expect(await num(page, '写真の経度')).toBeCloseTo(g4.point.lng, 6)
  expect(await num(page, '向き（度。北 = 0・時計回り）')).toBeCloseTo(g4.camera.heading, 4)
  expect(await num(page, '左の視野（度）')).toBeCloseTo(g4.volume.leftFov, 4)

  // 数値の入力 → 層が動く（向きを 0 にする）
  await dialog(page).getByLabel('向き（度。北 = 0・時計回り）', { exact: true }).fill('0')
  await dialog(page).getByLabel('向き（度。北 = 0・時計回り）', { exact: true }).press('Enter')
  await expect.poll(async () => (await draftOf(page)).geo.camera.heading).toBe(0)

  // Undo → 向きが戻る。Redo → 0 に
  await dialog(page).getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(async () => (await draftOf(page)).geo.camera.heading).toBeCloseTo(g4.camera.heading, 4)
  await dialog(page).getByRole('button', { name: 'やり直す' }).click()
  await expect.poll(async () => (await draftOf(page)).geo.camera.heading).toBe(0)

  // 地図のクリックで、写真の位置を置く
  const before = (await draftOf(page)).geo.point
  await page.mouse.click(420, 300)
  await expect.poll(async () => (await draftOf(page)).geo.point.lng, { timeout: 10_000 }).not.toBeCloseTo(before.lng, 5)

  // 「写真の位置に向ける」: heading が、視点から写真の位置への方位に
  await dialog(page).getByRole('button', { name: '写真の位置に向ける' }).click()
  const g5 = (await draftOf(page)).geo
  const e = (g5.point.lng - g5.camera.lng) * Math.cos((g5.point.lat * Math.PI) / 180)
  const n = g5.point.lat - g5.camera.lat
  const want = ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360
  expect(Math.abs(g5.camera.heading - want)).toBeLessThan(0.5)
})

test('OK で PhotoOverlay が入る（写真は KMZ に同梱・位置 Point・視点 Camera・視体積）。マーカーをクリックすると、ビューアーが開く', async ({ page }) => {
  test.setTimeout(240_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  const dlg = dialog(page)
  await dlg.getByLabel('名前').fill('駅前の写真')
  await dlg.getByLabel('説明').fill('テスト用')
  await viewTab(page)
  await dlg.getByLabel('地表からの高さ（m）', { exact: true }).fill('30')
  await dlg.getByLabel('地表からの高さ（m）', { exact: true }).press('Enter')
  const geo = (await draftOf(page)).geo
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.getByTestId('photo-point')).toHaveCount(0) // 層は閉じる
  await expect.poll(() => photoOf(page), { timeout: 30_000 }).toBeTruthy()
  const p = await photoOf(page)
  expect(p).toMatchObject({ kind: 'PhotoOverlay', name: '駅前の写真', description: 'テスト用', href: 'files/view.png', shape: 'rectangle' })
  expect(p.view).toMatchObject({ kind: 'Camera', altitude: 30, altitudeMode: 'relativeToGround', tilt: 90, longitude: geo.camera.lng, latitude: geo.camera.lat })
  expect(p.point.coordinates.slice(0, 2)).toEqual([geo.point.lng, geo.point.lat])
  expect(p.viewVolume).toEqual(geo.volume)
  expect((await storeEntry(page)).files, 'KMZ に同梱').toEqual(['files/view.png'])
  // マーカーをクリック → ビューアー（写真は、同梱の画像）
  await setPose(page, '2d-maplibre', { lng: geo.point.lng, lat: geo.point.lat, height: 2500, heading: 0, pitch: -90, roll: 0 })
  await page.waitForTimeout(4000)
  const xy = await page.evaluate(([lng, lat]) => {
    const a = (window as any).__kmlEarthPro.camera.getState().access['2d-maplibre']
    const r = document.querySelector('.map-area')!.getBoundingClientRect()
    const q = a.project(lng, lat, 0)
    return { x: r.left + q[0], y: r.top + q[1] }
  }, [geo.point.lng, geo.point.lat])
  await page.mouse.click(xy.x, xy.y)
  await expect(page.getByTestId('photo-viewer')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => page.getByTestId('photo-image').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64)
})

test('形状を球にすると、視点は写真の位置になり、視野のハンドルは出ない。OK のあと、全周写真のビューアーで見回せる。パネルのフォルダでは、新しいレイヤーになる', async ({ page }) => {
  test.setTimeout(240_000)
  await open(page)
  await addMenu(page)
  await pick(page)
  const dlg = dialog(page)
  await viewTab(page)
  await dlg.getByLabel('形状').selectOption('sphere')
  await expect(page.getByTestId('photo-camera')).toHaveCount(0)
  await expect(page.getByTestId('photo-fov-left')).toHaveCount(0)
  await expect(page.getByTestId('photo-heading')).toBeVisible()
  const g = (await draftOf(page)).geo
  expect(g.shape).toBe('sphere')
  expect(g.camera.lng).toBe(g.point.lng)
  expect(g.volume).toMatchObject({ leftFov: -180, rightFov: 180, bottomFov: -90, topFov: 90 })
  // 向きの丸を、右へ → heading ≒ 90（最初に見る向き）
  const pin = await center(page, 'photo-point')
  const head = await center(page, 'photo-heading')
  await dragTo(page, head, { x: pin.x + 150, y: pin.y })
  const h = (await draftOf(page)).geo.camera.heading
  expect(h).toBeGreaterThan(80)
  expect(h).toBeLessThan(100)
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect.poll(() => photoOf(page), { timeout: 30_000 }).toBeTruthy()
  const p = await photoOf(page)
  expect(p.shape).toBe('sphere')
  expect(p.viewVolume).toMatchObject({ leftFov: -180, rightFov: 180 })
  // 選ぶ → 全周写真のビューア（球）
  await page.evaluate(() => {
    const s = (window as any).__kmlEarthPro.debug['kml-store']()
    const e = s.entries.find((x: any) => !x.parent && x.name === 'A')
    s.select({ id: e.id, path: [0] })
  })
  await expect(page.getByTestId('photo-viewer')).toHaveAttribute('data-shape', 'sphere')
  await expect(page.getByTestId('photo-pano')).toBeVisible()
  await page.keyboard.press('Escape')
})

test('「保留」フォルダの「追加」にも、フォト オーバーレイがある。新しい KML レイヤーとして入る', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  // 保留フォルダの右クリック → 追加 ▸ フォト オーバーレイ
  await page.locator('.folder', { has: page.locator('.folder-header', { hasText: '保留' }) }).first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'フォト オーバーレイ', exact: true }).click()
  await pick(page, 'pending.png')
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(page.locator('.kml-entry')).toHaveCount(1, { timeout: 20_000 })
  const added = await page.evaluate(() => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries[0]
    return { name: e.name, kind: e.doc.root.children[0].kind, href: e.doc.root.children[0].href, files: Object.keys(e.files ?? {}) }
  })
  expect(added).toMatchObject({ name: 'pending', kind: 'PhotoOverlay', href: 'files/pending.png', files: ['files/pending.png'] })
})

test('既存の PhotoOverlay を「プロパティ」で編集できる（同じダイアログ・同じ層）。キャンセルでは変わらない。OK で、名前・向き・視野が変わり、ほかは保たれる', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await dropText(page, 'photos.kml', readFileSync('fixtures/kml/valid/15-photooverlay.kml', 'utf8'))
  await page.waitForTimeout(3000)
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  const photo = () => page.evaluate(() => (window as any).__kmlEarthPro.debug['kml-store']().entries[0].doc.root.children[0])
  const openProps = async () => {
    await page.locator('.kml-tree-label[title="rectangle photo"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    await expect(dialog(page)).toContainText('フォト オーバーレイの編集')
  }
  const before = await photo()
  expect(before.view).toMatchObject({ heading: 30, altitude: 40 })

  await openProps()
  const dlg = dialog(page)
  await expect(dlg.getByLabel('名前')).toHaveValue('rectangle photo')
  await expect(dlg.getByTestId('photo-image-info')).toContainText('64 × 32 px')
  await expect(dlg.getByRole('button', { name: 'OK' })).toBeEnabled() // 既存の写真があるので、選び直さなくてよい
  await expect(page.getByTestId('photo-point')).toBeVisible()
  await expect(page.getByTestId('photo-camera')).toBeVisible()
  const g = (await draftOf(page)).geo
  expect(g.camera).toMatchObject({ heading: 30, altitude: 40, tilt: 90 })
  expect(g.point).toEqual({ lng: 139.701, lat: 35.691 })
  // 変えてキャンセル → 文書は変わらない
  await dlg.getByLabel('名前').fill('捨てる')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
  await expect(dlg).toBeHidden()
  expect(await photo()).toEqual(before)

  // 名前・向き・左の視野を変えて OK
  await openProps()
  await dlg.getByLabel('名前').fill('編集した写真')
  await viewTab(page)
  await dlg.getByLabel('向き（度。北 = 0・時計回り）', { exact: true }).fill('100')
  await dlg.getByLabel('向き（度。北 = 0・時計回り）', { exact: true }).press('Enter')
  await dlg.getByLabel('左の視野（度）', { exact: true }).fill('-35')
  await dlg.getByLabel('左の視野（度）', { exact: true }).press('Enter')
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect(dlg).toBeHidden()
  await expect.poll(async () => (await photo()).name, { timeout: 30_000 }).toBe('編集した写真')
  const after = await photo()
  expect(after.view).toMatchObject({ kind: 'Camera', heading: 100, altitude: 40, altitudeMode: 'relativeToGround' })
  expect(after.viewVolume.leftFov).toBe(-35)
  expect(after.viewVolume.rightFov).toBe(30)
  expect(after.href, '写真は、そのまま').toBe(before.href)
  expect(after.point.coordinates).toEqual(before.point.coordinates)
  expect(after.shape).toBe('rectangle')
  expect(after.style).toEqual(before.style)
})
