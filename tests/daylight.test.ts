import { describe, expect, it } from 'vitest'
import { daylightDate } from '../src/adapters/daylight'

describe('太陽の時刻', () => {
  it('どの経度でも、指定した太陽時になる（既定は正午）', () => {
    for (const lng of [-180, -74, 0, 139.75, 180]) {
      const d = daylightDate(lng)
      const solar = (d.getUTCHours() + d.getUTCMinutes() / 60 + lng / 15 + 24) % 24
      expect(solar).toBeCloseTo(12, 1)
      expect(daylightDate(lng, 9).getTime()).toBe(d.getTime() - 3 * 3_600_000)
    }
  })
})
