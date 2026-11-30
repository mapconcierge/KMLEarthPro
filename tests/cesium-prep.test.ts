// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { prepareForCesium, stripNetworkLinks } from '../src/kml/cesium-prep'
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
