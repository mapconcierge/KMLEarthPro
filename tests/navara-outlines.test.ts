// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { FeatureCollection } from 'geojson'
import { polygonOutlines } from '../src/adapters/polygon-outlines'
import { kmlToGeoJson } from '../src/adapters/maplibre-kml'
import { parseKml } from '../src/kml/parse'

const KML = (poly: string, extra = '') => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>
<Placemark><name>area</name><Style><LineStyle><color>ff0000ff</color><width>6</width></LineStyle><PolyStyle><color>ffe5881e</color>${poly}</PolyStyle></Style>
<Polygon><outerBoundaryIs><LinearRing><coordinates>0,0,0 1,0,0 1,1,0 0,1,0 0,0,0</coordinates></LinearRing></outerBoundaryIs>${extra}</Polygon></Placemark></Document></kml>`

describe('polygonOutlines（Navara: 面の輪郭線を、線のフィーチャとして描く）', () => {
  const fcOf = (poly: string, extra = '') => kmlToGeoJson(parseKml(KML(poly, extra)), undefined, { altitude: true })
  it('PolyStyle の outline が有効なら、外周の線（LineStyle の色・幅）が 1 本。kmlPath は面と同じ。名前は空（ラベルを重ねない）', () => {
    const fc = fcOf('<fill>1</fill><outline>1</outline>')
    const out = polygonOutlines(fc)
    expect(out).toHaveLength(1)
    expect(out[0].geometry).toMatchObject({ type: 'LineString' })
    expect((out[0].geometry as { coordinates: number[][] }).coordinates).toHaveLength(5)
    expect(out[0].properties).toMatchObject({ kmlPath: '0', lineColor: '#ff0000', lineWidth: 6, name: '', outlineOf: true })
    expect((fc.features[0].properties as { kmlPath: string }).kmlPath).toBe('0')
  })
  it('outline=0 なら線を作らない。fill=0 でも、輪郭線は作る（塗りだけが消える）', () => {
    expect(polygonOutlines(fcOf('<fill>1</fill><outline>0</outline>'))).toHaveLength(0)
    const fc = fcOf('<fill>0</fill><outline>1</outline>')
    expect(polygonOutlines(fc)).toHaveLength(1)
    expect((fc.features[0].properties as { fillOpacity: number }).fillOpacity).toBe(0)
  })
  it('内側の輪も、それぞれ 1 本。面でないフィーチャ・高度つきの面は対象外', () => {
    const inner = '<innerBoundaryIs><LinearRing><coordinates>0.2,0.2,0 0.4,0.2,0 0.4,0.4,0 0.2,0.2,0</coordinates></LinearRing></innerBoundaryIs>'
    expect(polygonOutlines(fcOf('<outline>1</outline>', inner))).toHaveLength(2)
  })

  it('高度つきの面は浮かせた線、押し出した面は上面の高さの線にする。細い角柱（thin）には付けない', () => {
    const ring = [[0, 0, 100], [1, 0, 100], [1, 1, 100], [0, 0, 100]]
    const fc: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
        { type: 'Feature', properties: { elevated: true }, geometry: { type: 'Polygon', coordinates: [ring] } },
        { type: 'Feature', properties: { elevated: true, prism: true, baseHeight: 10, topHeight: 2000 }, geometry: { type: 'Polygon', coordinates: [ring.map((c) => [c[0], c[1]])] } },
        { type: 'Feature', properties: { elevated: true, prism: true, thin: true, topHeight: 5 }, geometry: { type: 'Polygon', coordinates: [ring.map((c) => [c[0], c[1]])] } },
      ],
    }
    const out = polygonOutlines(fc)
    // 高度つきの面: 線 1 本。押し出した面: 上面・底面の線 2 本 + 頂点（3 つ）の縦線の細い角柱 3 つ
    expect(out).toHaveLength(1 + 2 + 3)
    expect(out.filter((f) => (f.properties as { thin?: boolean }).thin)).toHaveLength(3)
    const [flat, prism, base] = out.filter((f) => f.geometry.type === 'LineString').map((f) => f.properties as Record<string, unknown>)
    expect(base).toMatchObject({ elevated: true, lineHeight: 10 })
    expect(flat).toMatchObject({ elevated: true, lineHeight: 100, outlineOf: true })
    expect(prism).toMatchObject({ elevated: true, lineHeight: 2000, outlineOf: true })
    expect(prism.prism).toBeUndefined()
  })
})
