import type { LookAt, PhotoOverlay, PhotoShape, ViewVolume } from './types'

/**
 * PhotoOverlay の幾何（純関数。エンジン・描画に依存しない）。
 * 視体積（ViewVolume）: 視点から見て写真が占める角度。leftFov・rightFov は水平（左が負・右が正）、bottomFov・topFov は垂直（下が負・上が正）。
 * 方位 az は、写真の中心の向きを 0 とし、右向きを正（度）。仰角 el は、上向きを正（度）。
 */
export type FullVolume = Required<ViewVolume>

/** 矩形の写真の既定の視体積（仕様の例に合わせる）と、全周写真（球・円筒）の既定 */
export const DEFAULT_RECT_VOLUME: FullVolume = { leftFov: -25, rightFov: 25, bottomFov: -16, topFov: 16, near: 10 }
export const DEFAULT_PANO_VOLUME: FullVolume = { leftFov: -180, rightFov: 180, bottomFov: -90, topFov: 90, near: 10 }

/** 省略された値を、形状の既定で補った視体積 */
export function resolveVolume(shape: PhotoShape | undefined, v: ViewVolume | undefined): FullVolume {
  const d = shape === 'sphere' || shape === 'cylinder' ? DEFAULT_PANO_VOLUME : DEFAULT_RECT_VOLUME
  return { leftFov: v?.leftFov ?? d.leftFov, rightFov: v?.rightFov ?? d.rightFov, bottomFov: v?.bottomFov ?? d.bottomFov, topFov: v?.topFov ?? d.topFov, near: v?.near ?? d.near }
}

const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI
const tan = (d: number) => Math.tan(rad(d))

/** 矩形の写真の面（視点から near の距離にある平面）の、幅 / 高さ。視体積が潰れている（幅・高さが 0 以下）ときは null */
export function rectAspect(v: FullVolume): number | null {
  const w = tan(v.rightFov) - tan(v.leftFov)
  const h = tan(v.topFov) - tan(v.bottomFov)
  return w > 0 && h > 0 ? w / h : null
}

/** 写真の縦横比（幅 / 高さ）から、水平の視野（左右の端。中心対称）に対する、垂直の視野（上下の端）。左右 ±halfH のとき、上下は ±（戻り値） */
export function halfVFovFromAspect(halfHFov: number, aspect: number): number {
  return deg(Math.atan(tan(halfHFov) / aspect))
}

/** 逆: 上下 ±halfV と縦横比から、左右の ±（戻り値） */
export function halfHFovFromAspect(halfVFov: number, aspect: number): number {
  return deg(Math.atan(tan(halfVFov) * aspect))
}

/** 左右の視野（と、上下の中心）はそのままに、上下の視野を、写真の縦横比（幅 / 高さ）に合わせた視体積 */
export function fitVolumeToAspect(v: FullVolume, aspect: number): FullVolume {
  if (!(aspect > 0)) return v
  const w = tan(v.rightFov) - tan(v.leftFov)
  const h = w / aspect
  const c = (tan(v.topFov) + tan(v.bottomFov)) / 2
  return { ...v, topFov: deg(Math.atan(c + h / 2)), bottomFov: deg(Math.atan(c - h / 2)) }
}

/** 視体積の、水平方向の中心の方位（度）。全周写真の、最初に見る向き */
export const centerAzimuth = (v: FullVolume): number => (v.leftFov + v.rightFov) / 2
export const centerElevation = (v: FullVolume): number => (v.bottomFov + v.topFov) / 2

// ---- 全周写真（球・円筒）のメッシュ ----

export interface PanoMesh {
  /** 頂点の方向（単位球の点。円筒は、半径 1 の円筒の点）。x 右・y 上・-z が方位 0 の向き */
  positions: Float32Array
  /** テクスチャ座標。画像の左上が (0, 0)、右下が (1, 1) */
  uvs: Float32Array
  indices: Uint16Array
}

/** 方位 az・仰角 el の方向（球）。方位 0・仰角 0 が -z */
export const sphereDir = (az: number, el: number): [number, number, number] => [Math.cos(rad(el)) * Math.sin(rad(az)), Math.sin(rad(el)), -Math.cos(rad(el)) * Math.cos(rad(az))]

/**
 * 写真を貼る面のメッシュ。球は、横 [leftFov, rightFov]・縦 [bottomFov, topFov] の角度の範囲（正距円筒）。
 * 円筒は、横は同じで、縦は半径 1 の円筒の上で、y が tan(bottomFov) 〜 tan(topFov)（視点から見て、その角度に見える高さ）。
 * 部分的な範囲（全周でない写真）も、その範囲だけに貼る
 */
