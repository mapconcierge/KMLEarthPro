// 緯度経度グリッドの線とラベル（エンジンに依存しない純関数）。
// 単位は、設定の「緯度経度を表示」に合わせる（度・度分秒・度分・UTM・MGRS）。
// UTM のゾーンは、経度 6° ごとの規則どおりに描く（ノルウェー・スヴァールバル周辺の例外は描かない）

import proj4 from 'proj4'
import type { CoordFormat } from '../store/settingsStore'

export interface GridExtent {
  west: number
  south: number
  east: number
  north: number
}

const EARTH_RADIUS = 6_371_000

/**
 * 高い視点（真下を見ている前提）で、カメラの下に見える範囲。地平線と画角の狭いほう（球の近似）。
 * 極を含むときは、経度は全周
 */
export function capExtent(lng: number, lat: number, height: number): GridExtent {
  const angle = (Math.min(Math.acos(EARTH_RADIUS / (EARTH_RADIUS + height)), (height * Math.tan((35 * Math.PI) / 180)) / EARTH_RADIUS) * 180) / Math.PI
  const south = Math.max(lat - angle, -90)
  const north = Math.min(lat + angle, 90)
  if (Math.abs(lat) + angle >= 90) return { west: -180, south, east: 180, north }
  const half = (Math.asin(Math.sin((angle * Math.PI) / 180) / Math.cos((lat * Math.PI) / 180)) * 180) / Math.PI
  return { west: lng - half, south, east: lng + half, north }
}

export interface GridLabel {
  lng: number
  lat: number
  text: string
}

export interface Grid {
  /** 線（経度, 緯度 の列）。長い線は、地表に沿うように細かく分けてある */
  lines: [number, number][][]
  labels: GridLabel[]
}

/** 線を分ける数 */
const SEGMENTS = 64
/** 高緯度の打ち切り（経緯線）。地図の投影が、極まで描けないため */
const MAX_LAT = 85
const UTM_MIN_LAT = -80
const UTM_MAX_LAT = 84
/** これより広い範囲（度）は、UTM・MGRS では、ゾーンと緯度帯だけを描く */
const UTM_DETAIL_SPAN = 8
const BANDS = 'CDEFGHJKLMNPQRSTUVWX'

const MIN = 1 / 60
const SEC = 1 / 3600
const DD_STEPS = [30, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005, 0.0002, 0.0001, 0.00005, 0.00002, 0.00001]
const DEG_STEPS = [30, 15, 10, 5, 2, 1, 30 * MIN, 20 * MIN, 15 * MIN, 10 * MIN, 5 * MIN, 2 * MIN, MIN]
const DMS_STEPS = [...DEG_STEPS, 30 * SEC, 20 * SEC, 15 * SEC, 10 * SEC, 5 * SEC, 2 * SEC, SEC, 0.5 * SEC, 0.2 * SEC, 0.1 * SEC]
const DM_STEPS = [...DEG_STEPS, 0.5 * MIN, 0.2 * MIN, 0.1 * MIN, 0.05 * MIN, 0.02 * MIN, 0.01 * MIN, 0.005 * MIN, 0.002 * MIN, 0.001 * MIN]
const UTM_STEPS = [100_000, 50_000, 20_000, 10_000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1]
const MGRS_STEPS = [100_000, 10_000, 1000, 100, 10, 1]

/** 範囲の中に 4 本以上入る、いちばん広い間隔 */
export const gridStep = (span: number, steps: readonly number[]): number => steps.find((s) => span / s >= 4) ?? steps[steps.length - 1]

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi)
const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180
const segment = (from: [number, number], to: [number, number]): [number, number][] =>
  Array.from({ length: SEGMENTS + 1 }, (_, i) => [from[0] + ((to[0] - from[0]) * i) / SEGMENTS, from[1] + ((to[1] - from[1]) * i) / SEGMENTS])

