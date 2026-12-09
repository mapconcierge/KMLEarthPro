import type { CameraPose } from './camera'

/**
 * カメラの向きのリセット（ショートカット N・U・R。3 エンジン共通）。
 * - N: 北を上に向ける（方位 0°。伏角と、見ている地点は変えない）
 * - U: 直下視にする（伏角 -90°。方位と、見ている地点は変えない）
 * - R: 北を上＆直下視
 * 見ている地点（画面の中心の地表）を軸に、カメラをその点の周りで回す（距離は保つ）。地点が求まらないときは、カメラの真下の地表の点を軸にする。
 * 球面（WGS84 の楕円体）で計算するので、地球全体が見えるような遠い視点でも正しい。
 * アニメーション用に、計画（planReset）と、途中の姿勢（poseAt。t = 0..1）に分ける。resetPose は、終わりの姿勢（t = 1）
 */
export type ResetMode = 'north' | 'down' | 'both'

export interface GeoPoint {
  lng: number
  lat: number
  /** 楕円体高（m） */
  height: number
}

type Vec3 = [number, number, number]

const A = 6378137
const F = 1 / 298.257223563
const E2 = F * (2 - F)
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const mix = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]

/** 経緯度・楕円体高 → 地心直交座標（m） */
export function geodeticToEcef(p: GeoPoint): Vec3 {
  const lam = rad(p.lng)
  const phi = rad(p.lat)
  const n = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2)
  return [(n + p.height) * Math.cos(phi) * Math.cos(lam), (n + p.height) * Math.cos(phi) * Math.sin(lam), (n * (1 - E2) + p.height) * Math.sin(phi)]
}

/** 地心直交座標（m）→ 経緯度・楕円体高（反復法） */
export function ecefToGeodetic(v: Vec3): GeoPoint {
  const [x, y, z] = v
  const lng = deg(Math.atan2(y, x))
  const p = Math.hypot(x, y)
  let phi = Math.atan2(z, p * (1 - E2))
  let h = 0
  for (let i = 0; i < 10; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2)
    h = Math.abs(phi) < rad(80) ? p / Math.cos(phi) - n : z / Math.sin(phi) - n * (1 - E2)
    phi = Math.atan2(z, p * (1 - (E2 * n) / (n + h)))
  }
  return { lng, lat: deg(phi), height: h }
}

/** 地点の東・北・上の単位ベクトル（地心直交座標） */
export function enuBasis(lng: number, lat: number): { east: Vec3; north: Vec3; up: Vec3 } {
  const lam = rad(lng)
  const phi = rad(lat)
  return {
    east: [-Math.sin(lam), Math.cos(lam), 0],
    north: [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)],
    up: [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)],
  }
}

/** 方位 headingDeg・伏角 pitchDeg（上向きが正）の向きの単位ベクトル。地点の東・北・上で表す */
function direction(b: ReturnType<typeof enuBasis>, headingDeg: number, pitchDeg: number): Vec3 {
  const h = rad(headingDeg)
  const p = rad(pitchDeg)
  const horizontal = mix(scale(b.north, Math.cos(h)), b.east, Math.sin(h))
  return mix(scale(horizontal, Math.cos(p)), b.up, Math.sin(p))
}

/** 単位ベクトル d を、地点の方位（北 0・時計回り、度）と伏角（度）にする。水平成分が無い（真上・真下）ときの方位は fallback */
function toHeadingPitch(b: ReturnType<typeof enuBasis>, d: Vec3, fallbackHeading: number): { heading: number; pitch: number } {
  const up = dot(d, b.up)
  const e = dot(d, b.east)
  const n = dot(d, b.north)
  const horizontal = Math.hypot(e, n)
  return { heading: horizontal < 1e-7 ? fallbackHeading : (deg(Math.atan2(e, n)) + 360) % 360, pitch: deg(Math.asin(Math.max(-1, Math.min(1, up)))) }
}

/**
 * カメラの向きの先の地表の点（画面の中心の地表）を、カメラの姿勢だけから求める。標高データに頼らない（高さ groundHeight の面との交点）。
 * 画面の中心の地表を地図エンジンに問い合わせる（unproject）のが、標高の取得待ちなどで終わらないときの代わりにする。
 * 視線が地表に当たらない（空・水平線を向いている）ときは、カメラの真下の地表
 */
