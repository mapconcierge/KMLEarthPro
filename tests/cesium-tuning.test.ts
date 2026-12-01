import { describe, expect, it } from 'vitest'
import { sseForTilt } from '../src/components/cesiumTuning'

describe('sseForTilt', () => {
  it('40° までは既定の 2、80° 以上で 4、間は線形', () => {
    expect(sseForTilt(0)).toBe(2)
    expect(sseForTilt(40)).toBe(2)
    expect(sseForTilt(60)).toBe(3)
    expect(sseForTilt(80)).toBe(4)
    expect(sseForTilt(90)).toBe(4)
    expect(sseForTilt(-10)).toBe(2)
  })
})
