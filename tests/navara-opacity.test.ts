import { describe, expect, it } from 'vitest'
import { compensatePolygonOpacity } from '../src/adapters/navara-opacity'

describe('compensatePolygonOpacity', () => {
  it('両端は変えない', () => {
    expect(compensatePolygonOpacity(0)).toBe(0)
    expect(compensatePolygonOpacity(1)).toBe(1)
  })
  it('実測の点を逆引きする', () => {
    expect(compensatePolygonOpacity(0.07)).toBeCloseTo(0.2)
    expect(compensatePolygonOpacity(0.3)).toBeCloseTo(0.6)
    expect(compensatePolygonOpacity(0.52)).toBeCloseTo(0.8)
  })
  it('単調に増え、設定値は欲しい値以上', () => {
    let prev = -1
    for (let d = 0; d <= 1.0001; d += 0.05) {
      const s = compensatePolygonOpacity(d)
      expect(s).toBeGreaterThanOrEqual(prev)
      expect(s).toBeGreaterThanOrEqual(d - 1e-9)
      prev = s
    }
  })
  it('範囲外は丸める', () => {
    expect(compensatePolygonOpacity(-1)).toBe(0)
    expect(compensatePolygonOpacity(2)).toBe(1)
  })
})
