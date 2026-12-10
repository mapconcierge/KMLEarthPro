// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { CameraPose } from '../src/kml/camera'
import { collectElevated, heightAboveGround } from '../src/kml/elevated'
import { parseKml } from '../src/kml/parse'
import { liftOffset, projectPose } from '../src/kml/pose-projection'

const W = 1000
const H = 800

describe('projectPose / liftOffset', () => {
  // 真下を向くカメラ（高さ 3000 m）。地面の点は、画面の中心の真下
  const down: CameraPose = { lng: 139, lat: 35, height: 3000, heading: 0, pitch: -90, roll: 0 }
  it('真下を向くと、真下の点は画面の中心に映る。持ち上げても中心のまま（真上へのずれ）', () => {
    const p = projectPose(down, { lng: 139, lat: 35, height: 0 }, W, H)!
    expect(p.x).toBeCloseTo(W / 2, 3)
    expect(p.y).toBeCloseTo(H / 2, 3)
    expect(p.depth).toBeCloseTo(3000, 0)
    const o = liftOffset(down, 139, 35, 0, 1000, W, H)!
    expect(o.dx).toBeCloseTo(0, 3)
    expect(o.dy).toBeCloseTo(0, 3)
  })
  it('真下視で、中心から外れた点を持ち上げると、画面の中心から放射状に外へずれる（視差）', () => {
    // 東へ約 1 km の点は、画面の右。持ち上げると、さらに右へ（カメラに近づくので拡大される）
    const east = { lng: 139 + 1000 / 91_000, lat: 35 }
    const base = projectPose(down, { ...east, height: 0 }, W, H)!
    expect(base.x).toBeGreaterThan(W / 2)
    const o = liftOffset(down, east.lng, east.lat, 0, 1000, W, H)!
    expect(o.dx).toBeGreaterThan(0)
    expect(Math.abs(o.dy)).toBeLessThan(1e-6 + 0.5)
    // 持ち上げ量に比例して（ほぼ）大きくなる
    const o2 = liftOffset(down, east.lng, east.lat, 0, 2000, W, H)!
    expect(o2.dx).toBeGreaterThan(o.dx)
  })
  it('斜め（伏角 -40°）では、持ち上げた点は、画面の上へずれる。ずれは、近いほど大きい', () => {
    const tilted: CameraPose = { lng: 139, lat: 34.97, height: 1500, heading: 0, pitch: -40, roll: 0 }
    const near = liftOffset(tilted, 139, 34.985, 0, 500, W, H)!
    const far = liftOffset(tilted, 139, 35.1, 0, 500, W, H)!
    expect(near.dy).toBeLessThan(0)
    expect(far.dy).toBeLessThan(0)
    expect(Math.abs(near.dy)).toBeGreaterThan(Math.abs(far.dy))
  })
  it('カメラの後ろの点は null', () => {
    const north: CameraPose = { lng: 139, lat: 35, height: 1000, heading: 0, pitch: -10, roll: 0 }
    expect(projectPose(north, { lng: 139, lat: 34.9, height: 0 }, W, H)).toBeNull()
    expect(liftOffset(north, 139, 34.9, 0, 100, W, H)).toBeNull()
  })
  it('持ち上げ量が 0 ならずれない。逆向き（負）は反対にずれる', () => {
    const tilted: CameraPose = { lng: 139, lat: 34.97, height: 1500, heading: 0, pitch: -40, roll: 0 }
    expect(liftOffset(tilted, 139, 34.985, 0, 0, W, H)).toEqual({ dx: 0, dy: 0 })
    const up = liftOffset(tilted, 139, 34.985, 100, 300, W, H)!
    const dn = liftOffset(tilted, 139, 34.985, 100, -300, W, H)!
    expect(up.dy).toBeLessThan(0)
    expect(dn.dy).toBeGreaterThan(0)
  })
})

describe('collectElevated', () => {
  const geom = (g: string) => `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><name>n</name>${g}</Placemark></Document></kml>`
  it('高度つきの Point（Issue #16 のデータ）: relativeToGround・extrude・高度 2000 m', () => {
    const it = collectElevated(parseKml(geom('<Point><extrude>1</extrude><altitudeMode>relativeToGround</altitudeMode><coordinates>138.7765,35.3650,2000</coordinates></Point>')))
    expect(it).toHaveLength(1)
    expect(it[0]).toMatchObject({ key: '0', kind: 'point', mode: 'relativeToGround', extrude: true, name: 'n' })
    expect(it[0].rings).toEqual([[[138.7765, 35.365, 2000]]])
  })
  it('clamp 系（clampToGround・clampToSeaFloor）は対象外。海底系の relative は relativeToGround 扱い', () => {
    expect(collectElevated(parseKml(geom('<Point><coordinates>1,2,3</coordinates></Point>')))).toHaveLength(0)
    expect(collectElevated(parseKml(geom('<Point><gx:altitudeMode>clampToSeaFloor</gx:altitudeMode><coordinates>1,2,3</coordinates></Point>')))).toHaveLength(0)
    const sea = collectElevated(parseKml(geom('<Point><gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode><coordinates>1,2,3</coordinates></Point>')))
    expect(sea[0].mode).toBe('relativeToGround')
    const abs = collectElevated(parseKml(geom('<LineString><altitudeMode>absolute</altitudeMode><coordinates>1,2,100 3,4,200</coordinates></LineString>')))
    expect(abs[0]).toMatchObject({ kind: 'line', mode: 'absolute' })
  })
  it('Polygon は外周と内側の輪。MultiGeometry は、部品ごと（clamp の部品は除く）。visibility=0 は含めない', () => {
    const poly = collectElevated(
      parseKml(geom('<Polygon><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>0,0,5 1,0,5 1,1,5 0,0,5</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>0.2,0.2,5 0.4,0.2,5 0.4,0.4,5 0.2,0.2,5</coordinates></LinearRing></innerBoundaryIs></Polygon>')),
    )
    expect(poly[0].kind).toBe('polygon')
    expect(poly[0].rings).toHaveLength(2)
    const multi = collectElevated(parseKml(geom('<MultiGeometry><Point><coordinates>1,2,3</coordinates></Point><Point><altitudeMode>absolute</altitudeMode><coordinates>4,5,6</coordinates></Point></MultiGeometry>')))
    expect(multi).toHaveLength(1)
    expect(multi[0].mode).toBe('absolute')
    const hidden = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><visibility>0</visibility><Point><altitudeMode>absolute</altitudeMode><coordinates>1,2,3</coordinates></Point></Placemark></Document></kml>`)
    expect(collectElevated(hidden)).toHaveLength(0)
  })
  it('地面からの高さ: relative は高度のまま、absolute は 高度 − 地表の標高', () => {
    expect(heightAboveGround('relativeToGround', 2000, 800)).toBe(2000)
    expect(heightAboveGround('absolute', 2000, 800)).toBe(1200)
  })
})