/** step の倍数（lo〜hi）。多すぎる場合（傾いた視点で、片方向だけ広い範囲）は、打ち切る */
function multiples(lo: number, hi: number, step: number): number[] {
  const first = Math.ceil(lo / step - 1e-9)
  const last = Math.floor(hi / step + 1e-9)
  return Array.from({ length: clamp(last - first + 1, 0, 100) }, (_, i) => (first + i) * step)
}

/** 緯度・経度のラベル。間隔に必要な桁・単位まで */
export function degreeLabel(value: number, hemispheres: string, format: 'dd' | 'dms' | 'dm', step: number): string {
  const abs = Math.abs(value)
  // 0° と、経度の 180° には、N/S・E/W を付けない
  const h = abs < 1e-9 || (hemispheres === 'EW' && Math.abs(abs - 180) < 1e-9) ? '' : hemispheres[value < 0 ? 1 : 0]
  if (format === 'dd') return `${abs.toFixed(Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)))}°${h}`
  // いちばん小さい単位（秒の 1/10・分の 1/1000）の整数にしてから、分ける
  const unit = format === 'dms' ? 36_000 : 60_000
  const total = Math.round(abs * unit)
  const deg = Math.floor(total / unit)
  const rest = total - deg * unit
  const stepUnits = Math.round(step * unit)
  if (stepUnits % unit === 0) return `${deg}°${h}`
  if (format === 'dm') {
    const digits = stepUnits % 1000 === 0 ? 0 : stepUnits % 100 === 0 ? 1 : stepUnits % 10 === 0 ? 2 : 3
    return `${deg}°${(rest / 1000).toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}′${h}`
  }
  const min = String(Math.floor(rest / 600)).padStart(2, '0')
  if (stepUnits % 600 === 0) return `${deg}°${min}′${h}`
  const digits = stepUnits % 10 === 0 ? 0 : 1
  return `${deg}°${min}′${((rest % 600) / 10).toFixed(digits).padStart(digits ? 4 : 2, '0')}″${h}`
}

/** ラベルを置く位置。緯線のラベルは中心の左、経線のラベルは中心の下 */
function labelAt(e: GridExtent, center: [number, number]) {
  return {
    lng: clamp(center[0] - (e.east - e.west) * 0.2, e.west, e.east),
    lat: clamp(center[1] - (e.north - e.south) * 0.2, Math.max(e.south, -75), Math.min(e.north, 75)),
  }
}

function graticule(e: GridExtent, format: 'dd' | 'dms' | 'dm', center: [number, number]): Grid {
  const south = clamp(e.south, -MAX_LAT, MAX_LAT)
  const north = clamp(e.north, -MAX_LAT, MAX_LAT)
  const steps = format === 'dd' ? DD_STEPS : format === 'dms' ? DMS_STEPS : DM_STEPS
  const midLat = (south + north) / 2
  // 経度の幅は、地表の距離にそろえてから、緯度の幅と比べる
  const span = Math.min(north - south, (e.east - e.west) * Math.max(Math.cos((midLat * Math.PI) / 180), 0.2))
  const step = gridStep(span, steps)
  const at = labelAt({ ...e, south, north }, center)
  // 全周のときは、-180° と 180° が同じ線になるので、片方だけ
  const lngs = multiples(e.west, e.east, step).filter((x) => !(e.east - e.west >= 360 && x >= e.west + 360 - 1e-9))
  const lats = multiples(south, north, step)
  return {
    lines: [...lngs.map((x) => segment([x, south], [x, north])), ...lats.map((y) => segment([e.west, y], [e.east, y]))],
    labels: [
      ...lngs.map((x) => ({ lng: x, lat: at.lat, text: degreeLabel(wrapLng(x) === -180 ? 180 : wrapLng(x), 'EW', format, step) })),
      ...lats.map((y) => ({ lng: at.lng, lat: y, text: degreeLabel(y, 'NS', format, step) })),
    ],
  }
}

const bandOf = (lat: number) => BANDS[clamp(Math.floor((lat + 80) / 8), 0, BANDS.length - 1)]
/** 通し番号（経度 -180° から 6° ごと。日付変更線をまたぐと 60 を超える）→ ゾーン番号 */
const zoneNumber = (index: number) => (((index % 60) + 60) % 60) + 1

