import { describe, expect, it } from 'vitest'
import { blendOver, compositeTile, compositeTileAsync, itemsForTile, regionActiveAtTile, regionPixelSizeAtZoom, type CompositeItem } from '../src/kml/overlay-composite'
import type { Corners } from '../src/kml/overlay'
import { buildMips, overlayMapping, tileBounds, type RGBA } from '../src/kml/overlay-tiles'
import type { Region } from '../src/kml/types'

// 東京駅付近の zoom 14 のタイル
const Z = 14, X = 14552, Y = 6451
const T = tileBounds(Z, X, Y)
const cornersOf = (w: number, s: number, e: number, n: number): Corners => [[w, n], [e, n], [e, s], [w, s]]
// タイル全体を覆う範囲 / タイルの左半分だけ
const FULL = cornersOf(T.west - 0.01, T.south - 0.01, T.east + 0.01, T.north + 0.01)
const LEFT = cornersOf(T.west - 0.01, T.south - 0.01, (T.west + T.east) / 2, T.north + 0.01)

const solid = (r: number, g: number, b: number, a = 255): RGBA => ({ width: 2, height: 2, data: new Uint8ClampedArray([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]) })
function item(corners: Corners, rgba: RGBA, extra: Partial<CompositeItem> = {}): CompositeItem {
  return { corners, mapping: overlayMapping(corners)!, mips: buildMips(rgba), opacity: 1, drawOrder: 0, order: 0, regions: [], visible: true, ...extra }
}
const box = (b: { west: number; south: number; east: number; north: number }): Region['box'] => ({ ...b, altitudeMode: 'clampToGround' })
const px = (data: Uint8ClampedArray, x: number, y: number, size = 8) => Array.from(data.slice((y * size + x) * 4, (y * size + x) * 4 + 4))

describe('regionPixelSizeAtZoom / regionActiveAtTile', () => {
  it('タイルちょうどの範囲は、そのズームで 256 px', () => {
    expect(regionPixelSizeAtZoom(box(T), Z)).toBeCloseTo(256, 3)
    expect(regionPixelSizeAtZoom(box(T), Z + 3)).toBeCloseTo(2048, 2)
  })
  it('Lod: min 以上・max 未満（max=-1 は上限なし）、範囲外のタイルは無効', () => {
    const r = (min: number, max: number): Region => ({ box: box(T), lod: { minLodPixels: min, maxLodPixels: max } })
    expect(regionActiveAtTile(r(128, -1), Z, X, Y)).toBe(true)
    expect(regionActiveAtTile(r(257, -1), Z, X, Y)).toBe(false)
    expect(regionActiveAtTile(r(128, 256), Z, X, Y)).toBe(false) // size=256 は max 未満でない
    expect(regionActiveAtTile(r(128, 2048), Z + 2, X * 4, Y * 4)).toBe(true) // 1024 px
    expect(regionActiveAtTile(r(128, 2048), Z + 3, X * 8, Y * 8)).toBe(false) // 2048 px
    expect(regionActiveAtTile({ box: box(T) }, Z, X + 5, Y)).toBe(false) // Lod なしでも、交差しなければ無効
  })
})

describe('itemsForTile（描くものと順序）', () => {
  it('見えない・触れない・Region 無効のものは除く', () => {
    const ok = item(FULL, solid(255, 0, 0))
    const hidden = item(FULL, solid(0, 255, 0), { visible: false })
    const far = item(cornersOf(10, 10, 10.1, 10.1), solid(0, 0, 255))
    const lod: Region = { box: box(T), lod: { minLodPixels: 100000, maxLodPixels: -1 } }
    const off = item(FULL, solid(9, 9, 9), { regions: [lod] })
    expect(itemsForTile([ok, hidden, far, off], Z, X, Y)).toEqual([ok])
  })
  it('祖先の Region も効く（すべて有効なときだけ）', () => {
    const on: Region = { box: box(T), lod: { minLodPixels: 0, maxLodPixels: -1 } }
    const offr: Region = { box: box(T), lod: { minLodPixels: 100000, maxLodPixels: -1 } }
    expect(itemsForTile([item(FULL, solid(1, 1, 1), { regions: [on, on] })], Z, X, Y)).toHaveLength(1)
    expect(itemsForTile([item(FULL, solid(1, 1, 1), { regions: [on, offr] })], Z, X, Y)).toHaveLength(0)
  })
  it('drawOrder の昇順 → 範囲が大きい（粗い）順 → 登録順', () => {
    const big = item(FULL, solid(1, 0, 0), { order: 1 })
    const small = item(LEFT, solid(2, 0, 0), { order: 0 })
    const top = item(LEFT, solid(3, 0, 0), { order: 2, drawOrder: 5 })
    expect(itemsForTile([small, top, big], Z, X, Y)).toEqual([big, small, top])
    const a = item(LEFT, solid(4, 0, 0), { order: 3 })
    const b = item(LEFT, solid(5, 0, 0), { order: 4 })
    expect(itemsForTile([b, a], Z, X, Y)).toEqual([a, b])
  })
})

