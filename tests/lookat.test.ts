// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { lookAtToPose } from '../src/kml/camera'
import { formatLookAt, lookAtFrom } from '../src/kml/lookat'
import { parseKml } from '../src/kml/parse'

const target = { lng: 139.7454, lat: 35.6586, height: 40 }

describe('lookAtFrom', () => {
  it('lookAtToPose で置いたカメラから、同じ heading・tilt・range が戻る（近距離。楕円体と局所平面の差の範囲）', () => {
    for (const heading of [0, 90, 180, 275]) {
      const pose = lookAtToPose({ longitude: target.lng, latitude: target.lat, altitude: target.height, heading, tilt: 55, range: 2000, altitudeMode: 'absolute' })
      const v = lookAtFrom(pose, target)
      expect(Math.abs(((v.heading - heading + 540) % 360) - 180)).toBeLessThan(0.2)
      expect(v.tilt).toBeCloseTo(55, 0)
      expect(v.range / 2000).toBeCloseTo(1, 2)
    }
  })
  it('真下を見ているときは、tilt 0 でカメラの方位を使う', () => {
    const v = lookAtFrom({ ...target, height: 17_000_040, heading: 30 }, target)
    expect(v.tilt).toBeCloseTo(0, 6)
    expect(v.heading).toBe(30)
    expect(v.range).toBeCloseTo(17_000_000, 0)
  })
})

describe('formatLookAt', () => {
  const v = { longitude: 139.74540001, latitude: 35.6586, altitude: 18.4, heading: 359.99, tilt: 55, range: 2615.4 }
  it('1 行で、末尾の 0 を省く', () => {
    expect(formatLookAt(v)).toBe(
      '<LookAt><longitude>139.7454</longitude><latitude>35.6586</latitude><altitude>18</altitude><heading>0</heading><tilt>55</tilt><range>2615</range><altitudeMode>absolute</altitudeMode></LookAt>',
    )
  })
  it('標高が分からなければ clampToGround', () => {
    expect(formatLookAt({ ...v, altitude: null })).toContain('<altitude>0</altitude>')
    expect(formatLookAt({ ...v, altitude: null })).toContain('<altitudeMode>clampToGround</altitudeMode>')
  })
  it('KML に入れて読み戻せる', () => {
    const doc = parseKml(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${formatLookAt(v)}</Document></kml>`)
    expect(doc.root.view).toMatchObject({ kind: 'LookAt', longitude: 139.7454, latitude: 35.6586, altitude: 18, tilt: 55, range: 2615, altitudeMode: 'absolute' })
  })
})
