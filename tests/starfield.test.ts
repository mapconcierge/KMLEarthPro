import { describe, expect, it } from 'vitest'
import { cameraBasis, makeStars, projectStars, seededRandom, STAR_COUNT, type Star } from '../src/adapters/starfield'

const star = (dir: [number, number, number]): Star => ({ dir, r: 1, a: 1, color: '255,255,255' })
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2])

describe('星の生成', () => {
  it('種が同じなら同じ乱数・同じ星（毎回同じ星空）', () => {
    const a = seededRandom(1)
    const b = seededRandom(1)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
    expect(makeStars()).toEqual(makeStars())
    expect(makeStars(10, 7)).not.toEqual(makeStars(10, 8))
  })
  it('星は個数どおり、方向は単位ベクトルで、半径・明るさが範囲内。暗い星のほうが多い', () => {
    const stars = makeStars()
    expect(stars).toHaveLength(STAR_COUNT)
    for (const s of stars) {
      expect(len(s.dir)).toBeCloseTo(1, 6)
      expect(s.r).toBeGreaterThanOrEqual(0.4)
      expect(s.r).toBeLessThanOrEqual(1.6)
      expect(s.a).toBeGreaterThanOrEqual(0.3)
      expect(s.a).toBeLessThanOrEqual(1)
    }
    expect(stars.filter((s) => s.a < 0.6).length).toBeGreaterThan(stars.filter((s) => s.a >= 0.6).length)
  })
})

describe('カメラの向き', () => {
  const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6))
  it('(経度0・緯度0)・真北・水平: 前は北（ECEF の +z）、右は東（+y）、上は鉛直上向き（+x）', () => {
    const c = cameraBasis({ lng: 0, lat: 0, bearing: 0, pitch: 90 })
    close(c.forward, [0, 0, 1])
    close(c.right, [0, 1, 0])
    close(c.up, [1, 0, 0])
  })
  it('真下を向くと、前は地心向き（-x）', () => {
    const c = cameraBasis({ lng: 0, lat: 0, bearing: 0, pitch: 0 })
    close(c.forward, [-1, 0, 0])
    for (const v of [c.right, c.up, c.forward]) expect(len(v)).toBeCloseTo(1, 6)
  })
  it('方位 90°（東向き）なら、前は東', () => {
    const c = cameraBasis({ lng: 0, lat: 0, bearing: 90, pitch: 90 })
    close(c.forward, [0, 1, 0])
  })
})

describe('星の投影', () => {
  const W = 800
  const H = 600
  it('前方の星は画面の中心、後ろの星は出ない', () => {
    // 水平・北向き: 前方 = +z（北極方向）
    const pts = projectStars([star([0, 0, 1]), star([0, 0, -1])], { lng: 0, lat: 0, bearing: 0, pitch: 90 }, W, H)
    expect(pts).toHaveLength(1)
    expect(pts[0].x).toBeCloseTo(W / 2, 6)
    expect(pts[0].y).toBeCloseTo(H / 2, 6)
  })
  it('右（東 = +y）にずれた星は、画面の右に出る。上（+x）の星は、画面の上に出る', () => {
    const cam = { lng: 0, lat: 0, bearing: 0, pitch: 90 }
    const r = projectStars([star([0, 0.2, 1])], cam, W, H)[0]
    const u = projectStars([star([0.2, 0, 1])], cam, W, H)[0]
    expect(r.x).toBeGreaterThan(W / 2)
    expect(r.y).toBeCloseTo(H / 2, 6)
    expect(u.y).toBeLessThan(H / 2)
    expect(u.x).toBeCloseTo(W / 2, 6)
  })
  it('縦画角: 画面の上端は、前方から vfov/2 だけ上', () => {
    const half = (50 / 2) * (Math.PI / 180)
    const p = projectStars([star([Math.sin(half), 0, Math.cos(half)])], { lng: 0, lat: 0, bearing: 0, pitch: 90 }, W, H, 50)[0]
    expect(p.y).toBeCloseTo(0, 4)
  })
  it('カメラを回すと、星の画面上の位置が動く（マウス操作に連動する）', () => {
    const s = [star([0.1, 0.1, 0.99])]
    const at = (cam: { lng: number; lat: number; bearing: number; pitch: number }) => projectStars(s, cam, W, H)[0]
    const a = at({ lng: 0, lat: 0, bearing: 0, pitch: 85 })
    const b = at({ lng: 0, lat: 0, bearing: 10, pitch: 85 }) // 方位を回す
    const c = at({ lng: 0, lat: 0, bearing: 0, pitch: 80 }) // 傾ける
    const d = at({ lng: 20, lat: 0, bearing: 0, pitch: 85 }) // 中心を動かす（経度）
    for (const p of [a, b, c, d]) expect(p).toBeDefined()
    for (const p of [b, c, d]) expect(Math.hypot(a.x - p.x, a.y - p.y)).toBeGreaterThan(20)
  })
  it('画面の外の星は含めない', () => {
    expect(projectStars([star([1, 0, 0.5])], { lng: 0, lat: 0, bearing: 0, pitch: 90 }, W, H)).toHaveLength(0)
  })
})
