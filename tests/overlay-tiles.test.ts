import { describe, expect, it } from 'vitest'
import { overlayCorners, type Corners } from '../src/kml/overlay'
import { buildMips, cornersBounds, maxZoomFor, overlayMapping, renderTile, tileBounds, tileTouches, type RGBA } from '../src/kml/overlay-tiles'
import type { GroundOverlay } from '../src/kml/types'

const rgba = (w: number, h: number, px: (x: number, y: number) => [number, number, number, number]): RGBA => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4)
  return { data, width: w, height: h }
}
const at = (t: Uint8ClampedArray, size: number, x: number, y: number) => Array.from(t.slice((y * size + x) * 4, (y * size + x) * 4 + 4))
const RED: [number, number, number, number] = [255, 0, 0, 255]
const BLUE: [number, number, number, number] = [0, 0, 255, 255]
/** 左半分が赤・右半分が青の 2×1 */
const REDBLUE = rgba(2, 1, (x) => (x === 0 ? RED : BLUE))

/** タイル z/x/y の 4 隅（左上・右上・右下・左下） */
const tileCorners = (z: number, x: number, y: number): Corners => {
  const b = tileBounds(z, x, y)
  return [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south]]
}

describe('タイルの範囲', () => {
  it('z0 は世界全体（Web Mercator の緯度の限界 ±85.0511°）、z1 の (1,0) は北東の四半分', () => {
    const w = tileBounds(0, 0, 0)
    expect([w.west, w.east]).toEqual([-180, 180])
    expect(w.north).toBeCloseTo(85.0511287798, 6)
    expect(w.south).toBeCloseTo(-85.0511287798, 6)
    const ne = tileBounds(1, 1, 0)
    expect([ne.west, ne.east, ne.south]).toEqual([0, 180, 0])
    expect(ne.north).toBeCloseTo(85.0511287798, 6)
  })
  it('既知のタイル: 東京駅（139.7671, 35.6812）は z15 の (29105, 12903)〈Slippy map の標準式で別に計算〉', () => {
    const b = tileBounds(15, 29105, 12903)
    expect(139.7671).toBeGreaterThan(b.west)
    expect(139.7671).toBeLessThan(b.east)
    expect(35.6812).toBeGreaterThan(b.south)
    expect(35.6812).toBeLessThan(b.north)
  })
  it('4 隅の外接と、タイルとの重なり判定', () => {
    const c = tileCorners(10, 909, 403)
    expect(cornersBounds(c)).toEqual(tileBounds(10, 909, 403))
    expect(tileTouches(10, 909, 403, c)).toBe(true)
    expect(tileTouches(10, 910, 403, c)).toBe(true) // 隣は辺で接する
    expect(tileTouches(10, 912, 403, c)).toBe(false)
    expect(tileTouches(5, 0, 0, c)).toBe(false)
  })
})

describe('overlayMapping（経緯度 → 画像の u, v）', () => {
  const box: GroundOverlay = { kind: 'GroundOverlay', visibility: true, open: false, box: { north: 35.684, south: 35.68, east: 139.766, west: 139.76, rotation: 30 } }
  const near = (a: number[] | null, b: number[]) => {
    expect(a).not.toBeNull()
    a!.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))
  }

  it('4 隅が単位正方形の隅へ、中心が (0.5, 0.5) へ写る（経度 140° 付近・範囲 数百 m でも精度が落ちない）', () => {
    const c = overlayCorners(box)!
    const m = overlayMapping(c)!
    near(m.uv(...c[0]), [0, 0])
    near(m.uv(...c[1]), [1, 0])
    near(m.uv(...c[2]), [1, 1])
    near(m.uv(...c[3]), [0, 1])
    near(m.uv((c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2), [0.5, 0.5])
  })
  it('LatLonBox（回転あり）は平行四辺形なのでアフィン変換に一致する（辺の中点が 0.5）', () => {
    const c = overlayCorners(box)!
    const m = overlayMapping(c)!
    near(m.uv((c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2), [0.5, 0])
    near(m.uv((c[1][0] + c[2][0]) / 2, (c[1][1] + c[2][1]) / 2), [1, 0.5])
  })
  it('範囲の外は 0..1 に入らない', () => {
    const c: Corners = [[0, 1], [1, 1], [1, 0], [0, 0]]
    const uv = overlayMapping(c)!.uv(2, 0.5)!
    expect(uv[0]).toBeGreaterThan(1)
  })
  it('台形（gx:LatLonQuad）は透視で写り、4 隅は正しく隅へ行く', () => {
    const c: Corners = [[139.761, 35.684], [139.765, 35.684], [139.766, 35.68], [139.76, 35.68]]
    const m = overlayMapping(c)!
    near(m.uv(...c[0]), [0, 0])
    near(m.uv(...c[1]), [1, 0])
    near(m.uv(...c[2]), [1, 1])
    near(m.uv(...c[3]), [0, 1])
  })
  it('縮退（4 隅が同じ点・一直線）は null', () => {
    expect(overlayMapping([[1, 1], [1, 1], [1, 1], [1, 1]])).toBeNull()
    expect(overlayMapping([[0, 0], [1, 0], [2, 0], [3, 0]])).toBeNull()
  })
})