export function pivotFromPose(pose: CameraPose, groundHeight = 0): GeoPoint {
  const c = geodeticToEcef({ lng: pose.lng, lat: pose.lat, height: pose.height })
  const f = direction(enuBasis(pose.lng, pose.lat), pose.heading, pose.pitch)
  const nadir: GeoPoint = { lng: pose.lng, lat: pose.lat, height: groundHeight }
  if (pose.height <= groundHeight) return nadir
  const heightAt = (s: number) => ecefToGeodetic(mix(c, f, s)).height - groundHeight
  // 視線に沿って、高さが groundHeight を下回る最初の点を探す（粗い刻みで挟んで、二分法）。上限は、地球の直径の 2 倍
  const max = 2 * 2 * 6_371_000 + pose.height
  const steps = 400
  let lo = 0
  let hi = -1
  for (let i = 1; i <= steps; i++) {
    const s = (max * i) / steps
    if (heightAt(s) <= 0) {
      hi = s
      break
    }
    lo = s
  }
  if (hi < 0) return nadir
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (heightAt(mid) > 0) lo = mid
    else hi = mid
  }
  const g = ecefToGeodetic(mix(c, f, (lo + hi) / 2))
  return { lng: g.lng, lat: g.lat, height: groundHeight }
}

/** リセットの計画: 軸の点・距離・（その点で測った）方位と伏角の、いまと終わり */
export interface ResetPlan {
  target: GeoPoint
  range: number
  from: { heading: number; pitch: number }
  to: { heading: number; pitch: number }
}

/** 計画を立てる。カメラが軸の点の上にある（距離が無い）ときは null（向きだけを即座に変える） */
export function planReset(pose: CameraPose, target: GeoPoint | null, mode: ResetMode): ResetPlan | null {
  const C = geodeticToEcef({ lng: pose.lng, lat: pose.lat, height: pose.height })
  const t = target ?? { lng: pose.lng, lat: pose.lat, height: 0 } // 真下の地表（高さ 0 m）
  const diff = mix(geodeticToEcef(t), C, -1)
  const range = Math.hypot(...diff)
  if (range < 1) return null
  const cur = toHeadingPitch(enuBasis(t.lng, t.lat), scale(diff, 1 / range), pose.heading) // カメラから軸の点への向き
  return {
    target: t,
    range,
    from: cur,
    to: { heading: mode === 'down' ? cur.heading : 0, pitch: mode === 'north' ? cur.pitch : -90 },
  }
}

/** 方位の差（from → to の、短いほうの回り方。-180..180） */
export const headingDelta = (from: number, to: number): number => ((((to - from) % 360) + 540) % 360) - 180

/** 途中の姿勢（t = 0..1 の進み具合。イージングは呼び出し側）。軸の点の周りを回る */
export function poseAt(plan: ResetPlan, t: number): CameraPose {
  const heading = plan.from.heading + headingDelta(plan.from.heading, plan.to.heading) * t
  const pitch = plan.from.pitch + (plan.to.pitch - plan.from.pitch) * t
  const bT = enuBasis(plan.target.lng, plan.target.lat)
  const dNew = direction(bT, heading, pitch)
  const g = ecefToGeodetic(mix(geodeticToEcef(plan.target), dNew, -plan.range))
  // カメラの位置の ENU で表した、向き（遠い視点では、軸の点の ENU とは少しずれる）
  const camera = toHeadingPitch(enuBasis(g.lng, g.lat), dNew, heading)
  return {
    lng: g.lng,
    lat: g.lat,
    height: g.height,
    heading: camera.heading,
    pitch: t >= 1 && plan.to.pitch === -90 && camera.pitch < -89.9999 ? -90 : camera.pitch,
    roll: 0,
  }
}

/** カメラの向きをリセットした新しいカメラ位置（アニメーションの終わり） */
export function resetPose(pose: CameraPose, target: GeoPoint | null, mode: ResetMode): CameraPose {
  const plan = planReset(pose, target, mode)
  // 距離が無い（カメラが軸の点の上）ときは、向きだけを変える
  if (!plan) return { ...pose, heading: mode === 'down' ? pose.heading : 0, pitch: mode === 'north' ? pose.pitch : -90, roll: 0 }
  return poseAt(plan, 1)
}

/** 動きの緩急（ゆっくり始まり、ゆっくり止まる） */
export const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** アニメーションの長さ（ms）。回す角度が大きいほど長い（400〜900 ms） */
export function resetDuration(plan: ResetPlan): number {
  const angle = Math.max(Math.abs(headingDelta(plan.from.heading, plan.to.heading)), Math.abs(plan.to.pitch - plan.from.pitch))
  return Math.min(900, Math.max(400, 300 + angle * 6))
}