describe('blendOver / compositeTile', () => {
  it('不透明は上書き、半透明は over の式どおり', () => {
    const dst = new Uint8ClampedArray([255, 0, 0, 255])
    blendOver(dst, new Uint8ClampedArray([0, 0, 255, 255]), 0.5)
    expect(Array.from(dst)).toEqual([128, 0, 128, 255])
    const empty = new Uint8ClampedArray(4)
    blendOver(empty, new Uint8ClampedArray([10, 20, 30, 255]), 0.5)
    expect(Array.from(empty)).toEqual([10, 20, 30, 128])
    const keep = new Uint8ClampedArray([1, 2, 3, 255])
    blendOver(keep, new Uint8ClampedArray([9, 9, 9, 0]), 1)
    expect(Array.from(keep)).toEqual([1, 2, 3, 255])
  })
  it('後（細かい）のものが上に重なり、触れないところは粗いものが残る', () => {
    const coarse = item(FULL, solid(255, 0, 0), { order: 0 })
    const fine = item(LEFT, solid(0, 0, 255), { order: 1 })
    const out = compositeTile([coarse, fine], Z, X, Y, 8)!
    expect(px(out, 1, 4)).toEqual([0, 0, 255, 255]) // 左半分は細かい青
    expect(px(out, 6, 4)).toEqual([255, 0, 0, 255]) // 右半分は粗い赤
  })
  it('有効なものが無ければ null', () => {
    expect(compositeTile([item(cornersOf(10, 10, 10.1, 10.1), solid(1, 1, 1))], Z, X, Y, 8)).toBeNull()
    expect(compositeTile([], Z, X, Y, 8)).toBeNull()
  })
  it('不透明度が掛かる', () => {
    const out = compositeTile([item(FULL, solid(255, 0, 0), { opacity: 0.5 })], Z, X, Y, 8)!
    expect(px(out, 4, 4)[3]).toBe(128)
  })
})

describe('compositeTileAsync（遅延読み込み）', () => {
  const lazy = (corners: Corners, rgba: RGBA | null, calls: { n: number }): CompositeItem => {
    const it = item(corners, solid(0, 0, 0), { mips: [] })
    it.ensureLoaded = async () => {
      calls.n++
      if (!rgba) return false
      it.mips.push(...buildMips(rgba))
      return true
    }
    return it
  }
  it('タイルに描く項目だけ読み込み、同期版と同じ結果を返す', async () => {
    const a = { n: 0 }, far = { n: 0 }
    const hit = lazy(FULL, solid(255, 0, 0), a)
    const miss = lazy(cornersOf(T.west + 10, T.south + 10, T.east + 11, T.north + 11), solid(0, 255, 0), far)
    const out = await compositeTileAsync([hit, miss], Z, X, Y, 8)
    expect(far.n).toBe(0)
    expect(a.n).toBe(1)
    expect(px(out!, 4, 4)).toEqual(px(compositeTile([item(FULL, solid(255, 0, 0))], Z, X, Y, 8)!, 4, 4))
  })
  it('読めなかった項目は飛ばし、全部読めなければ null', async () => {
    const calls = { n: 0 }
    const ok = lazy(LEFT, solid(0, 0, 255), calls)
    const bad = lazy(FULL, null, calls)
    const out = await compositeTileAsync([bad, ok], Z, X, Y, 8)
    expect(px(out!, 0, 4)[2]).toBe(255)
    expect(await compositeTileAsync([bad], Z, X, Y, 8)).toBeNull()
  })
})
