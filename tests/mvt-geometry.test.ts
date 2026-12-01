import { describe, expect, it } from 'vitest'
import { batchPolygonRings, decimateRing, type Pt } from '../src/components/mvtGeometry'

const sq = (x: number, y: number, s: number, cw = true): Pt[] => {
  const r = [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }, { x, y }]
  return cw ? r : [...r].reverse()
}

describe('decimateRing', () => {
  it('間隔が minDist 未満の点を捨て、最初と最後は残す', () => {
    const ring: Pt[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 16 }, { x: 0, y: 0 }]
    // scale 1/16 → px: (0,0) (.06,0) (.125,0) (1,0) (1,1) (0,0)。minDist 0.5 で、近い 2 点は消える
    const out = decimateRing(ring, 1 / 16, 0.5, true)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([0, 0])
    expect(out).toHaveLength(4)
  })
  it('閉じる環は、残りが 3 点未満なら空（1 px に満たない建物）', () => {
    expect(decimateRing(sq(0, 0, 4), 1 / 16, 0.5, true)).toEqual([])
  })
  it('線は 2 点が残れば返す', () => {
    expect(decimateRing([{ x: 0, y: 0 }, { x: 160, y: 0 }], 1 / 16, 0.5, false)).toEqual([[0, 0], [10, 0]])
  })
  it('間引く点が無ければ全部残る', () => {
    expect(decimateRing(sq(0, 0, 160), 1 / 16, 0.5, true)).toHaveLength(5)
  })
})

describe('batchPolygonRings', () => {
  it('外環と穴は同じ塊に入り、塊の点数は上限を超えない（外環ごとに区切る）', () => {
    const outerA = sq(0, 0, 100)
    const holeA = sq(10, 10, 20, false) // 逆向き = 穴
    const outerB = sq(200, 0, 100)
    const outerC = sq(400, 0, 100)
    const batches = batchPolygonRings([outerA, holeA, outerB, outerC], 12) // 1 つの環は 5 点
    // A（外環 + 穴 = 10 点）、B（5 点）、C（5 点）。B + C で 10 点（A とは 15 点で超える）
    expect(batches).toHaveLength(2)
    expect(batches[0]).toEqual([outerA, holeA])
    expect(batches[1]).toEqual([outerB, outerC])
  })
  it('上限が大きければ 1 塊、面積 0 の環は捨てる', () => {
    const flat: Pt[] = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }]
    expect(batchPolygonRings([sq(0, 0, 10), flat, sq(20, 0, 10)], 1000)).toHaveLength(1)
    expect(batchPolygonRings([sq(0, 0, 10), flat, sq(20, 0, 10)], 1000)[0]).toHaveLength(2)
  })
})
