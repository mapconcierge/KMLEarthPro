// 設定の「ショートカット・操作体系」: Ctrl / Shift を押しながらのドラッグで、カメラがどう動くか（3 エンジン共通）。
// 「時計回り・反時計回り」は、画面の地図が回る向き。地図が反時計回り = カメラの方位が増える

import type { NavScheme } from '../store/settingsStore'
import { planReset, poseAt, type GeoPoint } from './camera-reset'
import type { CameraPose } from './camera'

export type DragAction =
  /** 上下でズーム（上 = 引く） */
  | { kind: 'zoom' }
  /** 画面の中心を軸に、傾きと向きを変える。tilt: 上へ動かすと 1 = 地平線へ、-1 = 直下視へ。turn: 右へ動かすと方位が 1 = 増える、-1 = 減る */
  | { kind: 'orbit'; tilt: 1 | -1; turn: 1 | -1 }
  /** カメラの位置はそのまま、動かした向きを見る */
  | { kind: 'look' }
  /** ドラッグした範囲にズーム */
  | { kind: 'box' }
  | { kind: 'none' }

export const SCHEME_ACTIONS: Record<NavScheme, { ctrl: DragAction; shift: DragAction }> = {
  gep: { ctrl: { kind: 'zoom' }, shift: { kind: 'orbit', tilt: -1, turn: 1 } },
  maplibre: { ctrl: { kind: 'orbit', tilt: 1, turn: -1 }, shift: { kind: 'box' } },
  navara: { ctrl: { kind: 'orbit', tilt: 1, turn: 1 }, shift: { kind: 'none' } },
  cesium: { ctrl: { kind: 'orbit', tilt: 1, turn: 1 }, shift: { kind: 'look' } },
}

const DEG_PER_PX = 0.3
const ZOOM_PER_PX = 0.006
/** 軸から見た伏角の範囲。-90 が直下視。MapLibre は 85 度（伏角 -5）までしか傾けられない */
const PITCH_MIN = -90
const PITCH_MAX = -5

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)
const wrap = (v: number) => ((v % 360) + 360) % 360

/**
 * ドラッグを始めたときの姿勢 start から、(dx, dy)（画面の px。右と下が正）だけ動かした姿勢。
 * pivot は画面の中心の地表の点。maxLookPitch は、見上げられる上限（度）
 */
export function dragPose(action: DragAction, start: CameraPose, pivot: GeoPoint, dx: number, dy: number, maxLookPitch = PITCH_MAX): CameraPose {
  if (action.kind === 'look') {
    return { ...start, heading: wrap(start.heading + dx * DEG_PER_PX * 0.5), pitch: clamp(start.pitch - dy * DEG_PER_PX * 0.5, PITCH_MIN, maxLookPitch) }
  }
  if (action.kind !== 'zoom' && action.kind !== 'orbit') return start
  const plan = planReset(start, pivot, 'down')
  if (!plan) return start
  let { heading, pitch } = plan.from
  let range = plan.range
  if (action.kind === 'zoom') range = clamp(range * Math.exp(-dy * ZOOM_PER_PX), 10, 40_000_000)
  else {
    heading = wrap(heading + action.turn * dx * DEG_PER_PX)
    pitch = clamp(pitch - action.tilt * dy * DEG_PER_PX, PITCH_MIN, PITCH_MAX)
  }
  return poseAt({ ...plan, range, from: { heading, pitch }, to: { heading, pitch } }, 1)
}

/** 範囲ズームの途中。t = 0..1 の進み具合（イージングは呼び出し側）。ground は、そのとき見ている地表の高さ */
export interface BoxZoom {
  at: (t: number) => { pose: CameraPose; ground: number }
  /** アニメーションの長さ（ms）。寄る割合が大きいほど長い */
  duration: number
}

/**
 * 画面の一部（幅・高さの割合の大きいほう = factor）にズームする: 軸を center へ移しながら、距離を factor 倍にする。向きと傾きは変えない。
 * 距離は比で（一定の倍率で）縮め、軸は距離の縮みに合わせて動かすので、指定した範囲の中心は、画面の上をまっすぐ中央へ向かう
 */
export function boxZoom(start: CameraPose, pivot: GeoPoint, center: GeoPoint, factor: number): BoxZoom | null {
  const plan = planReset(start, pivot, 'down')
  if (!plan) return null
  const end = Math.max(plan.range * factor, 10)
  const ratio = end / plan.range
  // 経度は、180 度をまたぐときも、近いほうへ
  const dLng = ((((center.lng - pivot.lng) % 360) + 540) % 360) - 180
  return {
    duration: clamp(500 + 250 * Math.abs(Math.log2(ratio)), 500, 1500),
    at: (t) => {
      const range = plan.range * ratio ** t
      const u = Math.abs(plan.range - end) < 1e-6 ? t : (plan.range - range) / (plan.range - end)
      const target = { lng: pivot.lng + dLng * u, lat: pivot.lat + (center.lat - pivot.lat) * u, height: pivot.height + (center.height - pivot.height) * u }
      return { pose: poseAt({ target, range, from: plan.from, to: plan.from }, 1), ground: target.height }
    },
  }
}
