import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, setPose, switchEngine } from './helpers'

/**
 * 高度モード（KML の altitudeMode 5 種）: 「追加 ▸ 目印・パス・ポリゴン」と既存 Placemark のプロパティの「高度」タブ。
 * UI（モードの選択・高度・extrude・tessellate の連動）・文書への反映・既存の値を保つこと・3 エンジンでの描画（高さのずれ）を確かめる
 */
const A = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.7671</longitude><latitude>35.6812</latitude><range>2500</range></LookAt>
<Folder><name>F</name><open>1</open>
<Placemark><name>a</name><Point><coordinates>139.7671,35.6812,10</coordinates></Point></Placemark>
<Placemark><name>route</name><LineString><tessellate>1</tessellate><coordinates>139.760,35.675,5 139.770,35.680,6 139.780,35.688,7</coordinates></LineString></Placemark>
</Folder></Document></kml>`

const dialog = (page: Page) => page.getByRole('dialog', { name: 'プロパティ' })
const geomOf = (page: Page, name: string) =>
  page.evaluate((n) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    const find = (f: any): any => (f.name === n && f.geometry ? f : (f.children ?? []).map(find).find(Boolean))
    const f = find(e.doc.root)
    return f ? (f.geometry as any) : null
  }, name)
const addMenu = async (page: Page, item: string) => {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
const openProps = async (page: Page, name: string) => {
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  await page.locator(`.kml-tree-label[title="${name}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
}
const clickMap = async (page: Page, x: number, y: number) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.up()
}
const tab = (page: Page) => dialog(page).getByRole('tab', { name: '高度' })

