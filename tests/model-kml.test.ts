// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { kmlToGeoJson } from '../src/adapters/maplibre-kml'
import { referencedFiles } from '../src/kml/doc-edit'
import { prefixRelativeHrefs } from '../src/kml/merge'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { featureBounds } from '../src/kml/target'
import type { ModelGeom, Placemark } from '../src/kml/types'
import { validateKmlXsd } from './xsd'

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>塔</name><Model>
<altitudeMode>relativeToGround</altitudeMode>
<Location><longitude>139.7454</longitude><latitude>35.6586</latitude><altitude>12.5</altitude></Location>
<Orientation><heading>30</heading><tilt>5</tilt><roll>2</roll></Orientation>
<Scale><x>2</x><y>3</y><z>4</z></Scale>
<Link><href>models/tower/tower.dae</href></Link>
<ResourceMap><Alias><targetHref>models/tower/wall.png</targetHref><sourceHref>../tex/wall.png</sourceHref></Alias></ResourceMap>
</Model></Placemark></Document></kml>`

const geomOf = (kml: string) => (parseKml(kml).root.children[0] as Placemark).geometry as ModelGeom

describe('<Model> の読み書き', () => {
  it('位置・向き・縮尺・Link・ResourceMap を読む', () => {
    expect(geomOf(KML)).toEqual({
      type: 'Model',
      coordinates: [139.7454, 35.6586, 12.5],
      altitudeMode: 'relativeToGround',
      heading: 30,
      tilt: 5,
      roll: 2,
      scale: { x: 2, y: 3, z: 4 },
      link: expect.objectContaining({ href: 'models/tower/tower.dae' }),
      aliases: [{ targetHref: 'models/tower/wall.png', sourceHref: '../tex/wall.png' }],
    })
  })

  it('省略された要素は、既定値になる', () => {
    const g = geomOf('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><Model><Link><href>a.glb</href></Link></Model></Placemark></Document></kml>')
    expect(g).toMatchObject({ coordinates: [0, 0, 0], heading: 0, tilt: 0, roll: 0, scale: { x: 1, y: 1, z: 1 }, aliases: [], altitudeMode: 'clampToGround' })
  })

  it('書き出して読み直しても同じで、XSD に適合する', async () => {
    const out = serializeKml(parseKml(KML))
    expect(geomOf(out)).toEqual(geomOf(KML))
    expect((await validateKmlXsd(out)).errors).toEqual([])
  })

  it('範囲は Location。地表の点としては描かない', () => {
    const doc = parseKml(KML)
    expect(featureBounds(doc.root)).toEqual([139.7454, 35.6586, 139.7454, 35.6586])
    expect(kmlToGeoJson(doc).features).toEqual([])
  })

  it('接頭辞は Link と targetHref に付き、sourceHref には付かない', () => {
    const g = (prefixRelativeHrefs(parseKml(KML), 'l0/').root.children[0] as Placemark).geometry as ModelGeom
    expect(g.link?.href).toBe('l0/models/tower/tower.dae')
    expect(g.aliases).toEqual([{ targetHref: 'l0/models/tower/wall.png', sourceHref: '../tex/wall.png' }])
  })

  it('参照ファイルは、モデルの中の参照（.dae のテクスチャ、.gltf のバッファ・画像）もたどる', () => {
    const e = (s: string) => new TextEncoder().encode(s)
    const files = {
      'models/a/a.dae': e('<COLLADA><library_images><image><init_from>../img/t.png</init_from></image></library_images></COLLADA>'),
      'models/img/t.png': e('t'),
      'models/b/b.gltf': e(JSON.stringify({ buffers: [{ uri: 'b.bin' }], images: [{ uri: 'tex%20x.png' }] })),
      'models/b/b.bin': e('b'),
      'models/b/tex x.png': e('x'),
      'models/unused.bin': e('u'),
    }
    const kml = '<Model><Link><href>models/a/a.dae</href></Link></Model><Model><Link><href>models/b/b.gltf</href></Link></Model>'
    expect(Object.keys(referencedFiles(kml, files)).sort()).toEqual(['models/a/a.dae', 'models/b/b.bin', 'models/b/b.gltf', 'models/b/tex x.png', 'models/img/t.png'])
  })
})
