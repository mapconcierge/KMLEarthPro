// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { ALTITUDE_MODES, canExtrude, canTessellate, isClamp, isRelative, isSeaFloor, parseAltitudeMode, toGroundMode, withAltitudeMode, DEFAULT_GEOM_ALTITUDE } from '../src/kml/altitude-mode'
import { elevatedGeometries, hasElevatedGeometry, resolveAltitudes, resolveKmlAltitudes, type HeightSources } from '../src/kml/altitude'
import { updatePlacemarkAt } from '../src/kml/doc-edit'
import { newPlacemark, DEFAULT_STYLE_SPEC } from '../src/kml/placemark-style'
import { DEFAULT_PATH_ALTITUDE, DEFAULT_PATH_STYLE, newPathPlacemark, newPolygonPlacemark, pointsToCoords } from '../src/kml/path'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { validateKmlSemantics } from '../src/kml/validate'
import type { AltitudeMode, KmlDocument, Placemark } from '../src/kml/types'
import { validateKmlXsd } from './xsd'

const MODES: AltitudeMode[] = ['clampToGround', 'relativeToGround', 'absolute', 'clampToSeaFloor', 'relativeToSeaFloor']
const doc = (children: Placemark[]): KmlDocument => ({ root: { kind: 'Document', name: 'd', visibility: true, open: true, children }, styles: {}, styleMaps: {}, warnings: [] }) as unknown as KmlDocument
const pts = [{ lng: 139, lat: 35, height: 0 }, { lng: 139.1, lat: 35, height: 0 }, { lng: 139.1, lat: 35.1, height: 0 }]

describe('高度モードの判定（5 種）', () => {
  it('5 種が並び、文字列から読める（不明は clampToGround）', () => {
    expect(ALTITUDE_MODES.map((m) => m.value)).toEqual(['clampToGround', 'relativeToGround', 'absolute', 'clampToSeaFloor', 'relativeToSeaFloor'])
    for (const m of MODES) expect(parseAltitudeMode(m)).toBe(m)
    expect(parseAltitudeMode('bogus')).toBe('clampToGround')
    expect(parseAltitudeMode(undefined)).toBe('clampToGround')
  })
  it('clamp 系・relative 系・海底系・地表系への置き換え', () => {
    expect(MODES.filter(isClamp)).toEqual(['clampToGround', 'clampToSeaFloor'])
    expect(MODES.filter(isRelative)).toEqual(['relativeToGround', 'relativeToSeaFloor'])
    expect(MODES.filter(isSeaFloor)).toEqual(['clampToSeaFloor', 'relativeToSeaFloor'])
    expect(MODES.map(toGroundMode)).toEqual(['clampToGround', 'relativeToGround', 'absolute', 'clampToGround', 'relativeToGround'])
  })
  it('extrude は clamp 系以外、tessellate は clamp 系のみ', () => {
    expect(MODES.filter(canExtrude)).toEqual(['relativeToGround', 'absolute', 'relativeToSeaFloor'])
    expect(MODES.filter(canTessellate)).toEqual(['clampToGround', 'clampToSeaFloor'])
  })
  it('モードの切替で、extrude・tessellate が連動する', () => {
    const base = DEFAULT_GEOM_ALTITUDE()
    const rel = withAltitudeMode(base, 'relativeToGround')
    expect(rel).toEqual({ altitudeMode: 'relativeToGround', extrude: false, tessellate: false })
    const ext = withAltitudeMode({ ...rel, extrude: true }, 'absolute')
    expect(ext.extrude).toBe(true)
    expect(withAltitudeMode({ ...ext, tessellate: false }, 'clampToSeaFloor')).toEqual({ altitudeMode: 'clampToSeaFloor', extrude: false, tessellate: true })
    expect(withAltitudeMode({ altitudeMode: 'clampToGround', extrude: false, tessellate: false }, 'clampToSeaFloor').tessellate).toBe(false)
  })
})

