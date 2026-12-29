import { readFileSync } from 'node:fs'
import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { dropText, isBluish, isRedish } from './helpers'

/** KML の <Update>: NetworkLinkControl の Update と、ツアーの gx:AnimatedUpdate */
const fixture = (name: string) => readFileSync(`fixtures/kml/update/${name}`, 'utf8')
const BASE = 'https://update.test/'
const ENGINES = [
  { id: '2d-maplibre', label: 'MapLibre GL JS' },
  { id: '3d-navara', label: 'Navara 3D' },
  { id: '3d-cesium', label: 'CesiumJS' },
] as const

/** 読み込んだ文書の、地物の名前（派生エントリの文書も） */
const names = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const walk = (f: any) => (f.children ? f.children.forEach(walk) : out.push(f.name))
    for (const e of (window as any).__kmlEarthPro.debug['kml-store']().entries) if (e.doc) walk(e.doc.root)
    return out
  })

/** 地図の中央の画素の色 */
async function centerColor(page: Page): Promise<number[]> {
  const box = (await page.locator('.map-area').boundingBox())!
  const shot = (await page.screenshot({ clip: { x: box.x + box.width / 2 - 60, y: box.y + box.height / 2 - 40, width: 1, height: 1 } })).toString('base64')
  return page.evaluate(async (shot) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }, shot)
}