/** 広域: ゾーンの経線と、緯度帯の緯線 */
function zones(e: GridExtent, south: number, north: number, center: [number, number]): Grid {
  const lngs = multiples(e.west, e.east, 6).filter((x) => !(e.east - e.west >= 360 && x >= e.west + 360 - 1e-9))
  // 緯度帯の境界（-80 から 8° ごと。最後の帯 X だけは 72〜84）
  const lats = [...Array.from({ length: 20 }, (_, i) => -80 + i * 8), 84].filter((y) => y >= south - 1e-9 && y <= north + 1e-9)
  const columns = multiples(Math.floor(e.west / 6) * 6, e.east - 1e-9, 6).map((west) => ({ west, zone: zoneNumber(Math.round((west + 180) / 6)) }))
  const rows = Array.from({ length: 20 }, (_, i) => ({ south: -80 + i * 8, north: i === 19 ? 84 : -72 + i * 8, band: BANDS[i] })).filter((r) => r.north > south && r.south < north)
  const at = labelAt({ ...e, south, north }, center)
  const middle = (a: number, b: number, lo: number, hi: number) => (Math.max(a, lo) + Math.min(b, hi)) / 2
  // 区画が少なければ、区画ごとに「54S」。多ければ、ゾーン番号の列と、緯度帯の行に分ける
  const labels =
    columns.length * rows.length <= 40
      ? columns.flatMap((c) => rows.map((r) => ({ lng: middle(c.west, c.west + 6, e.west, e.east), lat: middle(r.south, r.north, south, north), text: `${c.zone}${r.band}` })))
      : [
          ...columns.map((c) => ({ lng: c.west + 3, lat: at.lat, text: String(c.zone) })),
          ...rows.map((r) => ({ lng: at.lng, lat: middle(r.south, r.north, south, north), text: r.band })),
        ]
  return { lines: [...lngs.map((x) => segment([x, south], [x, north])), ...lats.map((y) => segment([e.west, y], [e.east, y]))], labels }
}

