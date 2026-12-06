import { describe, expect, it } from 'vitest'
import { FAVORITE_PLACES } from '../src/store/placeStore'

describe('FAVORITE_PLACES（観光ツアーの都市）', () => {
  it('ID・名前が重複せず、座標が範囲内', () => {
    expect(new Set(FAVORITE_PLACES.map((p) => p.id)).size).toBe(FAVORITE_PLACES.length)
    expect(new Set(FAVORITE_PLACES.map((p) => p.name)).size).toBe(FAVORITE_PLACES.length)
    for (const p of FAVORITE_PLACES) {
      expect(Math.abs(p.lat), p.name).toBeLessThanOrEqual(90)
      expect(Math.abs(p.lng), p.name).toBeLessThanOrEqual(180)
      expect(p.height, p.name).toBeGreaterThan(0)
    }
  })
  it('既存の都市の座標は、名所の周辺に置き換わっている（東京タワー・エッフェル塔など）', () => {
    const at = (id: string) => FAVORITE_PLACES.find((p) => p.id === id)!
    expect(at('tokyo')).toMatchObject({ lng: 139.7454, lat: 35.6586 })
    expect(at('paris')).toMatchObject({ lng: 2.2945, lat: 48.8584 })
    expect(at('new-york')).toMatchObject({ lng: -73.9855, lat: 40.758 })
    expect(at('osaka')).toMatchObject({ lng: 135.5259, lat: 34.6873 })
    expect(at('milan').name).toBe('ミラノ') // CSV に無い都市は、そのまま残る
    expect(FAVORITE_PLACES).toHaveLength(21)
  })
})
