// gx:Tour の再生の計算: 項目の並びを時間の表にして、時刻 → カメラの姿勢を求める。
// 視点の高度は、呼ぶ側で楕円体高の絶対値に直しておく（store/kmlTourStore.ts）

import { lookAtToPose, type CameraPose } from './camera'
import type { AbstractView } from './types'

/** 補間する値の組。lookAt は [経度, 緯度, 注視点の高さ, 方位, 傾き, ln(距離)]、camera は [経度, 緯度, 高さ, 方位, 伏角, ロール] */
export interface Key {
  kind: 'lookAt' | 'camera'
  v: number[]
}

export type Step = { type: 'flyTo'; duration: number; mode: 'bounce' | 'smooth'; key?: Key } | { type: 'wait'; duration: number } | { type: 'pause' } | { type: 'sound'; href: string; delayedStart: number } | { type: 'update'; targetHref: string; changes: string; delayedStart: number; duration: number }

interface Segment {
  t0: number
  t1: number
  from: Key
  to: Key
  /** 着いたあとの値（視点の種類のまま。from・to は、種類が違うと姿勢に直してある） */
  end: Key
  mode: 'bounce' | 'smooth'
}

export interface Timeline {
  start: Key
  segments: Segment[]
  /** TourControl（一時停止）の時刻（秒） */
  pauses: number[]
  /** 音声（SoundCue）を鳴らし始める時刻（秒） */
  sounds: { at: number; href: string }[]
  /** 文書の変更（AnimatedUpdate）を適用する時刻（秒）。時刻の順 */
  updates: { at: number; targetHref: string; changes: string }[]
  duration: number
}

export const viewKey = (v: AbstractView): Key =>
  v.kind === 'LookAt'
    ? { kind: 'lookAt', v: [v.longitude, v.latitude, v.altitude, v.heading, v.tilt, Math.log(Math.max(v.range, 1))] }
    : { kind: 'camera', v: [v.longitude, v.latitude, v.altitude, v.heading, Math.min(Math.max(v.tilt, 0), 180) - 90, v.roll] }

export const poseKey = (p: CameraPose): Key => ({ kind: 'camera', v: [p.lng, p.lat, p.height, p.heading, p.pitch, p.roll] })

function keyPose({ kind, v }: Key): CameraPose {
  const [lng, lat, height, heading, a, b] = v
  if (kind === 'camera') return { lng, lat, height, heading, pitch: a, roll: b }
  return lookAtToPose({ longitude: lng, latitude: lat, altitude: height, heading, tilt: a, range: Math.exp(b), altitudeMode: 'absolute' })
}

/** 角度（経度・方位・ロール）を、前の値から近いほうへ回る値にする */
function unwrap(to: Key, from: Key): Key {
  const near = (x: number, ref: number) => x - 360 * Math.round((x - ref) / 360)
  const angles = to.kind === 'camera' ? [0, 3, 5] : [0, 3]
  return { kind: to.kind, v: to.v.map((x, i) => (angles.includes(i) ? near(x, from.v[i]) : x)) }
}

export function buildTimeline(start: Key, steps: Step[]): Timeline {
  const segments: Segment[] = []
  const pauses: number[] = []
  const sounds: Timeline['sounds'] = []
  const updates: Timeline['updates'] = []
  let current = start
  let t = 0
  for (const s of steps) {
    if (s.type === 'pause') pauses.push(t)
    else if (s.type === 'sound') sounds.push({ at: t + s.delayedStart, href: s.href })
    // 連続的には変化させず、変化し終わる時刻に切り替える
    else if (s.type === 'update') updates.push({ at: t + s.delayedStart + s.duration, targetHref: s.targetHref, changes: s.changes })
    else {
      if (s.type === 'flyTo' && s.key) {
        // 種類が違うときは、その区間だけ、どちらもカメラの姿勢で補間する（次の区間は、視点の種類のまま）
        const from: Key = current.kind === s.key.kind ? current : poseKey(keyPose(current))
        const to = unwrap(s.key.kind === from.kind ? s.key : poseKey(keyPose(s.key)), from)
        const end = from.kind === s.key.kind ? to : unwrap(s.key, s.key)
        segments.push({ t0: t, t1: t + s.duration, from, to, end, mode: s.mode })
        current = end
      }
      t += s.duration
    }
  }
  updates.sort((a, b) => a.at - b.at)
  // 遅れて鳴り始める音声や、あとで適用する変更があれば、その時刻まで再生を続ける
  return { start, segments, pauses, sounds, updates, duration: Math.max(t, ...sounds.map((s) => s.at), ...updates.map((u) => u.at)) }
}

