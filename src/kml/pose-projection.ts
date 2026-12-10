import { geodeticToEcef, type GeoPoint } from './camera-reset'
import type { CameraPose } from './camera'
import { cameraBasis } from '../adapters/starfield'

/**
 * カメラの姿勢（経緯度・楕円体高・方位・伏角。3 エンジン共通）から、地点（経緯度・楕円体高）が画面のどこに映るかを求める（ピンホール投影）。
 * MapLibre は高さを持つ点を描けない（スタイルに、点・線を空中に置くプロパティがない）ので、地図の上に重ねる層で描くときの、
 * 「地面の点を、高さ dh だけ持ち上げたとき、画面でどれだけずれるか」を求めるのに使う（地面の点そのものは、MapLibre の map.project が正確）。
 * 姿勢は 3 エンジンで一致するように作ってある（camera-projection の E2E）ので、持ち上げた点の位置も、Navara・Cesium とそろう。
 */
export interface Projected {
  /** 画面の位置（px。左上が原点） */
  x: number
  y: number
  /** カメラからの奥行き（視線方向の距離。m） */
  depth: number
}

/** 縦画角 vfovDeg・画面 w × h（px）での、地点の画面位置。カメラの後ろ（奥行きが 0 以下）は null */
export function projectPose(pose: CameraPose, point: GeoPoint, w: number, h: number, vfovDeg = 50): Projected | null {
  const C = geodeticToEcef({ lng: pose.lng, lat: pose.lat, height: pose.height })
  const P = geodeticToEcef(point)
  const d: [number, number, number] = [P[0] - C[0], P[1] - C[1], P[2] - C[2]]
  // cameraBasis の pitch は MapLibre の向き（真下 = 0°）。姿勢の伏角（真下 = -90°）から換算する
  const { right, up, forward } = cameraBasis({ lng: pose.lng, lat: pose.lat, bearing: pose.heading, pitch: pose.pitch + 90 })
  const z = d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2]
  if (z <= 0) return null
  const f = h / 2 / Math.tan((vfovDeg * Math.PI) / 360)
  const x = w / 2 + ((d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / z) * f
  const y = h / 2 - ((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / z) * f
  return { x, y, depth: z }
}

/**
 * 地面の点（経緯度・楕円体高 groundHeight）を、dh m 持ち上げたときの、画面上のずれ（dx, dy。px）。
 * どちらかがカメラの後ろなら null
 */
export function liftOffset(pose: CameraPose, lng: number, lat: number, groundHeight: number, dh: number, w: number, h: number, vfovDeg = 50): { dx: number; dy: number } | null {
  const a = projectPose(pose, { lng, lat, height: groundHeight }, w, h, vfovDeg)
  const b = projectPose(pose, { lng, lat, height: groundHeight + dh }, w, h, vfovDeg)
  return a && b ? { dx: b.x - a.x, dy: b.y - a.y } : null
}
