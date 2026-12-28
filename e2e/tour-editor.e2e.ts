import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, poseOf, setPose } from './helpers'

/** ツアーのエディタ: 追加 ▸ ツアー → 視点の取り込み → 試し再生 → OK → 再生。既存のツアーの編集、音声の同梱 */
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>
<Placemark><name>p</name><Point><coordinates>139.76,35.68</coordinates></Point></Placemark></Document></kml>`

const editor = (page: Page) => page.locator('.tour-editor')
const player = (page: Page) => page.getByRole('group', { name: 'ツアー' })
const tree = (page: Page) => page.getByRole('button', { name: /テストの旅/ })

async function open(page: Page, engine = ENGINES[0] as (typeof ENGINES)[number]) {
  await page.goto('./')
  await page.getByRole('button', { name: new RegExp(engine.label) }).click()
  await page.waitForFunction((e) => (window as any).__kmlEarthPro?.camera.getState().access[e]?.get(), engine.id, { timeout: 90_000 })
  await dropText(page, 'd.kml', KML)
  await page.waitForTimeout(3000)
}

/** 真下を見る姿勢にする（注視点がカメラの真下になる） */
const look = async (page: Page, engine: string, lng: number, lat: number) => {
  await setPose(page, engine, { lng, lat, height: 3000, heading: 0, pitch: -90, roll: 0 })
  await page.waitForTimeout(1500)
}
const at = async (page: Page, engine: string, lng: number, lat: number) => {
  await expect
    .poll(async () => {
      const p = (await poseOf(page, engine))!
      return Math.max(Math.abs(p.lng - lng), Math.abs(p.lat - lat))
    }, { timeout: 30_000 })
    .toBeLessThan(0.001)
}

/** レイヤーの中身（地物の一覧）を開く */
const expand = (page: Page) => page.locator('.kml-tree-caret').first().click()

async function addTour(page: Page) {
  await page.locator('.kml-name').first().click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'ツアー', exact: true }).click()
  await expect(editor(page)).toBeVisible()
}

for (const engine of ENGINES) {
  test(`${engine.label}: 視点を取り込んでツアーを作り、試し再生して、保存したツアーを再生する`, async ({ page }, info) => {
    await open(page, engine)
    await addTour(page)
    await editor(page).getByLabel('名前').fill('テストの旅')
    for (const [i, [lng, lat]] of [[139.76, 35.68], [139.8, 35.7]].entries()) {
      await look(page, engine.id, lng, lat)
      await editor(page).getByRole('button', { name: '＋視点' }).click()
      await expect(editor(page).locator('.tour-editor-list li')).toHaveCount(i + 1)
      await editor(page).getByLabel('時間（秒）').fill('1')
    }
    expect(Number(await editor(page).getByLabel('経度').inputValue())).toBeCloseTo(139.8, 2)
    await page.screenshot({ path: info.outputPath('editor.png') })

    await look(page, engine.id, 139.7, 35.6)
    await editor(page).getByRole('button', { name: '▶ 試し再生' }).click()
    await expect(player(page).locator('output')).toHaveText('0:02 / 0:02', { timeout: 60_000 })
    await at(page, engine.id, 139.8, 35.7)
    // エディタを操作しても、試し再生は一時停止にならない。「この視点へ移動」で、選んだ視点へ移る
    await editor(page).locator('.tour-editor-item').first().click()
    await editor(page).getByRole('button', { name: 'この視点へ移動' }).click()
    await at(page, engine.id, 139.76, 35.68)

    await editor(page).getByRole('button', { name: 'OK' }).click()
    await expect(editor(page)).toHaveCount(0)
    await expect(player(page)).toHaveCount(0)
    await expand(page)
    await look(page, engine.id, 139.7, 35.6)
    await tree(page).click()
    await at(page, engine.id, 139.8, 35.7)
  })
}

test('既存のツアーの編集: 追加・並べ替え・削除は OK で反映し、キャンセルでは変わらない', async ({ page }) => {
  await open(page)
  await addTour(page)
  await editor(page).getByLabel('名前').fill('テストの旅')
  const add = async (name: string) => editor(page).getByRole('button', { name, exact: true }).click()
  await add('＋待ち')
  await add('＋一時停止')
  await editor(page).getByRole('button', { name: 'OK' }).click()
  await expand(page)

  const items = editor(page).locator('.tour-editor-item')
  const edit = async () => {
    await tree(page).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    await expect(editor(page)).toBeVisible()
  }
  await edit()
  await expect(items).toHaveText(['待ち 2 秒', '一時停止 '])
  await add('＋更新')
  const xml = editor(page).getByLabel('変更内容（Change・Create・Delete の XML）')
  await xml.fill('<Change>')
  await expect(editor(page).getByRole('alert')).toContainText('構文')
  await expect(editor(page).getByRole('button', { name: 'OK' })).toBeDisabled()
  await xml.fill('<Change><Placemark targetId="p"><visibility>0</visibility></Placemark></Change>')
  await editor(page).getByRole('button', { name: '2 番目を削除' }).click()
  await editor(page).getByRole('button', { name: '2 番目を上へ' }).click()
  await editor(page).getByRole('button', { name: 'キャンセル' }).click()
  await edit()
  await expect(items).toHaveText(['待ち 2 秒', '一時停止 '])

  await editor(page).getByRole('button', { name: '2 番目を上へ' }).click()
  await add('＋更新')
  await editor(page).getByRole('button', { name: 'OK' }).click()
  await edit()
  await expect(items).toHaveText(['一時停止 ', '待ち 2 秒', '更新 0 秒'])
})

test('ExtendedData を持つツアーは、「拡張データ」タブで値を編集できる', async ({ page }) => {
  await open(page)
  await dropText(page, 'x.kml', `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>x</name>
