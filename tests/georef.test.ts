import { describe, expect, it } from 'vitest'
import { overlayCorners } from '../src/kml/overlay'
import {
  boxToQuad, centerBox, fitControlPoints, quadFitBox, homography, imageMatrix3d, initialBox, isConvexQuad, leastSquares, moveBox, normalizeRotation, quadToBox, rotateBox, rotateHandle,
  scaleBoxCorner, scaleBoxEdge, solveLinear, type BoxSpec, type ControlPoint, type LngLat, type Quad,
} from '../src/kml/georef'
import type { GroundOverlay } from '../src/kml/types'

const box = (o: Partial<BoxSpec> = {}): BoxSpec => ({ north: 36, south: 35, east: 140, west: 139, rotation: 0, ...o })
const within = (a: LngLat, b: LngLat, d: number) => {
  expect(Math.abs(a[0] - b[0])).toBeLessThan(d)
  expect(Math.abs(a[1] - b[1])).toBeLessThan(d)
}
const near = (a: LngLat, b: LngLat, d = 1e-7) => {
  expect(a[0]).toBeCloseTo(b[0], -Math.log10(d))
  expect(a[1]).toBeCloseTo(b[1], -Math.log10(d))
}

describe('連立 1 次方程式・最小二乗', () => {
  it('solveLinear: 既知の解。特異は null', () => {
    expect(solveLinear([[2, 1], [1, 3]], [5, 10])!.map((x) => Math.round(x * 1e9) / 1e9)).toEqual([1, 3])
    expect(solveLinear([[1, 2], [2, 4]], [1, 2])).toBeNull()
  })
  it('leastSquares: 直線 y = 2x + 1 に、少しずれた点（最小二乗）', () => {
    const A = [[0, 1], [1, 1], [2, 1], [3, 1]]
    const s = leastSquares(A, [1, 3, 5, 7])!
    expect(s[0]).toBeCloseTo(2, 9)
    expect(s[1]).toBeCloseTo(1, 9)
    const t = leastSquares(A, [1.1, 2.9, 5.1, 6.9])!
    expect(t[0]).toBeCloseTo(1.96, 1)
  })
})

