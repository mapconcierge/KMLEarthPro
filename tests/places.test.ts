import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FAVORITE_PLACES, PLACE_PITCH_DEG, createTourQueue, groupByCountry, placeToPose } from '../src/store/placeStore'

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
    expect(at('milan')).toMatchObject({ name: 'ミラノ', country: 'イタリア' })
    expect(FAVORITE_PLACES).toHaveLength(39)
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

describe('観光ツアーの一覧（CSV との対応）', () => {
  const rows = readFileSync('sampledata/TourList/WorldCities_list.csv', 'utf-8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','))

  it('CSV の都市と国が、同じ順で入っている（違うときは node scripts/gen-tour-places.mjs を実行する）', () => {
    expect(FAVORITE_PLACES.map((p) => [p.name, p.country])).toEqual(rows.map((r) => [r[1], r[2]]))
  })

  it('国 ▸ 都市にまとめる（国は最初に出た順。都市は漏れも重複もない）', () => {
    const groups = groupByCountry(FAVORITE_PLACES)
    expect(groups.map((g) => g.country)).toEqual([...new Set(rows.map((r) => r[2]))])
    expect(groups.find((g) => g.country === '日本')!.places.map((p) => p.name)).toEqual(['東京', '大阪', '札幌', '横浜', '名古屋', '京都'])
    expect(groups.flatMap((g) => g.places)).toHaveLength(FAVORITE_PLACES.length)
  })
})

describe('巡回の順番（ランダム）', () => {
  it('全都市を 1 回ずつ出してから次の周に入り、同じ都市は続けない', () => {
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const next = createTourQueue(FAVORITE_PLACES, random)
    let previous = ''
    for (let round = 0; round < 50; round++) {
      const ids = FAVORITE_PLACES.map(() => next().id)
      expect(new Set(ids).size).toBe(FAVORITE_PLACES.length)
      expect(ids[0]).not.toBe(previous)
      previous = ids.at(-1)!
    }
  })
  it('CSV の順ではない', () => {
    const next = createTourQueue(FAVORITE_PLACES, () => 0.5)
    expect(FAVORITE_PLACES.map(() => next().id)).not.toEqual(FAVORITE_PLACES.map((p) => p.id))
  })
})

describe('2 つの視点', () => {
  it('heading 180 のカメラは注視点の北側で、高さは地表からの height', () => {
    const p = { ...FAVORITE_PLACES[0], ground: 2200 }
    const south = placeToPose(p)
    const north = placeToPose(p, 180)
    expect(south.lat).toBeLessThan(p.lat)
    expect(north.lat).toBeGreaterThan(p.lat)
    expect(north.lat - p.lat).toBeCloseTo(p.lat - south.lat, 9)
    expect(north.heading).toBe(180)
    expect(north.height).toBeCloseTo(2200 + p.height, 3)
    expect(north.pitch).toBe(south.pitch)
  })
})