<gx:Tour><name>データのツアー</name><ExtendedData><Data name="memo"><value>old</value></Data></ExtendedData><gx:Playlist><gx:Wait><gx:duration>1</gx:duration></gx:Wait></gx:Playlist></gx:Tour></Document></kml>`)
  await page.locator('.kml-tree-caret').last().click()
  const tour = page.getByRole('button', { name: /データのツアー/ })
  const edit = async () => {
    await tour.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'プロパティ/情報を取得' }).click()
    await editor(page).getByRole('tab', { name: '拡張データ' }).click()
  }
  await edit()
  await editor(page).getByLabel('memo').fill('new')
  await editor(page).getByRole('button', { name: 'OK' }).click()
  await edit()
  await expect(editor(page).getByLabel('memo')).toHaveValue('new')
})

/** 0.3 秒の無音の WAV */
function wav() {
  const samples = 2400
  const b = Buffer.alloc(44 + samples * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + samples * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24)
  b.writeUInt32LE(16000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(samples * 2, 40)
  return b
}

test('音声ファイルを選ぶと KMZ に同梱され、試し再生と保存後の再生で鳴る', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any
    w.__played = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      return play.call(this).then(() => void w.__played.push(this.src))
    }
  })
  await open(page)
  await addTour(page)
  await editor(page).getByLabel('名前').fill('テストの旅')
  await editor(page).getByRole('button', { name: '＋音声' }).click()
  await editor(page).getByLabel('ファイルを選ぶ（KMZ に同梱）').setInputFiles({ name: 'bell.wav', mimeType: 'audio/wav', buffer: wav() })
  await expect(editor(page).getByLabel('音声の URL・パス')).toHaveValue('files/bell.wav')
  await editor(page).getByRole('button', { name: '＋待ち' }).click()
  const played = () => page.evaluate(() => (window as any).__played.length)
  await editor(page).getByRole('button', { name: '▶ 試し再生' }).click()
  await expect.poll(played).toBe(1)
  await expect(page.locator('.tour-player-error')).toHaveCount(0)

  await editor(page).getByRole('button', { name: 'OK' }).click()
  await expand(page)
  await tree(page).click()
  await expect.poll(played).toBe(2)
  await expect(page.locator('.tour-player-error')).toHaveCount(0)
})

test('パネルのフォルダにもツアーを追加できる。鳴らせない音声は、プレイヤーに表示する', async ({ page }) => {
  await open(page)
  await page.locator('.folder-header', { hasText: '保留' }).click({ button: 'right' })
  await page.locator('.context-menu').getByRole('menuitem', { name: /追加/ }).hover()
  await page.getByRole('menuitem', { name: 'ツアー', exact: true }).click()
  await editor(page).getByLabel('名前').fill('テストの旅')
  await editor(page).getByRole('button', { name: '＋音声' }).click()
  await editor(page).getByLabel('音声の URL・パス').fill('missing.mp3')
  await editor(page).getByRole('button', { name: '＋待ち' }).click()
  await editor(page).getByRole('button', { name: '▶ 試し再生' }).click()
  await expect(page.locator('.tour-player-error')).toBeVisible()
  await editor(page).getByRole('button', { name: 'OK' }).click()
  await expect(page.locator('.kml-entry')).toHaveCount(2)
})

test('＋視点の時間は 5 秒。繰り返し再生は、最後まで行くと最初の視点へ戻って続く', async ({ page }) => {
  await open(page)
  await addTour(page)
  await editor(page).getByLabel('名前').fill('テストの旅')
  const engine = ENGINES[0].id
  for (const [i, [lng, lat]] of [[139.76, 35.68], [139.8, 35.7]].entries()) {
    await look(page, engine, lng, lat)
    await editor(page).getByRole('button', { name: '＋視点' }).click()
    await expect(editor(page).locator('.tour-editor-list li')).toHaveCount(i * 2 + 1)
    await expect(editor(page).getByLabel('時間（秒）')).toHaveValue('5')
    await editor(page).getByLabel('時間（秒）').fill('1')
    // 視点に留まっている間に確かめられるように、待ちを入れる
    await editor(page).getByRole('button', { name: '＋待ち' }).click()
    await editor(page).getByLabel('時間（秒）').fill('3')
  }
  await editor(page).getByRole('button', { name: '▶ 試し再生' }).click()
  const repeat = player(page).getByRole('button', { name: '繰り返し再生' })
  await repeat.click()
  await expect(repeat).toHaveAttribute('aria-pressed', 'true')
  // 2 周目も、最初の視点を通って、最後の視点に着く
  for (let i = 0; i < 2; i++) {
    await at(page, engine, 139.76, 35.68)
    await at(page, engine, 139.8, 35.7)
  }
  await expect(player(page).getByRole('button', { name: '一時停止' })).toBeVisible()
  await repeat.click()
  await expect(player(page).getByRole('button', { name: '再生', exact: true })).toBeVisible()
  await expect(player(page).locator('output')).toHaveText('0:08 / 0:08', { timeout: 30_000 })
})