describe('buildMips', () => {
  it('2×2 平均で半分ずつ縮め、1×1 まで作る', () => {
    const m = buildMips(rgba(4, 2, (x) => (x < 2 ? RED : BLUE)))
    expect(m.map((l) => [l.width, l.height])).toEqual([[4, 2], [2, 1], [1, 1]])
    expect(Array.from(m[1].data.slice(0, 4))).toEqual([255, 0, 0, 255])
    expect(Array.from(m[2].data.slice(0, 4)).map(Math.round)).toEqual([128, 0, 128, 255])
  })
  it('奇数サイズは端を繰り返して切り上げる', () => {
    expect(buildMips(rgba(3, 3, () => RED)).map((l) => [l.width, l.height])).toEqual([[3, 3], [2, 2], [1, 1]])
  })
  it('透明な画素の色は混ぜない（アルファで重みづけ）', () => {
    const m = buildMips(rgba(2, 1, (x) => (x === 0 ? RED : [0, 0, 0, 0])))
    const [r, g, b, a] = Array.from(m[1].data.slice(0, 4))
    expect([r, g, b]).toEqual([255, 0, 0]) // 黒く暗くならない
    expect(a).toBe(128) // 127.5 を Uint8ClampedArray が丸める
  })
})

describe('renderTile', () => {
  const Z = 10, X = 909, Y = 403
  const mips = buildMips(REDBLUE)

  it('タイルと同じ範囲に貼ると、左半分が赤・右半分が青（向きが正しい）', () => {
    const c = tileCorners(Z, X, Y)
    const t = renderTile(mips, overlayMapping(c)!, c, Z, X, Y, 64)
    expect(at(t, 64, 8, 32)).toEqual(RED)
    expect(at(t, 64, 56, 32)).toEqual(BLUE)
  })
  it('範囲の外の画素は透明。範囲の半分だけに貼ると、残りが透明', () => {
    const b = tileBounds(Z, X, Y)
    const half: Corners = [[b.west, b.north], [(b.west + b.east) / 2, b.north], [(b.west + b.east) / 2, b.south], [b.west, b.south]]
    const t = renderTile(mips, overlayMapping(half)!, half, Z, X, Y, 64)
    expect(at(t, 64, 8, 32)[3]).toBe(255)
    expect(at(t, 64, 56, 32)).toEqual([0, 0, 0, 0])
  })
  it('重ならないタイルは、全面が透明', () => {
    const c = tileCorners(Z, X, Y)
    const t = renderTile(mips, overlayMapping(c)!, c, Z, X + 5, Y, 32)
    expect(t.every((v) => v === 0)).toBe(true)
  })
  it('4 隅を回した向き（画像の左辺がタイルの下辺）に貼ると、赤が下・青が上', () => {
    const b = tileCorners(Z, X, Y) // 左上・右上・右下・左下
    const rotated: Corners = [b[3], b[0], b[1], b[2]]
    const t = renderTile(mips, overlayMapping(rotated)!, rotated, Z, X, Y, 64)
    expect(at(t, 64, 32, 56)).toEqual(RED)
    expect(at(t, 64, 32, 8)).toEqual(BLUE)
  })
  it('縮小して貼るとき、細かい縞は折り返さず平均色になる（ミップ）', () => {
    const stripes = rgba(256, 1, (x) => (x % 2 ? BLUE : RED))
    const c = tileCorners(Z, X, Y)
    const t = renderTile(buildMips(stripes), overlayMapping(c)!, c, Z, X, Y, 16)
    for (const x of [3, 8, 12]) {
      const [r, , b] = at(t, 16, x, 8)
      expect(r).toBeGreaterThan(90)
      expect(r).toBeLessThan(170)
      expect(b).toBeGreaterThan(90)
      expect(b).toBeLessThan(170)
    }
  })
  it('元画像を拡大するときは、双線形補間でなめらかになる（境目の中間の色が出る）', () => {
    const c = tileCorners(Z, X, Y)
    const t = renderTile(mips, overlayMapping(c)!, c, Z, X, Y, 64)
    const mid = at(t, 64, 31, 32)
    expect(mid[0]).toBeGreaterThan(0)
    expect(mid[2]).toBeGreaterThan(0)
  })
})

describe('maxZoomFor', () => {
  it('ユーザーのサンプル（地上 約 1 m/px）は z17', () => {
    const c: Corners = [[135.4841043813488, 34.74029506108493], [135.5114285399988, 34.74029506108493], [135.5114285399988, 34.72608636738894], [135.4841043813488, 34.72608636738894]]
    expect(maxZoomFor(c, 2522, 1586)).toBe(17)
  })
  it('画素数が 2 倍なら z が 1 上がる。上限は 22、下限は 0', () => {
    const c: Corners = [[139, 35.1], [139.01, 35.1], [139.01, 35.09], [139, 35.09]]
    expect(maxZoomFor(c, 2000, 2000)).toBe(maxZoomFor(c, 1000, 1000) + 1)
    expect(maxZoomFor(c, 1e9, 1e9)).toBe(22)
    expect(maxZoomFor([[-180, 80], [180, 80], [180, -80], [-180, -80]], 4, 4)).toBe(0)
  })
})