describe('矩形（LatLonBox）', () => {
  it('boxToQuad は overlayCorners と同じ 4 隅（回転なし・回転あり・高緯度）。順は 左下・右下・右上・左上', () => {
    for (const b of [box(), box({ rotation: 30 }), box({ north: 71, south: 70, rotation: -50 })]) {
      const q = boxToQuad(b)
      const c = overlayCorners({ kind: 'GroundOverlay', visibility: true, open: false, box: b } as GroundOverlay)! // 左上・右上・右下・左下
      near(q[0], c[3])
      near(q[1], c[2])
      near(q[2], c[1])
      near(q[3], c[0])
    }
  })
  it('moveBox・centerBox', () => {
    expect(moveBox(box(), 0.5, -0.25)).toMatchObject({ north: 35.75, south: 34.75, east: 140.5, west: 139.5 })
    const c = centerBox(box({ rotation: 20 }), [10, 20])
    expect([(c.east + c.west) / 2, (c.north + c.south) / 2]).toEqual([10, 20])
    expect(c.rotation).toBe(20)
  })
  it('隅の拡大縮小: 反対の隅は動かない。右上を右上へ動かすと、その隅がポインターの位置に来る（縦横比を固定しない）', () => {
    const b = box({ north: 35.5, south: 35, east: 139.5, west: 139 })
    const r = scaleBoxCorner(b, 2, [140, 36], false)
    near(boxToQuad(r)[0], [139, 35], 1e-9) // 左下は固定
    near(boxToQuad(r)[2], [140, 36], 1e-9) // 右上はポインターの位置
  })
  it('隅の拡大縮小（回転つき）: 反対の隅が固定', () => {
    const b = box({ rotation: 25 })
    const before = boxToQuad(b)
    const r = scaleBoxCorner(b, 3, [before[3][0] - 0.3, before[3][1] + 0.2], false)
    near(boxToQuad(r)[1], before[1], 1e-9) // 左上を動かす → 右下が固定
  })
  it('縦横比の固定: 幅 / 高さ（等方）が変わらない。ポインターの対角線方向の成分で決まる', () => {
    const b = box({ north: 35.5, south: 35, east: 139.5, west: 139 })
    const ratio = (x: BoxSpec) => ((x.east - x.west) * Math.cos((((x.north + x.south) / 2) * Math.PI) / 180)) / (x.north - x.south)
    const r = scaleBoxCorner(b, 2, [140.5, 35.6], true)
    expect(ratio(r)).toBeCloseTo(ratio(b), 2) // 中心の緯度が変わると cos(lat) も少し変わるので、厳密には一致しない（0.3% 以内）
    expect(r.east - r.west).toBeGreaterThan(b.east - b.west)
    near(boxToQuad(r)[0], [139, 35], 1e-9)
  })
  it('辺の伸縮（回転つき）: 反対の辺は固定。向かい合う隅が動かない', () => {
    const b = box({ rotation: 40 })
    const q = boxToQuad(b)
    const r = scaleBoxEdge(b, 1, [140.8, 35.6]) // 右辺を伸ばす → 左辺（左下・左上）が固定
    // 回転つきの矩形は、4 隅の経度を中心緯度の cos で決めるので、辺の両端を同時に固定はできない（箱の 0.1% 以内。画面で 1 px 未満）
    within(boxToQuad(r)[0], q[0], 3e-3)
    within(boxToQuad(r)[3], q[3], 3e-3)
    expect(r.rotation).toBeCloseTo(40, 9)
    const t = scaleBoxEdge(b, 2, [139.2, 36.9]) // 上辺 → 下辺（左下・右下）が固定
    within(boxToQuad(t)[0], q[0], 3e-3)
    within(boxToQuad(t)[1], q[1], 3e-3)
  })
  it('隅を反対側へ越えても、裏返さず最小の大きさで止まる', () => {
    const r = scaleBoxCorner(box(), 2, [138, 34], false)
    expect(r.east - r.west).toBeGreaterThan(0)
    expect(r.north - r.south).toBeGreaterThan(0)
  })
  it('辺の伸縮: 右辺を動かすと幅だけが変わり、左辺は固定。上辺は高さだけ', () => {
    const r = scaleBoxEdge(box(), 1, [141, 35.5])
    expect(r).toMatchObject({ west: 139, east: 141, north: 36, south: 35 })
    const t = scaleBoxEdge(box(), 2, [139.5, 37])
    expect(t).toMatchObject({ west: 139, east: 140, south: 35, north: 37 })
    const l = scaleBoxEdge(box(), 3, [138, 35.5])
    expect(l).toMatchObject({ west: 138, east: 140 })
  })
  it('回転: 中心から見た向き（北 = 0°）。真上は 0°、真西は 90°（反時計回り）、吸着、回転ハンドルの位置は回転に追従', () => {
    const b = box()
    expect(rotateBox(b, [139.5, 37]).rotation).toBe(0)
    expect(rotateBox(b, [138, 35.5]).rotation).toBe(90)
    expect(rotateBox(b, [139.5 + 0.2, 36.5]).rotation).toBeCloseTo(-9.2, 0) // 右へ傾けると時計回り（負）。等方な度では、東へ 0.2° × cos(35.5°) = 0.163、北へ 1.0
    expect(rotateBox(b, [139.5 + 0.01, 36.5], 0).rotation).not.toBe(0)
    const rot = rotateBox(b, [139.5 - 0.5, 36]) // 左上方向
    const h = rotateHandle(rot, 0.1)
    // ハンドルは、回転した上辺の中点の外側（中心 → ハンドルの向きが、ポインターの向きに近い）
    expect(h[0]).toBeLessThan(139.5)
  })
  it('normalizeRotation', () => {
    expect(normalizeRotation(190)).toBe(-170)
    expect(normalizeRotation(-180)).toBe(180)
    expect(normalizeRotation(360)).toBe(0)
  })
  it('initialBox: 画像の縦横比（幅 / 高さ）で、中心に置く（緯度の cos を考慮）', () => {
    const b = initialBox([139, 60], 0.1, 2)
    const k = Math.cos((60 * Math.PI) / 180)
    expect(((b.east - b.west) * k) / (b.north - b.south)).toBeCloseTo(2, 9)
    expect((b.east + b.west) / 2).toBeCloseTo(139, 9)
  })
})

