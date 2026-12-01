import { describe, expect, it } from 'vitest'
import { projectedRegion, regionActive, type RegionView } from '../src/kml/region'
import type { Region } from '../src/kml/types'

// 傾けた視点を模した簡易の透視投影: 南（手前）ほど大きく、北（遠方）ほど小さい。画面は 1000×600 px、中心は (139.7, 35.7)
const W = 1000, H = 600
const CX = 139.7, CY = 35.7
function perspective(lng: number, lat: number): [number, number] | null {
  const depth = 1 + (lat - (CY - 0.05)) * 8 // 南 0.05° 下で 1、北へ行くほど遠い
  if (depth <= 0.05) return null
  const scale = 20000 / depth
  return [W / 2 + (lng - CX) * scale, H - (lat - (CY - 0.05)) * scale * 0.5 - 20]
}
// 傾きで広がった表示範囲（地平線まで）。従来の計算はこれに画面幅を割り付ける
const view = (project?: RegionView['project']): RegionView => ({ west: 139.0, east: 140.4, south: 35.6, north: 36.2, widthPx: W, heightPx: H, project })
const sq = (lng: number, lat: number, h: number): Region['box'] => ({ west: lng - h, east: lng + h, south: lat - h, north: lat + h, altitudeMode: 'clampToGround' })
const lod = (min: number, max = -1): Region['lod'] => ({ minLodPixels: min, maxLodPixels: max })

describe('projectedRegion / regionActive（画面への投影）', () => {
  it('同じ大きさの範囲でも、手前（南）は大きく、遠方（北）は小さく測る', () => {
    const near = projectedRegion(sq(CX, CY - 0.03, 0.005), view(perspective))!
    const far = projectedRegion(sq(CX, CY + 0.2, 0.005), view(perspective))!
    expect(near.size).toBeGreaterThan(far.size * 2)
  })

  it('Lod: 手前では細かい階層が開き、遠方では開かない（同じ範囲の大きさ）', () => {
    const r = (lat: number): Region => ({ box: sq(CX, lat, 0.01), lod: lod(128) })
    expect(regionActive(r(CY - 0.03), view(perspective))).toBe(true)
    expect(regionActive(r(CY + 0.2), view(perspective))).toBe(false)
  })

  it('画面と重ならない範囲は無効（地平線の外など）', () => {
    expect(regionActive({ box: sq(CX + 5, CY, 0.01) }, view(perspective))).toBe(false)
  })

  it('投影できない（null）ときは、従来の表示範囲への割り付けに戻る', () => {
    const none = view(() => null)
    const legacy = view(undefined)
    const r: Region = { box: sq(CX, CY, 0.05), lod: lod(10) }
    expect(regionActive(r, none)).toBe(regionActive(r, legacy))
    expect(projectedRegion(r.box, none)).toBeNull()
    expect(projectedRegion(r.box, legacy)).toBeNull()
  })

  it('不正な値（NaN・極端に大きい）は、投影を使わない', () => {
    expect(projectedRegion(sq(CX, CY, 0.01), view(() => [Number.NaN, 0]))).toBeNull()
    expect(projectedRegion(sq(CX, CY, 0.01), view(() => [1e9, 0]))).toBeNull()
  })

  it('project が無いビューは、従来どおり（互換）', () => {
    const r: Region = { box: sq(CX, CY, 0.2), lod: lod(0, 100000) }
    expect(regionActive(r, view())).toBe(true)
    expect(regionActive({ box: sq(CX + 5, CY, 0.01) }, view())).toBe(false)
  })
})
