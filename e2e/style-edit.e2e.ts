import { expect, test } from './fixtures'

/**
 * Issue #17: 既存の地物の「プロパティ」で「スタイル」タブを開くと、既存の色などではなく、既定値が出た。
 * Google Earth Pro の KML は、共有スタイル（styleUrl → StyleMap の normal → Style）を使う（インラインの Style が無い）
 */
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<LookAt><longitude>139.77</longitude><latitude>35.74</latitude><range>20000</range></LookAt>
<Style id="sn"><IconStyle><color>ff0000ff</color><scale>1.7</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/airports.png</href></Icon></IconStyle><LineStyle><color>ff0b34fc</color><width>10</width></LineStyle><PolyStyle><color>ff00ffff</color><fill>1</fill><outline>1</outline></PolyStyle></Style>
<Style id="sh"><LineStyle><width>1</width></LineStyle></Style>
<StyleMap id="m"><Pair><key>normal</key><styleUrl>#sn</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#sh</styleUrl></Pair></StyleMap>
<Placemark><name>shared point</name><styleUrl>#m</styleUrl><Point><coordinates>139.70,35.70,0</coordinates></Point></Placemark>
<Placemark><name>shared line</name><styleUrl>#m</styleUrl><LineString><coordinates>139.70,35.70,0 139.75,35.72,0 139.80,35.70,0</coordinates></LineString></Placemark>
<Placemark><name>shared polygon</name><styleUrl>#m</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>139.72,35.76,0 139.78,35.76,0 139.78,35.80,0 139.72,35.80,0 139.72,35.76,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`

const dialog = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'プロパティ' })
const open = async (page: import('@playwright/test').Page, name: string) => {
  const caret = page.locator('.kml-entry > .kml-item .kml-tree-caret').first()
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click()
  await page.locator(`.kml-tree-label[title="${name}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
}
const storeStyle = (page: import('@playwright/test').Page, name: string) =>
  page.evaluate((n) => {
    const e = (window as any).__kmlEarthPro.debug['kml-store']().entries.find((x: any) => !x.parent && x.name === 'A')
    return (e.doc.root.children.find((c: any) => c.name === n) ?? {}).style ?? null
  }, name)

test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.waitForTimeout(3000)
  await page.evaluate((t) => {
    const dt = new DataTransfer()
    dt.items.add(new File([t], 'A.kml'))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, KML)
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(3000)
})

test('ポリゴン: 「スタイル」タブに、共有スタイルの塗りの色・輪郭線の色と幅が出る。開いて OK だけでは、スタイルを書き換えない', async ({ page }) => {
  await open(page, 'shared polygon')
  const dlg = dialog(page)
  await expect(dlg).toContainText('ポリゴンの編集')
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByLabel('塗りの色')).toHaveValue('#ffff00')
  await expect(dlg.getByLabel('線の色')).toHaveValue('#fc340b')
  await expect(dlg.getByLabel('線の幅')).toHaveValue('10')
  await dlg.getByRole('button', { name: 'OK' }).click()
  expect(await storeStyle(page, 'shared polygon'), 'スタイルを触っていないので、インラインの Style は付かない').toBeNull()
})

test('パス: 「スタイル」タブに、共有スタイルの線の色・幅が出る', async ({ page }) => {
  await open(page, 'shared line')
  const dlg = dialog(page)
  await expect(dlg).toContainText('パスの編集')
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByLabel('線の色')).toHaveValue('#fc340b')
  await expect(dlg.getByLabel('線の幅')).toHaveValue('10')
  await dlg.getByRole('button', { name: 'キャンセル' }).click()
})

test('目印: 「スタイル」タブに、共有スタイルのアイコンの色・拡大が出る。色を変えて OK すると、その値が書かれる', async ({ page }) => {
  await open(page, 'shared point')
  const dlg = dialog(page)
  await dlg.getByRole('tab', { name: 'スタイル' }).click()
  await expect(dlg.getByLabel('アイコンの色')).toHaveValue('#ff0000')
  await expect(dlg.getByLabel('アイコンの拡大縮小')).toHaveValue('1.7')
  await dlg.getByLabel('アイコンの拡大縮小').fill('2.5')
  await dlg.getByRole('button', { name: 'OK' }).click()
  await expect.poll(async () => (await storeStyle(page, 'shared point'))?.icon?.scale, { timeout: 30_000 }).toBe(2.5)
  const st = await storeStyle(page, 'shared point')
  expect(st.icon.color.hex, '触っていない項目（色）は、元の値のまま書かれる').toBe('#ff0000')
})
