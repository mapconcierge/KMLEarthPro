import { describe, expect, it } from 'vitest'
import { makeStars, seededRandom, STAR_COUNT, STAR_TILE_PX } from '../src/adapters/starfield'

describe('星空', () => {
  it('種が同じなら同じ乱数・同じ星（毎回同じ星空）', () => {
    const a = seededRandom(1)
    const b = seededRandom(1)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
    expect(makeStars()).toEqual(makeStars())
    expect(makeStars(10, 512, 7)).not.toEqual(makeStars(10, 512, 8))
  })
  it('星は個数どおり、タイルの内側に収まり、半径・明るさが範囲内。暗い星のほうが多い', () => {
    const stars = makeStars()
    expect(stars).toHaveLength(STAR_COUNT)
    for (const s of stars) {
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.x).toBeLessThan(STAR_TILE_PX)
      expect(s.y).toBeGreaterThanOrEqual(0)
      expect(s.y).toBeLessThan(STAR_TILE_PX)
      expect(s.r).toBeGreaterThanOrEqual(0.35)
      expect(s.r).toBeLessThanOrEqual(1.45)
      expect(s.a).toBeGreaterThanOrEqual(0.25)
      expect(s.a).toBeLessThanOrEqual(1)
    }
    expect(stars.filter((s) => s.a < 0.6).length).toBeGreaterThan(stars.filter((s) => s.a >= 0.6).length)
  })
})