/** 近距離: ゾーンごとの、東距・北距の線。MGRS は、100 km 区画と、区画内の値 */
function metricGrid(e: GridExtent, south: number, north: number, format: 'utm' | 'mgrs', center: [number, number]): Grid {
  const out: Grid = { lines: [], labels: [] }
  const at = labelAt({ ...e, south, north }, center)
  const midLat = (south + north) / 2
  const metres = Math.min((north - south) * 110_540, (e.east - e.west) * 111_320 * Math.cos((midLat * Math.PI) / 180))
  const step = gridStep(metres, format === 'utm' ? UTM_STEPS : MGRS_STEPS)
  const firstZone = Math.floor((e.west + 180) / 6)
  const lastZone = Math.floor((e.east + 180 - 1e-9) / 6)

  for (let index = firstZone; index <= lastZone; index++) {
    const zoneWest = index * 6 - 180
    const west = Math.max(e.west, zoneWest)
    const east = Math.min(e.east, zoneWest + 6)
    if (east <= west) continue
    const zone = zoneNumber(index)
    // 北半球の式のまま使う（赤道より南は、北距が負になる。表示するときに 10,000,000 m を足す）
    const utm = proj4('WGS84', `+proj=utm +zone=${zone} +datum=WGS84 +units=m`)
    const forward = (lng: number, lat: number) => utm.forward([wrapLng(lng), lat]) as [number, number]
    const inverse = (x: number, y: number): [number, number] => {
      const [lng, lat] = utm.inverse([x, y]) as [number, number]
      // 範囲（日付変更線の向こうは 360° ずれた値）に合わせる
      return [lng + 360 * Math.round((zoneWest + 3 - lng) / 360), lat]
    }
    const edge = [west, (west + east) / 2, east].flatMap((lng) => [south, midLat, north].map((lat) => forward(lng, lat)))
    const xs = edge.map((p) => p[0])
    const ys = edge.map((p) => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]

    /** ゾーンと範囲の外に出る点で、線を切る */
    const clip = (points: [number, number][]) => {
      let run: [number, number][] = []
      const flush = () => {
        if (run.length > 1) out.lines.push(run)
        run = []
      }
      for (const p of points) {
        if (p[0] >= west - 1e-9 && p[0] <= east + 1e-9 && p[1] >= south - 1e-9 && p[1] <= north + 1e-9) run.push(p)
        else flush()
      }
      flush()
    }
    const along = (from: [number, number], to: [number, number]) => segment(from, to).map(([x, y]) => inverse(x, y))
    const eastings = multiples(x0, x1, step)
    const northings = multiples(y0, y1, step)
    for (const x of eastings) clip(along([x, y0], [x, y1]))
    for (const y of northings) clip(along([x0, y], [x1, y]))
    // ゾーンの境界
    if (zoneWest >= e.west - 1e-9) out.lines.push(segment([zoneWest, south], [zoneWest, north]))

    const labelLng = clamp(at.lng, west, east)
    const [ax, ay] = forward(labelLng, at.lat)
    const value = (m: number) => {
      // MGRS の区画内の値（10 km・1 km は km の 2 桁、100 m は 3 桁…）
      const digits = Math.max(2, 5 - Math.round(Math.log10(step)))
      return String(Math.floor(((((m % 100_000) + 100_000) % 100_000) + 0.5) / 10 ** (5 - digits))).padStart(digits, '0')
    }
    const inside = (p: [number, number]) => p[0] >= west && p[0] <= east && p[1] >= south && p[1] <= north
    if (format === 'utm' || step < 100_000) {
      for (const x of eastings) {
        const p = inverse(x, ay)
        if (inside(p)) out.labels.push({ lng: p[0], lat: p[1], text: format === 'utm' ? `${Math.round(x)}mE` : value(x) })
      }
      for (const y of northings) {
        const p = inverse(ax, y)
        if (inside(p)) out.labels.push({ lng: p[0], lat: p[1], text: format === 'utm' ? `${Math.round(y < 0 ? y + 10_000_000 : y)}mN` : value(y) })
      }
    }
    if (format === 'utm') {
      out.labels.push({ lng: (west + east) / 2, lat: (at.lat + north) / 2, text: `${zone}${bandOf(midLat)}` })
    } else {
      // 100 km 区画の記号。区画が細かい間隔より大きく、画面に収まらないときは、中心の区画だけ
      const squares = step >= 10_000 ? multiples(x0 - 50_000, x1, 100_000).flatMap((x) => multiples(y0 - 50_000, y1, 100_000).map((y) => inverse(x + 50_000, y + 50_000))) : [[clamp(center[0], west, east), clamp(center[1], south, north)] as [number, number]]
      for (const p of squares) {
        if (!inside(p)) continue
        const m = /^(\d+)([C-X])([A-Z]{2})/.exec(proj4.mgrs.forward([wrapLng(p[0]), p[1]]))
        if (m) out.labels.push({ lng: p[0], lat: p[1], text: `${m[1]}${m[2]} ${m[3]}` })
      }
    }
  }
  return out
}

/**
 * 表示範囲のグリッド。center は、ラベルを寄せる点（省略は範囲の中心）。
 * UTM・MGRS は、定義されない極域（北緯 84° 超・南緯 80° 超）には描かない
 */
export function buildGrid(e: GridExtent, format: CoordFormat, center: [number, number] = [(e.west + e.east) / 2, (e.south + e.north) / 2]): Grid {
  if (!(e.east > e.west && e.north > e.south)) return { lines: [], labels: [] }
  if (format === 'dd' || format === 'dms' || format === 'dm') return graticule(e, format, center)
  const south = clamp(e.south, UTM_MIN_LAT, UTM_MAX_LAT)
  const north = clamp(e.north, UTM_MIN_LAT, UTM_MAX_LAT)
  if (north <= south) return { lines: [], labels: [] }
  return e.east - e.west > UTM_DETAIL_SPAN || north - south > UTM_DETAIL_SPAN ? zones(e, south, north, center) : metricGrid(e, south, north, format, center)
}
