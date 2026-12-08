import { DEFAULT_GEOM_ALTITUDE, type GeomAltitudeSpec } from './altitude-mode'
import type { Coord, KmlColor, Placemark, Style } from './types'

// パス（LineString の Placemark）の入力・編集に使う、純関数。Google Earth Pro の「パス」に合わせる（既定は、黄色・幅 2、地面に貼る）。

export const DEFAULT_PATH_NAME = '無題 - パス'
export const DEFAULT_POLYGON_NAME = '無題 - ポリゴン'

/** 描く形: 線（パス。開いた折れ線）か、ポリゴン（閉じた輪） */
export type PathShape = 'line' | 'polygon'
/** 確定に必要な最小の点の数（線は 2、ポリゴンは 3） */
export const minPoints = (shape: PathShape): number => (shape === 'polygon' ? 3 : 2)

/** パスの点。height は、地表の楕円体高（m。画面位置〈project〉に使う）。altitude は、既存の線の元の高度（保存で保つ。新しい点は 0） */
export interface PathPoint {
  lng: number
  lat: number
  height: number
  altitude?: number
}

export interface PathStyleSpec {
  /** 線（ポリゴンでは、輪郭線）の色・不透明度・幅（px） */
  color: string
  opacity: number
  width: number
  /** ポリゴンだけ: 塗りつぶし（色・不透明度）と、塗りつぶし・輪郭線のオン/オフ */
  fillColor: string
  fillOpacity: number
  fill: boolean
  outline: boolean
}

export const DEFAULT_PATH_STYLE = (): PathStyleSpec => ({ color: '#ffff00', opacity: 1, width: 2, fillColor: '#ffff00', fillOpacity: 0.4, fill: true, outline: true })
export const PATH_WIDTH_MIN = 1
export const PATH_WIDTH_MAX = 20

const color = (hex: string, opacity: number): KmlColor => ({ hex: hex.toLowerCase(), opacity })

/** スタイルの設定値から、Placemark のインライン Style を作る（線は line。ポリゴンは、塗りと輪郭のオン/オフ〈poly〉も） */
export const lineStyleFromSpec = (spec: PathStyleSpec, shape: PathShape = 'line'): Style => ({
  line: { color: color(spec.color, spec.opacity), width: spec.width },
  ...(shape === 'polygon' ? { poly: { color: color(spec.fillColor, spec.fillOpacity), fill: spec.fill, outline: spec.outline } } : {}),
})

/** Placemark のインライン Style から、設定値を読む（無い項目は既定。線・ポリゴンのスタイルが無ければ null） */
export function pathSpecFromStyle(style: Style | undefined): PathStyleSpec | null {
  if (!style?.line && !style?.poly) return null
  const d = DEFAULT_PATH_STYLE()
  return {
    color: style.line?.color?.hex ?? d.color,
    opacity: style.line?.color?.opacity ?? 1,
    width: style.line?.width ?? 1,
    fillColor: style.poly?.color?.hex ?? d.fillColor,
    fillOpacity: style.poly?.color?.opacity ?? 1,
    fill: style.poly?.fill !== false,
    outline: style.poly?.outline !== false,
  }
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

/** 点を順に結んだ長さ（m）。0・1 点は 0。closed なら、最後の点から最初の点へも結ぶ（ポリゴンの周囲長） */
export function pathLength(points: { lng: number; lat: number }[], closed = false): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) sum += distanceBetween(points[i - 1], points[i])
  if (closed && points.length >= 3) sum += distanceBetween(points[points.length - 1], points[0])
  return sum
}

/** ポリゴンの面積（m²。球面上の多角形。3 点未満は 0）。Chamberlain–Duquette の式 */
export function polygonArea(points: { lng: number; lat: number }[]): number {
  if (points.length < 3) return 0
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    let dLng = rad(b.lng - a.lng)
    if (dLng > Math.PI) dLng -= 2 * Math.PI
    else if (dLng < -Math.PI) dLng += 2 * Math.PI
    sum += dLng * (2 + Math.sin(rad(a.lat)) + Math.sin(rad(b.lat)))
  }
  return Math.abs((sum * R * R) / 2)
}

/** 面積の表示（1 km² 未満は m²、以上は km²） */
export function formatArea(m2: number): string {
  return m2 < 1_000_000 ? `${Math.round(m2).toLocaleString('en-US')} m²` : `${(m2 / 1_000_000).toFixed(m2 < 10_000_000 ? 3 : 2)} km²`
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

/**
 * パス・ポリゴンの高度の指定（高度モード・extrude・tessellate と、全点に当てる高度）。
 * altitude が null のときは、全点を上書きしない（各点の元の高度を保つ。点ごとに高度が違う既存の線）
 */
export interface PathGeomAltitude extends GeomAltitudeSpec {
  altitude: number | null
}
export const DEFAULT_PATH_ALTITUDE = (): PathGeomAltitude => ({ ...DEFAULT_GEOM_ALTITUDE(), altitude: 0 })

/** 新しいパス（LineString の Placemark）。座標は [経度, 緯度, 高度]。既定は、地面に貼る（clampToGround・tessellate） */
export function newPathPlacemark(name: string, description: string, points: PathPoint[], spec: PathStyleSpec, alt: PathGeomAltitude = { ...DEFAULT_PATH_ALTITUDE(), altitude: null }): Placemark {
  return {
    kind: 'Placemark',
    name,
    description: description.trim() ? description : undefined,
    visibility: true,
    open: false,
    style: lineStyleFromSpec(spec),
    geometry: { type: 'LineString', coordinates: pointsToCoords(points, alt.altitude), altitudeMode: alt.altitudeMode, extrude: alt.extrude, tessellate: alt.tessellate },
  }
}

/** 点を座標にする。altitude（数値）を渡すと、全点をその高度にする。null / 省略なら、各点の高度（無ければ 0） */
export const pointsToCoords = (points: PathPoint[], altitude?: number | null): Coord[] => points.map((p) => [p.lng, p.lat, altitude ?? p.altitude ?? 0])

/** ポリゴンの輪（KML は、最初の点を最後にも置いた閉じた輪）。すでに閉じていればそのまま */
export function closeRing(coords: Coord[]): Coord[] {
  if (coords.length === 0) return coords
  const a = coords[0]
  const b = coords[coords.length - 1]
  return coords.length > 1 && a[0] === b[0] && a[1] === b[1] ? coords : [...coords, [a[0], a[1], a[2]]]
}

/** 閉じた輪から、編集用の点（最後の、最初と同じ点を除く） */
export function openRing(coords: Coord[]): Coord[] {
  const a = coords[0]
  const b = coords[coords.length - 1]
  return coords.length > 3 && a[0] === b[0] && a[1] === b[1] ? coords.slice(0, -1) : coords
}

/** 新しいポリゴン（Polygon の Placemark）。外周だけ（内側の輪なし）。地面に貼る（clampToGround・tessellate） */
export function newPolygonPlacemark(name: string, description: string, points: PathPoint[], spec: PathStyleSpec, alt: PathGeomAltitude = { ...DEFAULT_PATH_ALTITUDE(), altitude: null }): Placemark {
  return {
    kind: 'Placemark',
    name,
    description: description.trim() ? description : undefined,
    visibility: true,
    open: false,
    style: lineStyleFromSpec(spec, 'polygon'),
    geometry: { type: 'Polygon', outer: closeRing(pointsToCoords(points, alt.altitude)), inner: [], altitudeMode: alt.altitudeMode, extrude: alt.extrude, tessellate: alt.tessellate },
  }
}
