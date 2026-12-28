import { describe, expect, it } from 'vitest'
import { buildGrid, capExtent, degreeLabel, gridStep } from '../src/kml/grid'

const texts = (g: { labels: { text: string }[] }) => g.labels.map((l) => l.text)

describe('緯度経度グリッド', () => {
  it('間隔は、範囲に 4 本以上入る、いちばん広い値', () => {
    expect(gridStep(40, [30, 20, 10, 5])).toBe(10)
    expect(gridStep(3.9, [30, 20, 10, 5, 2, 1, 0.5])).toBe(0.5)
  })
  it('高い視点の範囲は、地平線か画角で決まる。極を含めば全周', () => {
    const mid = capExtent(139.7, 35.6, 2_000_000)
    expect(mid.north - mid.south).toBeGreaterThan(20)
    expect(mid.north - mid.south).toBeLessThan(30)
    expect(mid.east - mid.west).toBeGreaterThan(mid.north - mid.south)
    expect(capExtent(137, 37, 17_000_000)).toMatchObject({ west: -180, east: 180, north: 90 })
  })
  it('度の表示', () => {
    const g = buildGrid({ west: 135, south: 33, east: 141, north: 37 }, 'dd')
    expect(texts(g)).toContain('139°E')
    expect(texts(g)).toContain('35°N')
    expect(g.lines.length).toBe(g.labels.length)
    expect(degreeLabel(-35.55, 'NS', 'dd', 0.05)).toBe('35.55°S')
    expect(degreeLabel(0, 'EW', 'dd', 10)).toBe('0°')
  })
  it('度分秒・度分の表示は、間隔の単位まで', () => {
    expect(degreeLabel(139.5, 'EW', 'dms', 0.5)).toBe('139°30′E')
    expect(degreeLabel(35 + 30 / 60 + 15 / 3600, 'NS', 'dms', 5 / 3600)).toBe('35°30′15″N')
    expect(degreeLabel(35 + 30.5 / 60, 'NS', 'dm', 0.5 / 60)).toBe('35°30.5′N')
    expect(degreeLabel(35, 'NS', 'dms', 1)).toBe('35°N')
  })
  it('日付変更線をまたぐ範囲（経度が 180 を超える値）は、-180〜180 の表示にする', () => {
    const g = buildGrid({ west: 170, south: -5, east: 190, north: 5 }, 'dd')
    expect(texts(g)).toContain('180°')
    expect(texts(g)).toContain('174°W')
    expect(g.lines.every((l) => l.every(([x]) => x >= 170 && x <= 190))).toBe(true)
  })
  it('全周では、-180° と 180° の線を重ねない', () => {
    const g = buildGrid({ west: -180, south: -90, east: 180, north: 90 }, 'dd')
    expect(texts(g).filter((s) => s === '180°')).toHaveLength(1)
    expect(g.lines.every((l) => l.every(([, y]) => Math.abs(y) <= 85))).toBe(true)
  })
  it('UTM の広域は、ゾーンと緯度帯', () => {
    const near = buildGrid({ west: 130, south: 25, east: 150, north: 45 }, 'utm')
    expect(texts(near)).toContain('54S')
    const world = buildGrid({ west: -180, south: -90, east: 180, north: 90 }, 'utm')
    expect(texts(world)).toContain('54')
    expect(texts(world)).toContain('S')
    expect(world.lines.every((l) => l.every(([, y]) => y >= -80 && y <= 84))).toBe(true)
  })
  it('UTM の近距離は、東距・北距の線（切りのよい値）', () => {
    // 東京: 54S、東距 約 39 万 m、北距 約 395 万 m
    const g = buildGrid({ west: 139.7, south: 35.65, east: 139.8, north: 35.72 }, 'utm')
    expect(texts(g)).toContain('54S')
    expect(texts(g)).toContain('388000mE')
    expect(texts(g)).toContain('3950000mN')
  })
  it('MGRS の近距離は、100 km 区画の記号と、区画内の値', () => {
    const g = buildGrid({ west: 139.7, south: 35.65, east: 139.8, north: 35.72 }, 'mgrs')
    expect(texts(g).some((s) => /^54S [A-Z]{2}$/.test(s))).toBe(true)
    expect(texts(g)).toContain('88')
  })
  it('赤道より南の北距は、10,000,000 m を足した値', () => {
    const g = buildGrid({ west: 139.7, south: -35.72, east: 139.8, north: -35.65 }, 'utm')
    expect(texts(g).filter((s) => s.endsWith('mN')).every((s) => Number.parseInt(s) > 6_000_000)).toBe(true)
  })
  it('UTM・MGRS が定義されない極域は、描かない', () => {
    expect(buildGrid({ west: 0, south: 85, east: 10, north: 89 }, 'utm').lines).toEqual([])
  })
})