describe('box ⇄ quad', () => {
  it('回転なし・回転ありの矩形は、往復で戻る', () => {
    for (const b of [box(), box({ rotation: 33 }), box({ north: 61, south: 60, rotation: -120 })]) {
      const r = quadToBox(boxToQuad(b))!
      expect(r.rotation).toBeCloseTo(b.rotation, 6)
      expect(r.north).toBeCloseTo(b.north, 6)
      expect(r.south).toBeCloseTo(b.south, 6)
      expect(r.east).toBeCloseTo(b.east, 6)
      expect(r.west).toBeCloseTo(b.west, 6)
    }
    // 回転なしは、4 隅の値そのまま
    expect(quadToBox(boxToQuad(box()))).toEqual(box())
  })
  it('台形・平行四辺形（斜め）・裏返しは null', () => {
    expect(quadToBox([[139, 35], [140, 35], [139.9, 36], [139.1, 36]])).toBeNull() // 台形
    expect(quadToBox([[139, 35], [140, 35], [140.3, 36], [139.3, 36]])).toBeNull() // 平行四辺形
    expect(quadToBox([[140, 35], [139, 35], [139, 36], [140, 36]])).toBeNull() // 左右反転
  })
  it('isConvexQuad: 凸と、蝶ネクタイ（自己交差）', () => {
    expect(isConvexQuad(boxToQuad(box()))).toBe(true)
    expect(isConvexQuad([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(false)
    expect(isConvexQuad([[0, 0], [1, 0], [2, 0], [0, 1]])).toBe(false) // 一直線を含む
  })
})

describe('quadFitBox（台形 → 近い矩形）', () => {
  it('矩形の 4 隅は、同じ矩形に戻る。台形は、中心・幅・高さの平均の矩形', () => {
    const b = box({ rotation: 25 })
    const r = quadFitBox(boxToQuad(b))
    expect(r.rotation).toBeCloseTo(25, 6)
    expect(r.north - r.south).toBeCloseTo(b.north - b.south, 6)
    const t = quadFitBox([[139, 35], [140, 35], [139.9, 36], [139.1, 36]]) // 下辺 1.0・上辺 0.8 → 幅の平均 0.9（等方）
    expect(t.rotation).toBe(0)
    expect(t.north - t.south).toBeCloseTo(1, 1) // 左右の辺は少し斜め（長さ 1.003）
    expect((t.east + t.west) / 2).toBeCloseTo(139.5, 6)
  })
})

describe('コントロールポイント', () => {
  const W = 800
  const H = 600
  // 既知の配置: 画像（800 × 600 px）を、左下 (139.0, 35.0)・右下 (139.4, 35.0)・左上 (139.0, 35.3)（右上 = (139.4, 35.3)）の長方形（度）に貼る
  const truth = (u: number, v: number): LngLat => [139 + (u / W) * 0.4, 35.3 - (v / H) * 0.3]
  const pt = (u: number, v: number): ControlPoint => {
    const [lng, lat] = truth(u, v)
    return { u, v, lng, lat }
  }
  it('アフィン（3 点）: 既知の配置を正確に復元する。残差はほぼ 0', () => {
    const r = fitControlPoints([pt(100, 100), pt(700, 150), pt(300, 500)], W, H, 'affine')!
    near(r.quad[0], truth(0, H), 1e-9)
    near(r.quad[1], truth(W, H), 1e-9)
    near(r.quad[2], truth(W, 0), 1e-9)
    near(r.quad[3], truth(0, 0), 1e-9)
    for (const d of r.residuals) expect(d).toBeLessThan(1e-3)
  })
  it('回転・ゆがみを含むアフィンも復元（3 点・5 点）', () => {
    const a = (u: number, v: number): LngLat => [139 + 0.0004 * u + 0.0001 * v, 35 + 0.0002 * u - 0.0003 * v + 0.3]
    const mk = (u: number, v: number): ControlPoint => ({ u, v, lng: a(u, v)[0], lat: a(u, v)[1] })
    for (const pts of [[mk(50, 60), mk(700, 80), mk(400, 550)], [mk(50, 60), mk(700, 80), mk(400, 550), mk(120, 400), mk(600, 300)]]) {
      const r = fitControlPoints(pts, W, H, 'affine')!
      near(r.quad[3], a(0, 0), 1e-8)
      near(r.quad[1], a(W, H), 1e-8)
    }
  })
  it('射影（4 点）: 台形（遠近）の変換を復元。5 点（最小二乗）でもほぼ復元', () => {
    // 簡単な射影: (u, v) → 台形
    const proj = (u: number, v: number): LngLat => {
      const x = u / W
      const y = v / H
      const w = 1 + 0.3 * y
      return [139 + (x * 0.4) / w + 0.05 * y * 0, 35.3 - (y * 0.3) / w]
    }
    const mk = (u: number, v: number): ControlPoint => ({ u, v, lng: proj(u, v)[0], lat: proj(u, v)[1] })
    const four = [mk(0, 0), mk(W, 0), mk(W, H), mk(0, H)]
    const r4 = fitControlPoints(four, W, H, 'projective')!
    near(r4.quad[0], proj(0, H), 1e-7)
    near(r4.quad[1], proj(W, H), 1e-7)
    near(r4.quad[2], proj(W, 0), 1e-7)
    const r5 = fitControlPoints([...four, mk(W / 2, H / 2)], W, H, 'projective')!
    near(r5.quad[0], proj(0, H), 1e-6)
    for (const d of r5.residuals) expect(d).toBeLessThan(0.01)
  })
  it('ノイズ（点が 1 つだけ数十 m ずれる）: 最小二乗で、ずれた点の残差が大きく出る', () => {
    const noisy = [pt(100, 100), pt(700, 150), pt(300, 500), pt(650, 520), { ...pt(400, 300), lng: pt(400, 300).lng + 0.0005 }]
    const r = fitControlPoints(noisy, W, H, 'affine')!
    expect(Math.max(...r.residuals)).toBeGreaterThan(5)
    expect(Math.max(...r.residuals)).toBeLessThan(100)
  })
  it('点が足りない・一直線・同じ点は null。射影で隅が裏返る（非凸）も null', () => {
    expect(fitControlPoints([pt(100, 100), pt(700, 150)], W, H, 'affine')).toBeNull()
    expect(fitControlPoints([pt(100, 100), pt(200, 200), pt(300, 300)], W, H, 'affine')).toBeNull() // 一直線
    expect(fitControlPoints([pt(100, 100), pt(100, 100), pt(100, 100)], W, H, 'affine')).toBeNull()
    expect(fitControlPoints([pt(0, 0), pt(W, 0), pt(W, H)], W, H, 'projective')).toBeNull() // 射影は 4 点
    expect(fitControlPoints([pt(0, 0), pt(W, 0), pt(W, H), pt(0, H)], 0, H, 'affine')).toBeNull()
  })
})

describe('画像 → 画面の射影（matrix3d）', () => {
  it('homography: 4 隅が、指定の画面位置に写る（台形・回転）', () => {
    const src: [number, number][] = [[0, 0], [800, 0], [800, 600], [0, 600]]
    const dst: [number, number][] = [[100, 50], [700, 80], [650, 400], [120, 380]]
    const H = homography(src, dst)!
    for (let i = 0; i < 4; i++) {
      const w = H[6] * src[i][0] + H[7] * src[i][1] + H[8]
      expect((H[0] * src[i][0] + H[1] * src[i][1] + H[2]) / w).toBeCloseTo(dst[i][0], 6)
      expect((H[3] * src[i][0] + H[4] * src[i][1] + H[5]) / w).toBeCloseTo(dst[i][1], 6)
    }
  })
  it('imageMatrix3d: 恒等（同じ矩形）は、単位行列に近い。縮退（4 隅が一直線）は null', () => {
    const m = imageMatrix3d(100, 50, [[0, 0], [100, 0], [100, 50], [0, 50]])!
    expect(m).toMatch(/^matrix3d\(/)
    const v = m.slice(9, -1).split(',').map(Number)
    expect(v[0]).toBeCloseTo(1, 9)
    expect(v[5]).toBeCloseTo(1, 9)
    expect(v[12]).toBeCloseTo(0, 9)
    expect(v[15]).toBeCloseTo(1, 9)
    expect(imageMatrix3d(100, 50, [[0, 0], [10, 10], [20, 20], [30, 30]])).toBeNull()
  })
})

describe('4 隅の型', () => {
  it('quad の順（左下・右下・右上・左上）で、boxToQuad の 3 番目は右上', () => {
    const q: Quad = boxToQuad(box())
    expect(q[2]).toEqual([140, 36])
    expect(q[0]).toEqual([139, 35])
  })
})