export function buildPanoMesh(shape: 'sphere' | 'cylinder', v: FullVolume, segPerDeg = 0.25): PanoMesh {
  const segW = Math.min(180, Math.max(1, Math.ceil(Math.abs(v.rightFov - v.leftFov) * segPerDeg)))
  const segH = shape === 'sphere' ? Math.min(90, Math.max(1, Math.ceil(Math.abs(v.topFov - v.bottomFov) * segPerDeg))) : 1
  const positions = new Float32Array((segW + 1) * (segH + 1) * 3)
  const uvs = new Float32Array((segW + 1) * (segH + 1) * 2)
  const indices = new Uint16Array(segW * segH * 6)
  let p = 0
  let q = 0
  for (let j = 0; j <= segH; j++) {
    const fv = j / segH // 0 = 下
    for (let i = 0; i <= segW; i++) {
      const fu = i / segW
      const az = v.leftFov + (v.rightFov - v.leftFov) * fu
      if (shape === 'sphere') {
        const [x, y, z] = sphereDir(az, v.bottomFov + (v.topFov - v.bottomFov) * fv)
        positions.set([x, y, z], p)
      } else {
        const y = tan(v.bottomFov) + (tan(v.topFov) - tan(v.bottomFov)) * fv
        positions.set([Math.sin(rad(az)), y, -Math.cos(rad(az))], p)
      }
      uvs.set([fu, 1 - fv], q)
      p += 3
      q += 2
    }
  }
  let n = 0
  for (let j = 0; j < segH; j++)
    for (let i = 0; i < segW; i++) {
      const a = j * (segW + 1) + i
      const b = a + 1
      const c = a + (segW + 1)
      const d = c + 1
      indices.set([a, c, b, b, c, d], n)
      n += 6
    }
  return { positions, uvs, indices }
}

/** 見回しの向き。yaw は右向きが正（度）、pitch は上向きが正（度）。視点の基底（右・上・前）を返す */
export function viewBasis(yaw: number, pitch: number): { right: [number, number, number]; up: [number, number, number]; forward: [number, number, number] } {
  const f = sphereDir(yaw, pitch)
  const right: [number, number, number] = [Math.cos(rad(yaw)), 0, Math.sin(rad(yaw))]
  // up = right × forward
  const up: [number, number, number] = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]]
  return { right, up, forward: f }
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
/** 全周写真を見回すときの、垂直の視野（度）の範囲 */
export const PANO_FOV_MIN = 15
export const PANO_FOV_MAX = 110

/**
 * 画面の点（中心からの割合 nx, ny。右・上が正。-1〜1）が指す方向を、視点の基底から求める（縦の視野 fovY・縦横比 aspect）。
 * ドラッグで、つかんだ点が動かないようにする計算には使わず、単純な角度の増減（dragStep）で見回す
 */
export function dragStep(dxPx: number, dyPx: number, heightPx: number, fovY: number): { dyaw: number; dpitch: number } {
  const perPx = fovY / Math.max(1, heightPx)
  return { dyaw: -dxPx * perPx, dpitch: dyPx * perPx }
}

/** ImagePyramid のタイル URL の `$[level]` `$[x]` `$[y]` を、レベル 0 の 1 枚（0, 0, 0）に */
export const pyramidTopHref = (href: string): string => href.replace(/\$\[level\]/g, '0').replace(/\$\[x\]/g, '0').replace(/\$\[y\]/g, '0')

/** 写真を閉じたあとの視点の、地点からの距離（m） */
export const PHOTO_CLOSE_RANGE_M = 500

/** 写真を閉じたときの視点: 地点（地図のアイコン）を中心に、真上から見下ろす。向きは、写真の視点のまま。地点が無ければ undefined */
export function photoCloseView(photo: Pick<PhotoOverlay, 'point' | 'view'>): ({ kind: 'LookAt' } & LookAt) | undefined {
  if (!photo.point) return undefined
  const [longitude, latitude] = photo.point.coordinates
  return { kind: 'LookAt', longitude, latitude, altitude: 0, altitudeMode: 'clampToGround', heading: photo.view?.heading ?? 0, tilt: 0, range: PHOTO_CLOSE_RANGE_M }
}

/** MapLibre で写真を開くときの視点の、地点からの距離（m） */
export const PHOTO_APPROACH_RANGE_M = 150

/**
 * MapLibre で写真を開くときの視点: 真上から見下ろしたまま、地点に近づく（向きは、写真の視点のまま）。
 * 写真の Camera は水平向きのことが多いが、MapLibre は傾きに上限（85°）があり、地表の近くの水平の視点では
 * 地点が画面から外れ、近づいた様子が伝わらない（Issue #65）。地点が無ければ undefined
 */
export function photoApproachView(photo: Pick<PhotoOverlay, 'point' | 'view'>): ({ kind: 'LookAt' } & LookAt) | undefined {
  const view = photoCloseView(photo)
  return view && { ...view, range: PHOTO_APPROACH_RANGE_M }
}
