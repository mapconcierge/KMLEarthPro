import type { Coord, KmlColor, Placemark, Style } from './types'

// パス（LineString の Placemark）の入力・編集に使う、純関数。Google Earth Pro の「パス」に合わせる（既定は、黄色・幅 2、地面に貼る）。

export const DEFAULT_PATH_NAME = '無題 - パス'

/** パスの点。height は、地表の楕円体高（m。画面位置〈project〉に使う）。altitude は、既存の線の元の高度（保存で保つ。新しい点は 0） */
export interface PathPoint {
  lng: number
  lat: number
  height: number
  altitude?: number
}

export interface PathStyleSpec {
  color: string
  opacity: number
  /** 線の幅（px） */
  width: number
}

export const DEFAULT_PATH_STYLE = (): PathStyleSpec => ({ color: '#ffff00', opacity: 1, width: 2 })
export const PATH_WIDTH_MIN = 1
export const PATH_WIDTH_MAX = 20

const color = (hex: string, opacity: number): KmlColor => ({ hex: hex.toLowerCase(), opacity })

/** 線のスタイルの設定値から、Placemark のインライン Style を作る */
export const lineStyleFromSpec = (spec: PathStyleSpec): Style => ({ line: { color: color(spec.color, spec.opacity), width: spec.width } })

/** Placemark のインライン Style から、設定値を読む（無い項目は既定。線のスタイルが無ければ null） */
export function pathSpecFromStyle(style: Style | undefined): PathStyleSpec | null {
  if (!style?.line) return null
  const d = DEFAULT_PATH_STYLE()
  return { color: style.line.color?.hex ?? d.color, opacity: style.line.color?.opacity ?? 1, width: style.line.width ?? 1 }
}

const R = 6_371_008.8 // 地球の平均半径（m）
const rad = (d: number) => (d * Math.PI) / 180

/** 2 点間の距離（m。球面のハーバーサイン） */
export function distanceBetween(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 点を順に結んだ長さ（m）。0・1 点は 0 */
export function pathLength(points: { lng: number; lat: number }[]): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) sum += distanceBetween(points[i - 1], points[i])
  return sum
}

/** 距離の表示（Google Earth Pro の計測に合わせ、1 km 未満は m、以上は km） */
export function formatDistance(m: number): string {
  return m < 1000 ? `${m.toFixed(m < 100 ? 1 : 0)} m` : `${(m / 1000).toFixed(m < 10_000 ? 3 : 2)} km`
}

/** 2 点の中点（経度は、日付変更線をまたぐときも、短い側を通る） */
export function midpoint(a: { lng: number; lat: number; height: number }, b: { lng: number; lat: number; height: number }): { lng: number; lat: number; height: number } {
  let dLng = b.lng - a.lng
  if (dLng > 180) dLng -= 360
  else if (dLng < -180) dLng += 360
  let lng = a.lng + dLng / 2
  if (lng > 180) lng -= 360
  else if (lng < -180) lng += 360
  return { lng, lat: (a.lat + b.lat) / 2, height: (a.height + b.height) / 2 }
}

/** 点（と、選択）の履歴の 1 手。Undo / Redo は、この点の並びを戻す・進める */
export interface PathSnapshot {
  points: PathPoint[]
  selected: number | null
}

/** 履歴の上限（手数） */
export const HISTORY_LIMIT = 200

/** 履歴に積む（上限を超えたら、古いものから捨てる） */
export function pushHistory(past: PathSnapshot[], snap: PathSnapshot): PathSnapshot[] {
  const next = [...past, snap]
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next
}

/** 新しいパス（LineString の Placemark）。座標は [経度, 緯度, 高度]、地面に貼る（clampToGround・tessellate） */
export function newPathPlacemark(name: string, description: string, points: PathPoint[], spec: PathStyleSpec): Placemark {
  return {
    kind: 'Placemark',
    name,
    description: description.trim() ? description : undefined,
    visibility: true,
    open: false,
    style: lineStyleFromSpec(spec),
    geometry: { type: 'LineString', coordinates: pointsToCoords(points), altitudeMode: 'clampToGround', extrude: false, tessellate: true },
  }
}

export const pointsToCoords = (points: PathPoint[]): Coord[] => points.map((p) => [p.lng, p.lat, p.altitude ?? 0])