test.describe('UI・文書への反映（MapLibre）', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    await dropText(page, 'A.kml', A)
    await page.waitForTimeout(3500)
  })

  test('追加 ▸ 目印: 5 種のモードを選べ、clamp 系では高度・extrude が無効。OK で文書に入る', async ({ page }) => {
    await addMenu(page, '目印')
    const dlg = dialog(page)
    await dlg.getByLabel('名前').fill('高い目印')
    await tab(page).click()
    const mode = dlg.getByLabel('高度モード')
    await expect(mode.locator('option')).toHaveText(['地表に固定', '地表からの高さ', '絶対高度', '海底に固定', '海底からの高さ'])
    // 既定は地表に固定: 高度・extrude は無効（グレー）
    await expect(mode).toHaveValue('clampToGround')
    await expect(dlg.getByLabel('高度（m）')).toBeDisabled()
    await expect(dlg.getByLabel('地面に接続')).toBeDisabled()
    await expect(dlg.getByTestId('seafloor-note')).toHaveCount(0)
    // 海底に固定も clamp 系
    await mode.selectOption('clampToSeaFloor')
    await expect(dlg.getByLabel('高度（m）')).toBeDisabled()
    await expect(dlg.getByTestId('seafloor-note')).toBeVisible()
    // 地表からの高さ: 有効になる
    await mode.selectOption('relativeToGround')
    await expect(dlg.getByLabel('高度（m）')).toBeEnabled()
    await expect(dlg.getByLabel('地面に接続')).toBeEnabled()
    await dlg.getByLabel('高度（m）').fill('300')
    await dlg.getByLabel('地面に接続').check()
    // clamp 系に戻すと extrude は外れる
    await mode.selectOption('clampToGround')
    await expect(dlg.getByLabel('地面に接続')).not.toBeChecked()
    await mode.selectOption('relativeToSeaFloor')
    await expect(dlg.getByLabel('高度（m）')).toHaveValue('300')
    await dlg.getByLabel('地面に接続').check()
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect(dlg).toBeHidden()
    await expect.poll(() => geomOf(page, '高い目印'), { timeout: 30_000 }).not.toBeNull()
    const g = await geomOf(page, '高い目印')
    expect(g).toMatchObject({ type: 'Point', altitudeMode: 'relativeToSeaFloor', extrude: true })
    expect(g.coordinates[2]).toBe(300)
  })

  test('追加 ▸ パス: モードで tessellate が連動し、全点に同じ高度が入る', async ({ page }) => {
    await addMenu(page, 'パス')
    const dlg = dialog(page)
    await dlg.getByLabel('名前', { exact: true }).fill('空のパス')
    await clickMap(page, 520, 500)
    await clickMap(page, 650, 520)
    await clickMap(page, 700, 600)
    await tab(page).click()
    // 既定: 地表に固定・tessellate ON（有効）
    await expect(dlg.getByLabel('高度モード')).toHaveValue('clampToGround')
    await expect(dlg.getByLabel('地表に沿わせる')).toBeChecked()
    await expect(dlg.getByLabel('地表に沿わせる')).toBeEnabled()
    // 絶対高度: tessellate は外れて無効、extrude が有効
    await dlg.getByLabel('高度モード').selectOption('absolute')
    await expect(dlg.getByLabel('地表に沿わせる')).not.toBeChecked()
    await expect(dlg.getByLabel('地表に沿わせる')).toBeDisabled()
    await expect(dlg.getByLabel('地面に接続')).toBeEnabled()
    await dlg.getByLabel('高度（m）').fill('1200')
    await dlg.getByLabel('地面に接続').check()
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect.poll(() => geomOf(page, '空のパス'), { timeout: 30_000 }).not.toBeNull()
    const g = await geomOf(page, '空のパス')
    expect(g).toMatchObject({ type: 'LineString', altitudeMode: 'absolute', extrude: true, tessellate: false })
    expect(g.coordinates).toHaveLength(3)
    expect(g.coordinates.every((c: number[]) => c[2] === 1200)).toBe(true)
  })

  test('追加 ▸ ポリゴン: 海底からの高さ + extrude で、閉じた外周の全点に高度が入る', async ({ page }) => {
    await addMenu(page, 'ポリゴン')
    const dlg = dialog(page)
    await dlg.getByLabel('名前', { exact: true }).fill('空のポリゴン')
    await clickMap(page, 520, 500)
    await clickMap(page, 650, 520)
    await clickMap(page, 700, 600)
    await tab(page).click()
    await dlg.getByLabel('高度モード').selectOption('relativeToSeaFloor')
    await dlg.getByLabel('高度（m）').fill('80')
    await dlg.getByLabel('地面に接続').check()
    await expect(dlg.getByTestId('seafloor-note')).toBeVisible()
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect.poll(() => geomOf(page, '空のポリゴン'), { timeout: 30_000 }).not.toBeNull()
    const g = await geomOf(page, '空のポリゴン')
    expect(g).toMatchObject({ type: 'Polygon', altitudeMode: 'relativeToSeaFloor', extrude: true, tessellate: false })
    expect(g.outer).toHaveLength(4)
    expect(g.outer.every((c: number[]) => c[2] === 80)).toBe(true)
  })

  test('既存の Point・LineString のプロパティ: 開いたときの値が出る。触らなければ保たれ、変えれば反映される', async ({ page }) => {
    const dlg = dialog(page)
    // Point（高度 10・clampToGround）: 何も触らずに OK → ジオメトリは同じ
    const before = await geomOf(page, 'a')
    await openProps(page, 'a')
    await tab(page).click()
    await expect(dlg.getByLabel('高度モード')).toHaveValue('clampToGround')
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect(dlg).toBeHidden()
    expect(await geomOf(page, 'a')).toEqual(before)
    // 変える: 絶対高度 500・extrude
    await openProps(page, 'a')
    await tab(page).click()
    await dlg.getByLabel('高度モード').selectOption('absolute')
    await expect(dlg.getByLabel('高度（m）')).toHaveValue('10')
    await dlg.getByLabel('高度（m）').fill('500')
    await dlg.getByLabel('地面に接続').check()
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect.poll(async () => (await geomOf(page, 'a')).altitudeMode, { timeout: 30_000 }).toBe('absolute')
    expect(await geomOf(page, 'a')).toMatchObject({ extrude: true, coordinates: [139.7671, 35.6812, 500] })

    // LineString（高度は点ごとに違う 5, 6, 7）: 「点ごとに異なる」。モードだけ変えて OK → 各点の高度は保たれる
    await openProps(page, 'route')
    await tab(page).click()
    await expect(dlg.getByLabel('高度（m）')).toHaveAttribute('placeholder', '（点ごとに異なる）')
    await dlg.getByLabel('高度モード').selectOption('relativeToGround')
    await expect(dlg.getByLabel('地表に沿わせる')).toBeDisabled()
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect.poll(async () => (await geomOf(page, 'route')).altitudeMode, { timeout: 30_000 }).toBe('relativeToGround')
    const r = await geomOf(page, 'route')
    expect(r.coordinates.map((c: number[]) => c[2])).toEqual([5, 6, 7])
    expect(r.tessellate).toBe(false)
    // もう一度開いて、高度を入力 → 全点を上書き。キャンセルなら変わらない
    await openProps(page, 'route')
    await tab(page).click()
    await dlg.getByLabel('高度（m）').fill('40')
    await dlg.getByRole('button', { name: 'キャンセル' }).click()
    expect((await geomOf(page, 'route')).coordinates.map((c: number[]) => c[2])).toEqual([5, 6, 7])
    await openProps(page, 'route')
    await tab(page).click()
    await dlg.getByLabel('高度（m）').fill('40')
    await dlg.getByRole('button', { name: 'OK' }).click()
    await expect.poll(async () => (await geomOf(page, 'route')).coordinates.map((c: number[]) => c[2]), { timeout: 30_000 }).toEqual([40, 40, 40])
  })
})

