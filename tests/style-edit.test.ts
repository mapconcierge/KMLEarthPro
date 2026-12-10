// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { startPathEdit, startPlacemarkEdit } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import { DEFAULT_PATH_STYLE } from '../src/kml/path'
import { DEFAULT_STYLE_SPEC } from '../src/kml/placemark-style'
import { useKmlStore } from '../src/store/kmlStore'
import { usePathDraft } from '../src/store/pathDraftStore'
import { usePlacemarkDraft } from '../src/store/placemarkDraftStore'

/**
 * Issue #17: 編集プロパティの「スタイル」タブが、既存の色などではなく、既定値で開いた。
 * 編集の開始時に、Placemark のインラインの Style だけを読んでいたため。Google Earth Pro の KML は、共有スタイル
 * （styleUrl → StyleMap の normal → Style）を使うので、既存の設定が読まれなかった。
 */
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>D</name>
<Style id="sn"><IconStyle><color>ff0000ff</color><scale>1.7</scale><Icon><href>http://example.com/p.png</href></Icon></IconStyle><LabelStyle><color>ff00ff00</color><scale>1.4</scale></LabelStyle><LineStyle><color>80340bfc</color><width>10</width></LineStyle><PolyStyle><color>801100fc</color><fill>1</fill><outline>0</outline></PolyStyle></Style>
<Style id="sh"><IconStyle><scale>9</scale></IconStyle></Style>
<StyleMap id="m"><Pair><key>normal</key><styleUrl>#sn</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#sh</styleUrl></Pair></StyleMap>
<Placemark><name>shared point</name><styleUrl>#m</styleUrl><Point><coordinates>139.7,35.7,0</coordinates></Point></Placemark>
<Placemark><name>shared direct point</name><styleUrl>#sn</styleUrl><Point><coordinates>139.7,35.7,0</coordinates></Point></Placemark>
<Placemark><name>shared line</name><styleUrl>#m</styleUrl><LineString><coordinates>139.7,35.7,0 139.8,35.8,0</coordinates></LineString></Placemark>
<Placemark><name>shared polygon</name><styleUrl>#m</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>139.7,35.7,0 139.8,35.7,0 139.8,35.8,0 139.7,35.7,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>inline polygon</name><styleUrl>#m</styleUrl><Style><LineStyle><color>ff00ff00</color><width>3</width></LineStyle><PolyStyle><color>ffff0000</color></PolyStyle></Style><Polygon><outerBoundaryIs><LinearRing><coordinates>139.7,35.7,0 139.8,35.7,0 139.8,35.8,0 139.7,35.7,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>no style</name><LineString><coordinates>139.7,35.7,0 139.8,35.8,0</coordinates></LineString></Placemark>
</Document></kml>`

beforeEach(() => {
  usePathDraft.setState({ draft: null })
  usePlacemarkDraft.setState({ draft: null })
  useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }], folders: [], selection: null })
})

describe('編集の開始時に、共有スタイル（styleUrl・StyleMap）の設定を読む（Issue #17）', () => {
  it('目印: StyleMap の normal の IconStyle・LabelStyle（色・拡大）で、ダイアログが開く。highlight 側は使わない', async () => {
    expect(await startPlacemarkEdit('A', [0])).toBe(true)
    const d = usePlacemarkDraft.getState().draft!
    expect(d.style).toMatchObject({ iconHref: 'http://example.com/p.png', iconColor: '#ff0000', iconScale: 1.7, labelColor: '#00ff00', labelScale: 1.4 })
    expect(d.style.iconScale).not.toBe(9)
    expect(d.styleTouched).toBe(false) // 触るまで、スタイルは書き換えない
  })
  it('目印: styleUrl が Style を直接指していても読める', async () => {
    expect(await startPlacemarkEdit('A', [1])).toBe(true)
    expect(usePlacemarkDraft.getState().draft!.style).toMatchObject({ iconColor: '#ff0000', iconScale: 1.7 })
  })
  it('パス: StyleMap の normal の LineStyle（色・不透明度・幅）で開く', async () => {
    expect(await startPathEdit('A', [2])).toBe(true)
    const s = usePathDraft.getState().draft!.style
    expect(s.color).toBe('#fc0b34')
    expect(s.opacity).toBeCloseTo(0.5, 1)
    expect(s.width).toBe(10)
    expect(s).not.toEqual(DEFAULT_PATH_STYLE())
    expect(usePathDraft.getState().draft!.styleTouched).toBe(false)
  })
  it('ポリゴン: 塗りの色・不透明度・fill、輪郭線のオン/オフ（outline=0）と線の色・幅で開く', async () => {
    expect(await startPathEdit('A', [3])).toBe(true)
    const d = usePathDraft.getState().draft!
    expect(d.shape).toBe('polygon')
    expect(d.style).toMatchObject({ color: '#fc0b34', width: 10, fillColor: '#fc0011', fill: true, outline: false })
    expect(d.style.fillOpacity).toBeCloseTo(0.5, 1)
  })
  it('インラインの Style があれば、それが優先（共有スタイルより）', async () => {
    expect(await startPathEdit('A', [4])).toBe(true)
    expect(usePathDraft.getState().draft!.style).toMatchObject({ color: '#00ff00', width: 3, fillColor: '#0000ff' })
  })
  it('スタイルが無ければ、これまでどおり既定値（Style を持たない Placemark）', async () => {
    expect(await startPathEdit('A', [5])).toBe(true)
    expect(usePathDraft.getState().draft!.style).toEqual(DEFAULT_PATH_STYLE())
    useKmlStore.setState({
      entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>p</name><Point><coordinates>1,2,0</coordinates></Point></Placemark></Document></kml>`) }],
    })
    expect(await startPlacemarkEdit('A', [0])).toBe(true)
    expect(usePlacemarkDraft.getState().draft!.style).toEqual(DEFAULT_STYLE_SPEC())
  })
})
