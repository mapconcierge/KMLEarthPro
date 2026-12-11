// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { photoOverlaysToPlacemarks } from '../src/kml/cesium-prep'
import { mapRelativeHrefs } from '../src/kml/merge'
import { parseKml } from '../src/kml/parse'
import { countFeatures, featureInfo } from '../src/kml/properties'
import { visiblePlacemarkKeys } from '../src/kml/region'
import { serializeKml } from '../src/kml/serialize'
import { featureBounds, placemarkKeys, placemarkLocator, resolveFlyView } from '../src/kml/target'
import { childrenOf, type Folder, type PhotoOverlay } from '../src/kml/types'
import { searchDocument } from '../src/search/localSearch'

const xml = readFileSync('fixtures/kml/valid/15-photooverlay.kml', 'utf8')
const doc = () => parseKml(xml)
const photos = (d = doc()) => (d.root as Folder).children.filter((c): c is PhotoOverlay => c.kind === 'PhotoOverlay')

describe('PhotoOverlay: 読み込み', () => {
  it('位置・視点・視体積・形状・画像ピラミッド・回転・描画順を読む', () => {
    const [rect, sphere] = photos()
    expect(rect).toMatchObject({ kind: 'PhotoOverlay', name: 'rectangle photo', description: '矩形の写真', shape: 'rectangle', rotation: 0, drawOrder: 1 })
    expect(rect.href).toMatch(/^data:image\/png;base64,/)
    expect(rect.viewVolume).toEqual({ leftFov: -30, rightFov: 30, bottomFov: -20, topFov: 20, near: 50 })
    expect(rect.point).toMatchObject({ type: 'Point', coordinates: [139.701, 35.691, 0], altitudeMode: 'clampToGround' })
    expect(rect.view).toMatchObject({ kind: 'Camera', longitude: 139.699, latitude: 35.689, altitude: 40, heading: 30, tilt: 90, roll: 0, altitudeMode: 'relativeToGround' })
    expect(rect.style?.icon?.href).toContain('camera.png')
    expect(sphere.shape).toBe('sphere')
    expect(sphere.imagePyramid).toEqual({ tileSize: 256, maxWidth: 60, maxHeight: 30, gridOrigin: 'upperLeft' })
    expect(sphere.viewVolume?.leftFov).toBe(-180)
    expect(doc().warnings).toEqual([])
  })
  it('葉として扱う（子を持たない）。件数・情報・検索・範囲・視点', () => {
    const d = doc()
    const [rect] = photos(d)
    expect(childrenOf(rect)).toEqual([])
    expect(countFeatures(d).photoOverlays).toBe(2)
    const rows = featureInfo(rect)
    expect(rows).toContainEqual(['種類', '写真（PhotoOverlay）'])
    expect(rows).toContainEqual(['形状', 'rectangle'])
    expect(rows.find((r) => r[0] === '写真の位置')?.[1]).toContain('139.701')
    expect(searchDocument(d, 'sphere')).toEqual([{ path: [1], name: 'sphere photo', kind: 'PhotoOverlay' }])
    expect(featureBounds(rect)).toEqual([139.701, 35.691, 139.701, 35.691])
    expect(resolveFlyView(d, [0])).toMatchObject({ kind: 'Camera', heading: 30 }) // 視点（Camera）へ飛ぶ
    expect(placemarkKeys(d, [])).toEqual(['0', '1'])
    expect(placemarkLocator(d)('rectangle photo', 139.701, 35.691)).toEqual([0])
    expect([...visiblePlacemarkKeys(d, { lng: 139.7, lat: 35.69, height: 1000 } as never)].sort()).toEqual(['0', '1'])
  })
})

describe('PhotoOverlay: 保存', () => {
  it('往復（parse → serialize → parse）で、全フィールドが保たれる。省略した値は足さない', () => {
    const a = doc()
    const b = parseKml(serializeKml(a))
    expect(photos(b)).toEqual(photos(a))
    const min = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><PhotoOverlay><name>x</name><Point><coordinates>1,2</coordinates></Point></PhotoOverlay></Document></kml>')
    const out = serializeKml(min)
    expect(out).not.toContain('<shape>')
    expect(out).not.toContain('<ViewVolume>')
    expect(out).not.toContain('<rotation>')
  })
  it('XSD の順序: Icon → rotation → ViewVolume → ImagePyramid → Point → shape', () => {
    const out = serializeKml(doc())
    const at = (s: string) => out.indexOf(s)
    expect(at('<Icon>')).toBeLessThan(at('<rotation>'))
    expect(at('<rotation>')).toBeLessThan(at('<ViewVolume>'))
    expect(at('<ViewVolume>')).toBeLessThan(at('<ImagePyramid>'))
    expect(at('<ImagePyramid>')).toBeLessThan(out.indexOf('<Point>', at('<ImagePyramid>')))
    expect(out.indexOf('<shape>sphere')).toBeGreaterThan(out.indexOf('</ImagePyramid>'))
  })
  it('KMZ の相対パスは、写真の href も書き換える', () => {
    const d = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><PhotoOverlay><Icon><href>files/p.jpg</href></Icon><Point><coordinates>1,2</coordinates></Point></PhotoOverlay></Document></kml>')
    const m = mapRelativeHrefs(d, (h) => `blob:${h}`)
    expect(photos(m)[0].href).toBe('blob:files/p.jpg')
  })
})

describe('Cesium 向け: PhotoOverlay → Placemark', () => {
  it('名前・視点・スタイル・Point を残し、写真固有の要素を除く。Point の無いものは取り除く。無ければ null', () => {
    const out = photoOverlaysToPlacemarks(xml)!
    expect(out).not.toContain('<PhotoOverlay')
    expect(out).not.toContain('<ViewVolume')
    expect(out).not.toContain('<shape>')
    const d = parseKml(out)
    const pms = (d.root as Folder).children
    expect(pms.map((c) => c.kind)).toEqual(['Placemark', 'Placemark'])
    expect(pms[0]).toMatchObject({ name: 'rectangle photo', geometry: { type: 'Point', coordinates: [139.701, 35.691, 0] } })
    expect(pms[0].style?.icon?.href).toContain('camera.png')
    const noPoint = '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><PhotoOverlay><name>x</name></PhotoOverlay></Document></kml>'
    expect(photoOverlaysToPlacemarks(noPoint)).not.toContain('<PhotoOverlay')
    expect(photoOverlaysToPlacemarks('<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>')).toBeNull()
  })
})
