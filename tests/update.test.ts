// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { buildTimeline, viewKey } from '../src/kml/tour'
import type { Folder, Placemark, Tour } from '../src/kml/types'
import { applyUpdate, readLinkControl } from '../src/kml/update'

const kml = (body: string) => `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">${body}</kml>`
const TARGET = serializeKml(
  parseKml(
    kml(`<Document id="d"><name>t</name><Folder id="f"><name>f</name>
<Placemark id="a"><name>A</name><description>d</description><Style id="s"><IconStyle><color>ff0000ff</color><scale>2</scale></IconStyle></Style><Point id="pt"><coordinates>139,35</coordinates></Point></Placemark>
<Placemark id="b"><name>B</name><ExtendedData><Data name="x"><value>1</value></Data><Data name="y"><value>2</value></Data></ExtendedData><Point><coordinates>140,35</coordinates></Point></Placemark>
</Folder></Document>`),
  ),
)
const folder = (xml: string) => parseKml(xml).root.children[0] as Folder
const marks = (xml: string) => folder(xml).children as Placemark[]

describe('applyUpdate', () => {
  it('Change は、指定した子要素だけを置き換える', () => {
    const r = applyUpdate(TARGET, '<Change><Placemark targetId="a"><name>A2</name><Style><IconStyle><color>ff00ff00</color></IconStyle></Style></Placemark></Change>')
    expect(r).toMatchObject({ applied: 1, issues: [] })
    const [a] = marks(r.kml)
    expect(a).toMatchObject({ id: 'a', name: 'A2', description: 'd', geometry: { coordinates: [139, 35, 0] } })
    expect(a.style?.icon).toMatchObject({ scale: 2, color: { hex: '#00ff00', opacity: 1 } })
  })

  it('Change は、形状の id を指せる。形状の種類の差し替えもできる', () => {
    expect(marks(applyUpdate(TARGET, '<Change><Point targetId="pt"><coordinates>1,2</coordinates></Point></Change>').kml)[0].geometry).toMatchObject({ coordinates: [1, 2, 0] })
    const r = applyUpdate(TARGET, '<Change><Placemark targetId="a"><LineString><coordinates>0,0 1,1</coordinates></LineString></Placemark></Change>')
    expect(marks(r.kml)[0].geometry?.type).toBe('LineString')
    expect(r.kml).not.toContain('<Point id="pt">')
  })

  it('Change の ExtendedData は、name ごとに合わせる', () => {
    const r = applyUpdate(TARGET, '<Change><Placemark targetId="b"><ExtendedData><Data name="y"><value>9</value></Data></ExtendedData></Placemark></Change>')
    expect(r.kml).toMatch(/name="x"><value>1</)
    expect(r.kml).toMatch(/name="y"><value>9</)
  })

  it('Create と Delete。順に適用する', () => {
    const r = applyUpdate(TARGET, '<Create><Folder targetId="f"><Placemark id="c"><name>C</name><Point><coordinates>141,35</coordinates></Point></Placemark></Folder></Create><Delete><Placemark targetId="a"/></Delete>')
    expect(r).toMatchObject({ applied: 2, issues: [] })
    expect(marks(r.kml).map((m) => m.name)).toEqual(['B', 'C'])
  })

  it('対象が無い・重複・種類違い・同じ id の追加は、飛ばして理由を返す', () => {
    const r = applyUpdate(TARGET, '<Change><Placemark targetId="none"><name>x</name></Placemark><Folder targetId="a"><name>x</name></Folder></Change><Create><Folder targetId="f"><Placemark id="b"/></Folder></Create><Delete><Document targetId="d"/></Delete>')
    expect(r.applied).toBe(0)
    expect(r.issues).toHaveLength(4)
    expect(r.kml).toBe(TARGET)
  })

  it('NetworkLinkControl を読む', () => {
    const c = readLinkControl(kml('<NetworkLinkControl><cookie>v=2</cookie><minRefreshPeriod>5</minRefreshPeriod><Update><targetHref>a.kml</targetHref><Delete><Placemark targetId="a"/></Delete></Update></NetworkLinkControl>'))
    expect(c).toMatchObject({ cookie: 'v=2', minRefreshPeriod: 5, updates: [{ targetHref: 'a.kml' }] })
    expect(applyUpdate(TARGET, c!.updates[0].changes).applied).toBe(1)
    expect(readLinkControl(kml('<Document/>'))).toBeNull()
  })
})

describe('ツアーの AnimatedUpdate', () => {
  const tour = parseKml(
    kml(`<Document><gx:Tour><gx:Playlist>
<gx:Wait><gx:duration>2</gx:duration></gx:Wait>
<gx:AnimatedUpdate><gx:duration>3</gx:duration><gx:delayedStart>1</gx:delayedStart><Update><targetHref/><Change><Placemark targetId="a"><gx:balloonVisibility>1</gx:balloonVisibility><name>Z</name></Placemark></Change></Update></gx:AnimatedUpdate>
</gx:Playlist></gx:Tour></Document>`),
  ).root.children[0] as Tour

  it('変化し終わる時刻に適用し、それまで再生を続ける。時間は進めない', () => {
    const tl = buildTimeline(viewKey({ kind: 'LookAt', longitude: 0, latitude: 0, altitude: 0, heading: 0, tilt: 0, range: 1, altitudeMode: 'absolute' }), tour.items as never)
    expect(tl.updates.map((u) => u.at)).toEqual([6])
    expect(tl.duration).toBe(6)
    const r = applyUpdate(TARGET, tl.updates[0].changes)
    expect(marks(r.kml)[0].name).toBe('Z')
  })
})

describe('Change で足した要素', () => {
  it('同じ Update の続きで、targetId に指せる', () => {
    const src = kml('<Document><Placemark id="p"><Point><coordinates>1,2</coordinates></Point></Placemark></Document>')
    const out = applyUpdate(src, '<Change><Placemark targetId="p"><LineString id="line"><coordinates>1,2 3,4</coordinates></LineString></Placemark></Change><Change><LineString targetId="line"><coordinates>5,6 7,8</coordinates></LineString></Change>')
    expect(out).toMatchObject({ applied: 2, issues: [] })
    expect(out.kml).toContain('5,6 7,8')
  })
})

describe('SchemaData の Change', () => {
  it('schemaUrl の同じ組だけを置き換え、ほかの組は残す', () => {
    const data = (url: string, v: string) => `<SchemaData schemaUrl="${url}"><SimpleData name="n">${v}</SimpleData></SchemaData>`
    const src = kml(`<Document><Placemark id="p"><ExtendedData>${data('#a', '1')}${data('#b', '2')}</ExtendedData></Placemark></Document>`)
    const out = applyUpdate(src, `<Change><Placemark targetId="p"><ExtendedData>${data('#a', '9')}</ExtendedData></Placemark></Change>`)
    expect(out.kml).toContain('>9<')
    expect(out.kml).toContain('#b')
    expect(out.kml).toContain('>2<')
  })
})