describe('保存・読み込み（gx:altitudeMode）', () => {
  for (const mode of MODES) {
    it(`${mode}: Point・LineString・Polygon が、保存して読み直すと同じ。XSD・意味検査に適合する`, async () => {
      const alt = { altitudeMode: mode, extrude: canExtrude(mode), altitude: 123 }
      const pm = newPlacemark('p', '', 139, 35, DEFAULT_STYLE_SPEC(), alt)
      const pathAlt = { altitudeMode: mode, extrude: canExtrude(mode), tessellate: canTessellate(mode), altitude: 50 }
      const line = newPathPlacemark('l', '', pts, DEFAULT_PATH_STYLE(), pathAlt)
      const poly = newPolygonPlacemark('g', '', pts, DEFAULT_PATH_STYLE(), pathAlt)
      const out = serializeKml(doc([pm, line, poly]))
      const sea = mode === 'clampToSeaFloor' || mode === 'relativeToSeaFloor'
      expect(out.includes('<gx:altitudeMode>' + mode + '</gx:altitudeMode>')).toBe(sea)
      expect(out.includes('xmlns:gx=')).toBe(sea)
      if (mode !== 'clampToGround') expect(out.includes('<altitudeMode>')).toBe(!sea)
      const back = parseKml(out)
      const geoms = (back.root.children as Placemark[]).map((p) => p.geometry!)
      for (const g of geoms) expect(g).toMatchObject({ altitudeMode: mode })
      expect(geoms[0]).toMatchObject({ type: 'Point', coordinates: [139, 35, 123], extrude: canExtrude(mode) })
      expect(geoms[1]).toMatchObject({ type: 'LineString', tessellate: canTessellate(mode), extrude: canExtrude(mode) })
      expect(parseKml(serializeKml(back))).toEqual(back)
      expect(validateKmlSemantics(out)).toEqual([])
      // OGC の KML 2.2 XSD には gx 拡張（gx:altitudeMode）が無いので、XSD 検証は、gx を使わない 3 種だけ
      if (!sea) expect((await validateKmlXsd(out, mode)).errors).toEqual([])
    })
  }
  it('gx:altitudeMode と altitudeMode が併記されたら、gx を優先して読む', () => {
    const x = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><Point><altitudeMode>relativeToGround</altitudeMode><gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode><coordinates>1,2,3</coordinates></Point></Placemark></Document></kml>`
    expect((parseKml(x).root.children[0] as Placemark).geometry).toMatchObject({ altitudeMode: 'relativeToSeaFloor' })
  })
  it('視点（LookAt）・Region の海底系も、gx で書いて読み戻せる', () => {
    const x = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><LookAt><longitude>1</longitude><latitude>2</latitude><altitude>3</altitude><range>10</range><gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode></LookAt></Document></kml>`
    const d = parseKml(x)
    expect(d.root.view).toMatchObject({ altitudeMode: 'relativeToSeaFloor' })
    const out = serializeKml(d)
    expect(out).toContain('<gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode>')
    expect(out).toContain('xmlns:gx=')
  })
})

describe('検査（validate）: extrude は clamp 系以外、tessellate は clamp 系のみ', () => {
  const v = (geom: string) => validateKmlSemantics(`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><name>n</name><LineString>${geom}<coordinates>0,0,0 1,1,0</coordinates></LineString></Placemark></Document></kml>`).map((i) => i.rule)
  it('relativeToSeaFloor の extrude は適合、clampToSeaFloor の extrude は不適合', () => {
    expect(v('<extrude>1</extrude><gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode>')).toEqual([])
    expect(v('<extrude>1</extrude><gx:altitudeMode>clampToSeaFloor</gx:altitudeMode>')).toEqual(['KML-V002'])
  })
  it('clampToSeaFloor の tessellate は適合、relativeToSeaFloor の tessellate は不適合', () => {
    expect(v('<tessellate>1</tessellate><gx:altitudeMode>clampToSeaFloor</gx:altitudeMode>')).toEqual([])
    expect(v('<tessellate>1</tessellate><gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode>')).toEqual(['KML-V003'])
  })
})

describe('描画への解決（海底系は、対応する地表系として扱う）', () => {
  const N = 36
  const GROUND = 40
  const src: HeightSources = { geoid: async () => N, terrain: async (p) => p.map(() => GROUND) }
  const geomKml = (mode: AltitudeMode) => serializeKml(doc([newPlacemark('p', '', 139, 35, DEFAULT_STYLE_SPEC(), { altitudeMode: mode, extrude: false, altitude: 100 })]))
  it('relativeToSeaFloor は relativeToGround と同じ高さ、clampToSeaFloor は解決対象外', async () => {
    const rel = await resolveAltitudes(parseKml(geomKml('relativeToSeaFloor')), src)
    const g = (rel.root.children[0] as Placemark).geometry as { coordinates: number[]; altitudeMode: string }
    expect(g.coordinates[2]).toBe(100 + GROUND)
    expect(g.altitudeMode).toBe('absolute')
    expect(elevatedGeometries(parseKml(geomKml('clampToSeaFloor')))).toHaveLength(0)
    expect(elevatedGeometries(parseKml(geomKml('relativeToSeaFloor')))).toHaveLength(1)
  })
  it('Cesium 向けの変換: relativeToSeaFloor は absolute（楕円体高）、clampToSeaFloor は clampToGround になり、gx:altitudeMode は残らない', async () => {
    const rel = (await resolveKmlAltitudes(geomKml('relativeToSeaFloor'), src))!
    expect(rel).not.toContain('gx:altitudeMode')
    const relDoc = parseKml(rel)
    expect((relDoc.root.children[0] as Placemark).geometry).toMatchObject({ altitudeMode: 'absolute', coordinates: [139, 35, 100 + GROUND] })
    expect(hasElevatedGeometry(geomKml('clampToSeaFloor'))).toBe(true)
    const clamp = (await resolveKmlAltitudes(geomKml('clampToSeaFloor'), src))!
    expect(clamp).not.toContain('gx:altitudeMode')
    expect((parseKml(clamp).root.children[0] as Placemark).geometry).toMatchObject({ altitudeMode: 'clampToGround', coordinates: [139, 35, 100] })
  })
})

