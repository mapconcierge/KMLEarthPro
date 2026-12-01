// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { absolutizeIconHrefs, dropUnloadableOverlays, prepareForCesium, stripNetworkLinks } from '../src/kml/cesium-prep'
import { readKmlFile, writeKmz } from '../src/kml/kmz'

const nl = (name: string, link: string) => `<NetworkLink><name>${name}</name><Link><href>http://example.com/${name}.kml</href>${link}</Link></NetworkLink>`
const kml = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>${body}</Document></kml>`

describe('stripNetworkLinks', () => {
  it('モードによらず、すべての NetworkLink を取り除き、Placemark は残す', () => {
    const out = stripNetworkLinks(
      kml(
        nl('stop', '<viewRefreshMode>onStop</viewRefreshMode>') +
          nl('region', '<viewRefreshMode>onRegion</viewRefreshMode>') +
          nl('never', '<viewRefreshMode>never</viewRefreshMode>') +
          nl('interval', '<refreshMode>onInterval</refreshMode>') +
          nl('plain', '') +
          '<Placemark><name>p</name><Point><coordinates>1,2</coordinates></Point></Placemark>',
      ),
    )!
    for (const n of ['stop', 'region', 'never', 'interval', 'plain']) expect(out).not.toContain(`${n}.kml`)
    expect(out).not.toContain('NetworkLink')
    expect(out).toContain('<name>p</name>')
  })

  it('入れ子のフォルダ内の NetworkLink も、旧形式の Url も対象', () => {
    const out = stripNetworkLinks(
      kml(`<Folder><NetworkLink><name>old</name><Url><href>http://example.com/old.kml</href><viewRefreshMode>onStop</viewRefreshMode></Url></NetworkLink></Folder>`),
    )!
    expect(out).not.toContain('old.kml')
    expect(out).toContain('<Folder')
  })

  it('自己参照の NetworkLink（Cesium が無限に取得する）も取り除く', () => {
    const out = stripNetworkLinks(kml(nl('chain', '')))!
    expect(out).not.toContain('chain.kml')
  })

  it('NetworkLink が無ければ null（元のまま使う）', () => {
    expect(stripNetworkLinks(kml('<Placemark><name>p</name></Placemark>'))).toBeNull()
  })
})

describe('prepareForCesium', () => {
  it('NetworkLink が無ければ同じファイルを返す', async () => {
    const f = new File([kml('<Placemark><name>p</name></Placemark>')], 'a.kml')
    expect(await prepareForCesium(f)).toBe(f)
  })

  it('KML は NetworkLink を取り除いた版を返す（onChange のものも）', async () => {
    const f = new File([kml(nl('s', '<refreshMode>onChange</refreshMode>'))], 'a.kml')
    const out = await prepareForCesium(f)
    expect(await out.text()).not.toContain('s.kml')
  })

  it('KMZ は同梱ファイルを保ったまま KMZ で返す', async () => {
    const png = new Uint8Array([1, 2, 3, 4])
    const kmz = new File([writeKmz(kml(nl('s', '<viewRefreshMode>onRegion</viewRefreshMode>')), { 'files/a.png': png }) as BlobPart], 'a.kmz')
    const out = await prepareForCesium(kmz)
    expect(out.name).toBe('a.kmz')
    const back = await readKmlFile(out)
    expect(back.kml).not.toContain('s.kml')
    expect(Array.from(back.files['files/a.png'])).toEqual([1, 2, 3, 4])
  })
})

describe('dropUnloadableOverlays（取得できない画像の GroundOverlay は、白い面にならないよう外す）', () => {
  const overlay = (name: string, href: string) =>
    `<GroundOverlay><name>${name}</name><Icon><href>${href}</href></Icon><LatLonBox><north>1</north><south>0</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>`
  const kml = (...o: string[]) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${o.join('')}<Placemark><name>p</name></Placemark></Document></kml>`
  const names = (xml: string) => [...new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('name')].map((n) => n.textContent)

  it('取得できない（probe が false の）外部画像の GroundOverlay だけを取り除く', async () => {
    const out = await dropUnloadableOverlays(kml(overlay('ok', 'https://a.test/ok.png'), overlay('ng', 'https://a.test/ng.png')), async (u) => u.endsWith('ok.png'), 'https:')
    expect(names(out!)).toEqual(['ok', 'p'])
  })
  it('KMZ 同梱（相対パス）・data URI の画像と、画像を持たないものは probe せず残す。変更が無ければ null', async () => {
    const probed: string[] = []
    const out = await dropUnloadableOverlays(kml(overlay('rel', 'files/a.png'), overlay('data', 'data:image/png;base64,AAAA')), async (u) => (probed.push(u), false), 'https:')
    expect(out).toBeNull()
    expect(probed).toEqual([])
  })
  it('http の画像は、https のページでは https へ直して probe し、成功すれば href も書き換える', async () => {
    const probed: string[] = []
    const out = await dropUnloadableOverlays(kml(overlay('x', 'http://a.test/x.png')), async (u) => (probed.push(u), true), 'https:')
    expect(probed).toEqual(['https://a.test/x.png'])
    expect(out).toContain('<href>https://a.test/x.png</href>')
    // http のページではそのまま
    const same = await dropUnloadableOverlays(kml(overlay('x', 'http://a.test/x.png')), async () => true, 'http:')
    expect(same).toBeNull()
  })
  it('同じ URL は 1 回だけ probe する', async () => {
    let n = 0
    await dropUnloadableOverlays(kml(overlay('a', 'https://a.test/x.png'), overlay('b', 'https://a.test/x.png')), async () => (n++, true), 'https:')
    expect(n).toBe(1)
  })
  it('prepareForCesium が通す（取得できない外部画像の GroundOverlay を外した KML を返す）', async () => {
    const file = new File([kml(overlay('ng', 'https://a.test/ng.png'))], 'a.kml')
    const out = await prepareForCesium(file, undefined, async () => false)
    expect(names(await out.text())).toEqual(['p'])
  })
})

describe('absolutizeIconHrefs（URL から取得した KML の相対パス画像を、その URL 基準の絶対 URL にする）', () => {
  const kml = (href: string) =>
    `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><GroundOverlay><Icon><href>${href}</href></Icon></GroundOverlay></Document></kml>`
  const hrefOf = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('href')[0].textContent
  it('相対パスを基準 URL に対して解決する', () => {
    expect(hrefOf(absolutizeIconHrefs(kml('154.png'), 'https://h.test/r/8/227/154.kml')!)).toBe('https://h.test/r/8/227/154.png')
    expect(hrefOf(absolutizeIconHrefs(kml('../x.png'), 'https://h.test/r/8/a.kml')!)).toBe('https://h.test/r/x.png')
  })
  it('絶対 URL・data URI は触らず、変更が無ければ null', () => {
    expect(absolutizeIconHrefs(kml('https://o.test/a.png'), 'https://h.test/a.kml')).toBeNull()
    expect(absolutizeIconHrefs(kml('data:image/png;base64,AA'), 'https://h.test/a.kml')).toBeNull()
  })
  it('prepareForCesium が baseUrl を通す', async () => {
    const out = await prepareForCesium(new File([kml('a.png')], 'a.kml'), undefined, async () => true, 'https://h.test/d/x.kml')
    expect(hrefOf(await out.text())).toBe('https://h.test/d/a.png')
  })
})
