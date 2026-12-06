import { describe, expect, it } from 'vitest'
import { FAVORITE_PLACES, PLACE_PITCH_DEG, placeToPose } from '../src/store/placeStore'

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

  it('place の経緯度は、カメラの向く先（注視点）。カメラは南に、高さ place.height・伏角 PLACE_PITCH_DEG で置かれる', () => {
    for (const p of FAVORITE_PLACES) {
      const pose = placeToPose(p)
      expect(pose.height, p.name).toBeCloseTo(p.height, 3)
      expect(pose.pitch).toBe(PLACE_PITCH_DEG)
      expect(pose.lng, p.name).toBeCloseTo(p.lng, 9)
      // 水平距離 = 高さ / tan(伏角)。カメラは注視点の南（緯度が小さい側）
      const expected = p.height / Math.tan((-PLACE_PITCH_DEG * Math.PI) / 180)
      expect((p.lat - pose.lat) * 111_320, p.name).toBeGreaterThan(expected * 0.99)
      expect((p.lat - pose.lat) * 111_320, p.name).toBeLessThan(expected * 1.02)
    }
  })
})