describe('編集（updatePlacemarkAt）と生成', () => {
  const polyDoc = () => doc([newPolygonPlacemark('g', '', pts, DEFAULT_PATH_STYLE()), newPathPlacemark('l', '', pts, DEFAULT_PATH_STYLE()), newPlacemark('p', '', 1, 2, DEFAULT_STYLE_SPEC())])
  const geomAt = (d: KmlDocument, i: number) => (d.root.children[i] as Placemark).geometry as never as Record<string, unknown>
  it('Point: モード・高度・extrude を書き換える。clamp 系にすると extrude は外れる', () => {
    const d = updatePlacemarkAt(polyDoc(), [2], { name: 'p', description: '', altitudeMode: 'relativeToGround', altitude: 500, extrude: true })!
    expect(geomAt(d, 2)).toMatchObject({ altitudeMode: 'relativeToGround', coordinates: [1, 2, 500], extrude: true })
    const e = updatePlacemarkAt(d, [2], { name: 'p', description: '', altitudeMode: 'clampToSeaFloor', extrude: true })!
    expect(geomAt(e, 2)).toMatchObject({ altitudeMode: 'clampToSeaFloor', extrude: false, coordinates: [1, 2, 500] })
  })
  it('LineString: 全点の高度を上書きし、tessellate は非 clamp で外れる。高度を渡さなければ各点の高度を保つ', () => {
    const base = doc([newPathPlacemark('l', '', [{ ...pts[0], altitude: 1 }, { ...pts[1], altitude: 2 }], DEFAULT_PATH_STYLE(), { ...DEFAULT_PATH_ALTITUDE(), altitude: null })])
    const keep = updatePlacemarkAt(base, [0], { name: 'l', description: '', altitudeMode: 'absolute', tessellate: true })!
    expect(geomAt(keep, 0)).toMatchObject({ altitudeMode: 'absolute', tessellate: false })
    expect((geomAt(keep, 0).coordinates as number[][]).map((c) => c[2])).toEqual([1, 2])
    const all = updatePlacemarkAt(base, [0], { name: 'l', description: '', altitudeMode: 'relativeToSeaFloor', altitude: 70, extrude: true })!
    expect((geomAt(all, 0).coordinates as number[][]).map((c) => c[2])).toEqual([70, 70])
    expect(geomAt(all, 0)).toMatchObject({ altitudeMode: 'relativeToSeaFloor', extrude: true, tessellate: false })
  })
  it('Polygon: 外周（閉じた点を含む）と内側の輪の高度を上書きする', () => {
    const d = updatePlacemarkAt(polyDoc(), [0], { name: 'g', description: '', altitudeMode: 'relativeToGround', altitude: 30, extrude: true })!
    const g = geomAt(d, 0) as { outer: number[][]; inner: number[][][] }
    expect(g.outer.length).toBe(4)
    expect(g.outer.every((c) => c[2] === 30)).toBe(true)
    expect(geomAt(d, 0)).toMatchObject({ altitudeMode: 'relativeToGround', extrude: true, tessellate: false })
  })
  it('何も指定しなければ、ジオメトリは変わらない', () => {
    const d = polyDoc()
    const e = updatePlacemarkAt(d, [0], { name: 'g2', description: '' })!
    expect(geomAt(e, 0)).toEqual(geomAt(d, 0))
  })
  it('パス・ポリゴンの生成: 既定は clampToGround・tessellate・高度 0。pointsToCoords は高度を上書きできる', () => {
    expect(geomAt(polyDoc(), 1)).toMatchObject({ altitudeMode: 'clampToGround', tessellate: true, extrude: false })
    expect(DEFAULT_PATH_ALTITUDE()).toEqual({ altitudeMode: 'clampToGround', extrude: false, tessellate: true, altitude: 0 })
    expect(pointsToCoords([{ ...pts[0], altitude: 5 }], 9)).toEqual([[139, 35, 9]])
    expect(pointsToCoords([{ ...pts[0], altitude: 5 }], null)).toEqual([[139, 35, 5]])
    expect(pointsToCoords([pts[0]])).toEqual([[139, 35, 0]])
  })
})