// ---- 描画: 高度モードで、高さが変わる（3D エンジン）。海底系は、対応する地表系と同じ高さ ----
const POLY = (i: number, mode: string, gx: boolean) => {
  const lng = 139.70 + i * 0.03
  const m = gx ? `<gx:altitudeMode>${mode}</gx:altitudeMode>` : `<altitudeMode>${mode}</altitudeMode>`
  return `<Placemark><name>p${i}</name><Style><PolyStyle><color>ff0000ff</color></PolyStyle></Style><Polygon>${m}<outerBoundaryIs><LinearRing><coordinates>${lng},35.68,1500 ${lng + 0.02},35.68,1500 ${lng + 0.02},35.70,1500 ${lng},35.70,1500 ${lng},35.68,1500</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
}
const MODES: [string, boolean][] = [['clampToGround', false], ['relativeToGround', false], ['relativeToSeaFloor', true], ['clampToSeaFloor', true]]
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>H</name><LookAt><longitude>139.745</longitude><latitude>35.69</latitude><range>12000</range></LookAt>${MODES.map(([m, gx], i) => POLY(i, m, gx)).join('')}</Document></kml>`

/** 4 つの面（地表に固定・地表からの高さ・海底からの高さ・海底に固定）の、赤い画素の重心の y（画面の上ほど小さい）。画素が少ない（描かれていない）面は null */
async function measureYs(page: Page, id: string): Promise<(number | null)[]> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([shot, id]) => {
      const a = (window as any).__kmlEarthPro.camera.getState().access[id as string]
      const rect = document.querySelector('.map-area')!.getBoundingClientRect()
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const k = img.width / window.innerWidth
      const d = g.getImageData(Math.round(rect.left * k), Math.round(rect.top * k), Math.round(rect.width * k), Math.round(rect.height * k)).data
      const w = Math.round(rect.width * k)
      const xs = [0, 1, 2, 3].map((i) => a.project(139.71 + i * 0.03, 35.69, 40)?.[0] as number)
      return xs.map((x) => {
        let sum = 0
        let n = 0
        for (let py = 0; py < Math.round(rect.height * k); py++)
          for (let px = Math.max(0, Math.round((x - 40) * k)); px < Math.min(w, Math.round((x + 40) * k)); px++) {
            const o = (py * w + px) * 4
            if (d[o] > 170 && d[o + 1] < 120 && d[o + 2] < 120) {
              sum += py / k
              n++
            }
          }
        return n > 50 ? sum / n : null
      })
    },
    [shot, id] as const,
  )
}

/**
 * 面の描画を確かめる。Navara は、標高タイル（terrain.reearth.land）が届くまで地球の表面を描かず、地表に貼る面（draped）も出ない
 * （浮かせた面だけが宙に出る）。標高タイルの応答が遅い時間帯に、固定の待ち（8 秒）では足りず、地表に貼る面の画素が 0 になって失敗していた。
 * そこで、4 つの面がそろって描かれるまで待つ（最大 120 秒）
 */
async function ysWhenDrawn(page: Page, id: string): Promise<(number | null)[]> {
  let ys: (number | null)[] = []
  await expect
    .poll(async () => ((ys = await measureYs(page, id)), ys.every((y) => y !== null)), { timeout: 120_000, intervals: [3000], message: '4 つの面がそろって描かれる' })
    .toBe(true)
  return ys
}

function checkHeights(ys: (number | null)[]) {
  const [clamp, rel, seaRel, seaClamp] = ys as number[]
  // 浮いた面は、画面の上にずれる
  expect(clamp - rel).toBeGreaterThan(25)
  // 海底系は、対応する地表系と同じ高さ
  expect(Math.abs(seaRel - rel)).toBeLessThan(8)
  expect(Math.abs(seaClamp - clamp)).toBeLessThan(8)
}

for (const eng of [
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const) {
  test(`${eng.label}: 地表に固定は高さ 1500 m を無視し、地表からの高さ・海底からの高さは 1500 m 浮く。海底系は地表系と同じ高さ`, async ({ page }) => {
    test.setTimeout(300_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    await switchEngine(page, eng.id, eng.label, 2000)
    await dropText(page, 'H.kml', KML)
    await page.waitForTimeout(12_000)
    await setPose(page, eng.id, { lng: 139.745, lat: 35.62, height: 9000, heading: 0, pitch: -35 })
    await page.waitForTimeout(4000)
    checkHeights(await ysWhenDrawn(page, eng.id))
  })
}

// 標高タイルの応答が遅い（1 件 6 秒）と、Navara は、届くまで地球の表面を描かない。固定の待ちでは足りないことを、再現して確かめる
test('Navara 3D: 標高タイルの応答が遅くても、届けば、地表に貼る面も描かれ、高さの関係が保たれる', async ({ page }) => {
  test.setTimeout(300_000)
  await page.route(/terrain\.reearth\.land/, async (r) => {
    await new Promise((x) => setTimeout(x, 6000))
    await r.continue()
  })
  await page.goto('/')
  await page.waitForTimeout(3000)
  await switchEngine(page, '3d-navara', 'Navara 3D', 2000)
  await dropText(page, 'H.kml', KML)
  await page.waitForTimeout(12_000)
  await setPose(page, '3d-navara', { lng: 139.745, lat: 35.62, height: 9000, heading: 0, pitch: -35 })
  await page.waitForTimeout(3000)
  // 届くまでは、地表に貼る面（1・4 番目）は描かれず、浮かせた面（2・3 番目）だけが描かれる状態になりうる。届けば、4 つがそろう
  checkHeights(await ysWhenDrawn(page, '3d-navara'))
})