/** 続けて飛ぶ smooth どうしは、速さがつながるようにする（Catmull-Rom の接線）。端では 0（静止から、静止へ） */
function tangent(a: Segment | undefined, b: Segment | undefined, i: number): number {
  if (!a || !b || a.mode !== 'smooth' || b.mode !== 'smooth' || a.t1 !== b.t0 || a.to !== b.from || b.t1 <= a.t0) return 0
  return (b.to.v[i] - a.from.v[i]) / (b.t1 - a.t0)
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** 2 点の地表の距離（m。局所平面の近似で足りる） */
const distance = (a: number[], b: number[]) => Math.hypot((b[0] - a[0]) * 111_320 * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), (b[1] - a[1]) * 110_540)

function between(tl: Timeline, i: number, t: number): Key {
  const s = tl.segments[i]
  const d = s.t1 - s.t0
  const u = (t - s.t0) / d
  if (s.mode === 'smooth') {
    const u2 = u * u
    const u3 = u2 * u
    const v = s.from.v.map(
      (p0, k) =>
        (2 * u3 - 3 * u2 + 1) * p0 +
        (u3 - 2 * u2 + u) * d * tangent(tl.segments[i - 1], s, k) +
        (-2 * u3 + 3 * u2) * s.to.v[k] +
        (u3 - u2) * d * tangent(s, tl.segments[i + 1], k),
    )
    return { kind: s.to.kind, v }
  }
  // bounce: 緩急をつけ、遠くへ行くときは、途中で引いて（上がって）全体を見せる
  const e = easeInOut(u)
  const v = s.from.v.map((p0, k) => p0 + (s.to.v[k] - p0) * e)
  const size = (key: Key) => (key.kind === 'lookAt' ? Math.exp(key.v[5]) : Math.max(key.v[2], 0))
  const rise = Math.sin(Math.PI * e) * Math.max(distance(s.from.v, s.to.v) * 0.6 - (size(s.from) + size(s.to)) / 2, 0)
  if (s.to.kind === 'lookAt') v[5] = Math.log(Math.exp(v[5]) + rise)
  else v[2] += rise
  return { kind: s.to.kind, v }
}

export interface TourFrame {
  pose: CameraPose
  /** LookAt の注視点の高さ（CameraAccess.set の targetHeight） */
  targetHeight?: number
  /** 飛行の途中か（途中は軽い step で置く） */
  moving: boolean
}

/** 時刻 t（秒）のカメラ。jump は、途中を飛ばして行き先に置く（動きを減らす設定） */
export function frameAt(tl: Timeline, t: number, jump = false): TourFrame {
  let i = -1
  while (i + 1 < tl.segments.length && tl.segments[i + 1].t0 <= t) i++
  const s = tl.segments[i]
  const moving = !!s && t < s.t1 && !jump
  const key = !s ? tl.start : moving ? between(tl, i, t) : s.end
  const pose = keyPose(key)
  return {
    pose: { ...pose, lng: ((((pose.lng + 180) % 360) + 360) % 360) - 180, heading: ((pose.heading % 360) + 360) % 360 },
    targetHeight: key.kind === 'lookAt' ? key.v[2] : undefined,
    moving,
  }
}