test('NetworkLink の Update: 読み込んだ文書を書き換え、対象は取り直さない', async ({ page }) => {
  const requests: Record<string, number> = {}
  await page.route(`${BASE}**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    requests[name] = (requests[name] ?? 0) + 1
    return route.fulfill({ status: 200, contentType: 'application/vnd.google-earth.kml+xml', headers: { 'access-control-allow-origin': '*' }, body: fixture(name) })
  })
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro)
  await dropText(page, 'root.kml', fixture('networklink-root.kml').replace(/<href>(\w)/g, `<href>${BASE}$1`))
  // 更新元の targetHref は相対（target.kml）。更新元の URL を基準に解決する
  await expect.poll(() => names(page), { timeout: 60_000 }).toEqual(expect.arrayContaining(['area (updated)', 'new point']))
  expect(await names(page)).not.toContain('old point')
  // 2 秒ごとの更新を重ねても、追加は増えず、対象は取り直さない
  await expect.poll(() => requests['update.kml'], { timeout: 30_000 }).toBeGreaterThan(3)
  expect((await names(page)).filter((n) => n === 'new point')).toHaveLength(1)
  expect(requests['target.kml']).toBe(1)
})

for (const engine of ENGINES) {
  test(`${engine.label}: ツアーの AnimatedUpdate で表示が変わり、停止で元に戻る`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto('./')
    await page.getByRole('button', { name: new RegExp(engine.label) }).click()
    await page.waitForFunction((e) => (window as any).__kmlEarthPro?.camera.getState().access[e]?.get(), engine.id, { timeout: 90_000 })
    await dropText(page, 'tour.kml', fixture('tour-animated-update.kml'))
    await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
    await page.waitForTimeout(3000)
    await page.getByRole('button', { name: /色が変わるツアー/ }).click()
    const player = page.getByRole('group', { name: 'ツアー' })
    await expect.poll(async () => isBluish(await centerColor(page)), { timeout: 30_000 }).toBe(true)
    await expect.poll(() => names(page), { timeout: 60_000 }).toContain('area (red)')
    await expect.poll(async () => isRedish(await centerColor(page)), { timeout: 30_000 }).toBe(true)
    await page.screenshot({ path: `test-results/update-${engine.id}.png` })
    // 変化していても、ツアーは再生を続ける
    await expect(player).toBeVisible()
    await player.getByRole('button', { name: '停止', exact: true }).click()
    await expect.poll(() => names(page)).toContain('area')
    await expect.poll(async () => isBluish(await centerColor(page)), { timeout: 30_000 }).toBe(true)
    // もう一度再生しても、同じように変わる
    await page.getByRole('button', { name: /色が変わるツアー/ }).click()
    await expect.poll(() => names(page), { timeout: 60_000 }).toContain('area (red)')
    // 適用中の文書のツアーを選び直すと、元に戻してから再生し直し、同じように変わる
    await page.getByRole('button', { name: /色が変わるツアー/ }).click()
    await expect.poll(() => names(page), { timeout: 30_000 }).toContain('area')
    await expect.poll(() => names(page), { timeout: 60_000 }).toContain('area (red)')
    await expect(player).toBeVisible()
  })
}

test('別の文書を書き換えるツアーは、ツアーのある文書の名前空間で読む', async ({ page }) => {
  const doc = (body: string, ns = '') => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"${ns}><Document>${body}</Document></kml>`
  await page.route(`${BASE}**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: doc('<name>target</name><Placemark id="p"><name>before</name><Point><coordinates>139,35</coordinates></Point></Placemark>') }))
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  const tour = `<name>tour</name><NetworkLink><Link><href>${BASE}t.kml</href></Link></NetworkLink><gx:Tour><name>別の文書を書き換える</name><gx:Playlist><gx:AnimatedUpdate><Update><targetHref>${BASE}t.kml</targetHref><Change><Placemark targetId="p"><name>after</name><atom:author><atom:name>x</atom:name></atom:author></Placemark></Change></Update></gx:AnimatedUpdate><gx:Wait><gx:duration>20</gx:duration></gx:Wait></gx:Playlist></gx:Tour>`
  await dropText(page, 'ns.kml', doc(tour, ' xmlns:atom="http://www.w3.org/2005/Atom"'))
  await expect.poll(() => names(page), { timeout: 30_000 }).toContain('before')
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  await page.getByRole('button', { name: /別の文書を書き換える/ }).click()
  await expect.poll(() => names(page), { timeout: 30_000 }).toContain('after')
})

test('親の文書とその先の文書の両方を書き換えても、親子関係が保たれる', async ({ page }) => {
  const doc = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>${body}</Document></kml>`
  const mark = (id: string) => `<Placemark id="${id}"><name>${id} before</name><Point><coordinates>139,35</coordinates></Point></Placemark>`
  const files: Record<string, string> = {
    'parent.kml': doc(`<name>parent</name>${mark('p')}<NetworkLink><Link><href>child.kml</href></Link></NetworkLink>`),
    'child.kml': doc(`<name>child</name>${mark('c')}`),
  }
  await page.route(`${BASE}**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: files[new URL(route.request().url()).pathname.slice(1)] }))
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  const change = (file: string, id: string) => `<gx:AnimatedUpdate><Update><targetHref>${BASE}${file}</targetHref><Change><Placemark targetId="${id}"><name>${id} after</name></Placemark></Change></Update></gx:AnimatedUpdate>`
  await dropText(page, 'both.kml', doc(`<name>tour</name><NetworkLink><Link><href>${BASE}parent.kml</href></Link></NetworkLink><gx:Tour><name>両方を書き換える</name><gx:Playlist>${change('parent.kml', 'p')}${change('child.kml', 'c')}<gx:Wait><gx:duration>20</gx:duration></gx:Wait></gx:Playlist></gx:Tour>`))
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['p before', 'c before']))
  /** 親の ID が、一覧に無い派生エントリの数 */
  const orphans = () =>
    page.evaluate(() => {
      const { entries } = (window as any).__kmlEarthPro.debug['kml-store']()
      return entries.filter((e: any) => e.parent && !entries.some((p: any) => p.id === e.parent.id)).length
    })
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  await page.getByRole('button', { name: /両方を書き換える/ }).click()
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['p after', 'c after']))
  expect(await orphans()).toBe(0)
  await page.getByRole('group', { name: 'ツアー' }).getByRole('button', { name: '停止', exact: true }).click()
  await expect.poll(() => names(page)).toEqual(expect.arrayContaining(['p before', 'c before']))
  expect(await orphans()).toBe(0)
})

test('ツアーが書き換えている文書に NetworkLink の Update が届いても、停止すると、その更新だけが残る', async ({ page }) => {
  const doc = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">${body}</kml>`
  const mark = (id: string) => `<Placemark id="${id}"><name>${id} before</name><Point><coordinates>139,35</coordinates></Point></Placemark>`
  let send = false
  await page.route(`${BASE}**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    const body =
      name === 't.kml' ? doc(`<Document><name>t</name>${mark('a')}${mark('b')}</Document>`)
      : send ? doc(`<NetworkLinkControl><Update><targetHref>t.kml</targetHref><Change><Placemark targetId="b"><name>b updated</name></Placemark></Change></Update></NetworkLinkControl>`)
      : doc('<Document/>')
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body })
  })
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  const link = (file: string, extra = '') => `<NetworkLink><Link><href>${BASE}${file}</href>${extra}</Link></NetworkLink>`
  const tour = `<gx:Tour><name>書き換えるツアー</name><gx:Playlist><gx:AnimatedUpdate><Update><targetHref>${BASE}t.kml</targetHref><Change><Placemark targetId="a"><name>a tour</name></Placemark></Change></Update></gx:AnimatedUpdate><gx:Wait><gx:duration>30</gx:duration></gx:Wait></gx:Playlist></gx:Tour>`
  await dropText(page, 'n.kml', doc(`<Document><name>n</name>${link('t.kml')}${link('u.kml', '<refreshMode>onInterval</refreshMode><refreshInterval>1</refreshInterval>')}${tour}</Document>`))
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['a before', 'b before']))
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  await page.getByRole('button', { name: /書き換えるツアー/ }).click()
  await expect.poll(() => names(page), { timeout: 30_000 }).toContain('a tour')
  send = true
  await expect.poll(() => names(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['a tour', 'b updated']))
  await page.getByRole('group', { name: 'ツアー' }).getByRole('button', { name: '停止', exact: true }).click()
  await expect.poll(() => names(page)).toEqual(expect.arrayContaining(['a before', 'b updated']))
  expect(await names(page)).not.toContain('a tour')
})

test('ツアーのある文書を NetworkLink の Update が書き換えても再生を続け、同じ URL の文書はすべて書き換える', async ({ page }) => {
  const doc = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">${body}</kml>`
  const mark = (id: string) => `<Placemark id="${id}"><name>${id} before</name><Point><coordinates>139,35</coordinates></Point></Placemark>`
  const link = (file: string, extra = '') => `<NetworkLink><Link><href>${BASE}${file}</href>${extra}</Link></NetworkLink>`
  const tour = `<gx:Tour><name>続くツアー</name><gx:Playlist><gx:AnimatedUpdate><Update><targetHref>${BASE}t.kml</targetHref><Change><Placemark targetId="a"><name>a tour</name></Placemark></Change></Update></gx:AnimatedUpdate><gx:Wait><gx:duration>30</gx:duration></gx:Wait></gx:Playlist></gx:Tour>`
  let send = false
  await page.route(`${BASE}**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    const body =
      name === 't.kml' ? doc(`<Document><name>t</name>${mark('a')}</Document>`)
      : name === 'tour.kml' ? doc(`<Document><name>tour</name>${mark('p')}${tour}</Document>`)
      : send ? doc(`<NetworkLinkControl><Update><targetHref>tour.kml</targetHref><Change><Placemark targetId="p"><name>p updated</name></Placemark></Change></Update></NetworkLinkControl>`)
      : doc('<Document/>')
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body })
  })
  await page.goto('./')
  await page.waitForFunction(() => (window as any).__kmlEarthPro?.camera.getState().access['2d-maplibre']?.get(), null, { timeout: 90_000 })
  await dropText(page, 'n.kml', doc(`<Document><name>n</name>${link('t.kml')}${link('t.kml')}${link('tour.kml')}${link('u.kml', '<refreshMode>onInterval</refreshMode><refreshInterval>1</refreshInterval>')}</Document>`))
  const count = async (name: string) => (await names(page)).filter((n) => n === name).length
  await expect.poll(() => count('a before'), { timeout: 30_000 }).toBe(2)
  await expect.poll(() => count('p before'), { timeout: 30_000 }).toBe(1)
  // ツアーは 3 本目のリンク（tour.kml）の先にある
  await page.getByRole('button', { name: 'フォルダ一覧を開く' }).click()
  await page.locator('.sidebar').getByRole('button', { name: '開く', exact: true }).nth(2).click()
  await page.getByRole('button', { name: /続くツアー/ }).click()
  await expect.poll(() => count('a tour'), { timeout: 30_000 }).toBe(2)
  send = true
  await expect.poll(() => count('p updated'), { timeout: 30_000 }).toBe(1)
  const player = page.getByRole('group', { name: 'ツアー' })
  await expect(player).toBeVisible()
  await player.getByRole('button', { name: '停止', exact: true }).click()
  await expect.poll(() => count('a before')).toBe(2)
  expect(await count('p updated')).toBe(1)
})
