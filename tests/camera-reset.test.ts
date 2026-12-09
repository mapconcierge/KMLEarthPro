// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { easeInOutCubic, ecefToGeodetic, pivotFromPose, enuBasis, geodeticToEcef, headingDelta, planReset, poseAt, resetDuration, resetPose, type GeoPoint } from '../src/kml/camera-reset'
import type { CameraPose } from '../src/kml/camera'
import { CAMERA_SHORTCUTS, isEditableTarget, withTimeout } from '../src/store/cameraShortcuts'

type V = [number, number, number]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (v: V) => Math.hypot(v[0], v[1], v[2])
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** カメラ位置から見た、向き（方位・伏角）の単位ベクトル（地心直交座標） */
function forward(p: CameraPose): V {
  const b = enuBasis(p.lng, p.lat)
  const h = (p.heading * Math.PI) / 180
  const pp = (p.pitch * Math.PI) / 180
  const hor = b.north.map((n, i) => n * Math.cos(h) + b.east[i] * Math.sin(h)) as V
  return hor.map((x, i) => x * Math.cos(pp) + b.up[i] * Math.sin(pp)) as V
}
const pos = (p: CameraPose): V => geodeticToEcef({ lng: p.lng, lat: p.lat, height: p.height })
/** 向き（forward）の直線が、target のどれだけ近くを通るか（m） */
const miss = (p: CameraPose, t: GeoPoint): number => {
  const c = pos(p)
  const f = forward(p)
  const d = sub(geodeticToEcef(t), c)
  const along = dot(d, f)
  return len(sub(d, f.map((x) => x * along) as V))
}


/** カメラの向きの先の地表（高さ 0）の点（画面の中心の地表）。二分法で求める */
function groundTarget(pose: CameraPose, far = 20000): GeoPoint {
  const c = pos(pose)
  const f = forward(pose)
  let lo = 0
  let hi = far
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    const g = ecefToGeodetic(c.map((x, k) => x + f[k] * mid) as V)
    if (g.height > 0) lo = mid
    else hi = mid
  }
  return ecefToGeodetic(c.map((x, k) => x + f[k] * lo) as V)
}

describe('座標変換', () => {
  it('経緯度・楕円体高 ↔ 地心直交座標の往復（極・高い所・低い所）', () => {
    for (const p of [{ lng: 139.7671, lat: 35.6812, height: 40 }, { lng: -75, lat: -60, height: 8_000_000 }, { lng: 10, lat: 89.9, height: 500 }, { lng: 180, lat: 0, height: -100 }]) {
      const g = ecefToGeodetic(geodeticToEcef(p))
      expect(g.lng).toBeCloseTo(p.lng, 6)
      expect(g.lat).toBeCloseTo(p.lat, 6)
      expect(g.height).toBeCloseTo(p.height, 2)
    }
  })
  it('赤道・経度 0・高さ 0 は (a, 0, 0)', () => {
    expect(geodeticToEcef({ lng: 0, lat: 0, height: 0 })).toEqual([6378137, 0, 0])
  })
})

describe('resetPose', () => {
  const pose: CameraPose = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 40, pitch: -35, roll: 0 }
  // 画面の中心の地表（カメラの向きの先）
  const target: GeoPoint = (() => {
    const c = pos(pose)
    const f = forward(pose)
    // 地表（高さ 0）に当たる距離を、二分法で求める
    let lo = 0
    let hi = 20000
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      const g = ecefToGeodetic(c.map((x, k) => x + f[k] * mid) as V)
      if (g.height > 0) lo = mid
      else hi = mid
    }
    return ecefToGeodetic(c.map((x, k) => x + f[k] * lo) as V)
  })()
  const range = len(sub(geodeticToEcef(target), pos(pose)))

  it('U: 直下視（伏角 -90°）。方位と、見ている地点・距離は変わらない', () => {
    const r = resetPose(pose, target, 'down')
    expect(r.pitch).toBe(-90)
    expect(Math.abs(r.heading - 40)).toBeLessThan(0.05) // 方位は、見ている地点の東・北で測る（カメラの位置との子午線のずれ ≒ 0.01°）
    expect(r.lng).toBeCloseTo(target.lng, 5)
    expect(r.lat).toBeCloseTo(target.lat, 5)
    expect(len(sub(geodeticToEcef(target), pos(r)))).toBeCloseTo(range, 1)
    expect(miss(r, target)).toBeLessThan(0.01)
  })
  it('N: 北を上（方位 0°）。伏角・見ている地点・距離は変わらない', () => {
    const r = resetPose(pose, target, 'north')
    expect(r.heading).toBeCloseTo(0, 3)
    expect(r.pitch).toBeCloseTo(-35, 1)
    expect(len(sub(geodeticToEcef(target), pos(r)))).toBeCloseTo(range, 1)
    expect(miss(r, target)).toBeLessThan(0.01)
    // 北向きなので、カメラは target の南にある
    expect(r.lat).toBeLessThan(target.lat)
  })
  it('R: 北を上＆直下視。カメラは target の真上', () => {
    const r = resetPose(pose, target, 'both')
    expect(r.heading).toBeCloseTo(0, 3)
    expect(r.pitch).toBe(-90)
    expect(r.lng).toBeCloseTo(target.lng, 5)
    expect(r.lat).toBeCloseTo(target.lat, 5)
    expect(r.height).toBeCloseTo(target.height + range, 0)
  })
  it('すでに北向き・直下視なら、R で変わらない（べき等）', () => {
    const down: CameraPose = { lng: 139, lat: 35, height: 3000, heading: 0, pitch: -90, roll: 0 }
    const t: GeoPoint = { lng: 139, lat: 35, height: 0 }
    const r = resetPose(down, t, 'both')
    expect(r.lng).toBeCloseTo(139, 6)
    expect(r.lat).toBeCloseTo(35, 6)
    expect(r.height).toBeCloseTo(3000, 1)
    expect(r.heading).toBeCloseTo(0, 6)
    expect(r.pitch).toBe(-90)
  })
  it('N を 2 回押しても同じ（べき等）。U のあと N でも直下視は保たれる', () => {
    const a = resetPose(pose, target, 'north')
    const b = resetPose(a, target, 'north')
    expect(b.lng).toBeCloseTo(a.lng, 6)
    expect(b.lat).toBeCloseTo(a.lat, 6)
    expect(b.height).toBeCloseTo(a.height, 1)
    const u = resetPose(pose, target, 'down')
    const un = resetPose(u, target, 'north')
    expect(un.pitch).toBe(-90)
    expect(un.heading).toBeCloseTo(0, 3)
  })
  it('地球全体が見える遠い視点（高さ 20,000 km・斜め）でも、見ている地点が保たれる', () => {
    const far: CameraPose = { lng: 100, lat: -20, height: 20_000_000, heading: 120, pitch: -60, roll: 0 }
    const c = pos(far)
    const f = forward(far)
    // 地球の中心に近い点（視線が地表に当たる点）を、二分法で求める
    let lo = 0
    let hi = 40_000_000
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2
      const g = ecefToGeodetic(c.map((x, k) => x + f[k] * mid) as V)
      if (g.height > 0) lo = mid
      else hi = mid
    }
    const t = ecefToGeodetic(c.map((x, k) => x + f[k] * lo) as V)
    const rangeFar = len(sub(geodeticToEcef(t), c))
    for (const mode of ['north', 'down', 'both'] as const) {
      const r = resetPose(far, t, mode)
      expect(len(sub(geodeticToEcef(t), pos(r)))).toBeCloseTo(rangeFar, -1)
      expect(miss(r, t)).toBeLessThan(5)
    }
    expect(resetPose(far, t, 'down').pitch).toBe(-90)
    // 北向き: カメラから見ている地点への向きが、地点の東西成分 0・北向き成分が正（地点の ENU で方位 0°）
    const n = resetPose(far, t, 'north')
    const dir = sub(geodeticToEcef(t), pos(n))
    const b = enuBasis(t.lng, t.lat)
    expect(Math.abs(dot(dir, b.east)) / len(dir)).toBeLessThan(1e-6)
    expect(dot(dir, b.north)).toBeGreaterThan(0)
  })
  it('見ている地点が求まらないとき（null）は、カメラの真下の地表を軸にする', () => {
    const r = resetPose(pose, null, 'both')
    expect(r.lng).toBeCloseTo(pose.lng, 6)
    expect(r.lat).toBeCloseTo(pose.lat, 6)
    expect(r.pitch).toBe(-90)
    expect(r.heading).toBeCloseTo(0, 6)
    expect(r.height).toBeCloseTo(pose.height, 1)
  })
  it('カメラが target の上（距離 0）でも壊れない', () => {
    const on: CameraPose = { lng: 1, lat: 2, height: 0, heading: 50, pitch: -30, roll: 0 }
    const r = resetPose(on, { lng: 1, lat: 2, height: 0 }, 'north')
    expect(r.heading).toBe(0)
    expect(r.pitch).toBe(-30)
  })
})

describe('ショートカット', () => {
  it('N・U・R が、北・直下・両方に対応する', () => {
    expect(CAMERA_SHORTCUTS).toEqual({ KeyN: 'north', KeyU: 'down', KeyR: 'both' })
  })
  it('入力欄・テキスト領域・セレクト・編集可能な要素の中では、ショートカットを使わない（チェックボックス・ボタンは使う）', () => {
    const el = (html: string) => {
      const d = document.createElement('div')
      d.innerHTML = html
      document.body.append(d)
      return d.firstElementChild as HTMLElement
    }
    expect(isEditableTarget(el('<input type="text">'))).toBe(true)
    expect(isEditableTarget(el('<input>'))).toBe(true)
    expect(isEditableTarget(el('<textarea></textarea>'))).toBe(true)
    expect(isEditableTarget(el('<select><option>a</option></select>'))).toBe(true)
    expect(isEditableTarget(el('<div contenteditable="true"></div>'))).toBe(true)
    expect(isEditableTarget(el('<input type="checkbox">'))).toBe(false)
    expect(isEditableTarget(el('<button>b</button>'))).toBe(false)
    expect(isEditableTarget(document.body)).toBe(false)
  })
})

describe('アニメーション（planReset・poseAt）', () => {
  const pose: CameraPose = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 70, pitch: -35, roll: 0 }
  const target = groundTarget(pose) // 画面の中心の地表（カメラの向きの先）
  it('始め（t=0）は、いまの姿勢にほぼ一致。終わり（t=1）は resetPose と同じ', () => {
    for (const mode of ['north', 'down', 'both'] as const) {
      const plan = planReset(pose, target, mode)!
      const a = poseAt(plan, 0)
      expect(a.lng).toBeCloseTo(pose.lng, 6)
      expect(a.lat).toBeCloseTo(pose.lat, 6)
      expect(a.height).toBeCloseTo(pose.height, 1)
      expect(a.heading).toBeCloseTo(pose.heading, 3)
      expect(a.pitch).toBeCloseTo(pose.pitch, 3)
      expect(poseAt(plan, 1)).toEqual(resetPose(pose, target, mode))
    }
  })
  it('途中は滑らかに変わり、距離は保たれる（軸の点の周りを回る）', () => {
    const plan = planReset(pose, target, 'both')!
    let prevHeading = 360
    let prevPitch = 0
    const c = geodeticToEcef(target)
    for (let i = 0; i <= 20; i++) {
      const p = poseAt(plan, i / 20)
      const d = Math.hypot(...(geodeticToEcef({ lng: p.lng, lat: p.lat, height: p.height }).map((x, k) => x - c[k]) as [number, number, number]))
      expect(d).toBeCloseTo(plan.range, 1)
      // 方位は 70° → 0° へ、伏角は -35° → -90° へ、単調に（行き過ぎない）
      const h = p.heading > 180 ? p.heading - 360 : p.heading
      expect(h).toBeLessThanOrEqual(prevHeading + 1e-6)
      expect(p.pitch).toBeLessThanOrEqual(prevPitch + 1e-6 || 0)
      prevHeading = h
      prevPitch = p.pitch
    }
  })
  it('方位は、短いほうの回り方（350° → 0° は +10°、10° → 350° は -20°）', () => {
    expect(headingDelta(350, 0)).toBeCloseTo(10, 6)
    expect(headingDelta(10, 350)).toBeCloseTo(-20, 6)
    expect(headingDelta(90, 0)).toBeCloseTo(-90, 6)
    expect(headingDelta(0, 180)).toBeCloseTo(-180, 6)
    const p350 = { ...pose, heading: 350 }
    const plan = planReset(p350, groundTarget(p350), 'north')!
    const mid = poseAt(plan, 0.5)
    expect(Math.abs(headingDelta(mid.heading, 355))).toBeLessThan(2) // 北をまたいで、短い側を回る
  })
  it('イージング: 両端は 0 と 1、中央は 0.5、単調増加。長さは、回す角度が大きいほど長い（400〜900 ms）', () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 9)
    let prev = -1
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const e = easeInOutCubic(Math.min(t, 1))
      expect(e).toBeGreaterThanOrEqual(prev)
      prev = e
    }
    const at = (p: CameraPose) => planReset(p, groundTarget(p), 'both')!
    const small = resetDuration(at({ ...pose, heading: 5, pitch: -88 }))
    const big = resetDuration(at({ ...pose, heading: 180, pitch: -10 }))
    expect(small).toBe(400)
    expect(big).toBe(900)
  })
  it('カメラが軸の点の上（距離なし）のときは、計画が無い（null）', () => {
    expect(planReset({ ...pose, height: 0 }, { lng: pose.lng, lat: pose.lat, height: 0 }, 'north')).toBeNull()
  })
})

describe('画面の中心の地表を、姿勢だけから求める（pivotFromPose）', () => {
  it('視線の先の地表（高さ 0）に一致する。標高を渡すと、その高さの面との交点', () => {
    const pose: CameraPose = { lng: 139.7454, lat: 35.6465, height: 1500, heading: 70, pitch: -40, roll: 0 }
    const t = pivotFromPose(pose)
    const ref = groundTarget(pose)
    expect(t.lng).toBeCloseTo(ref.lng, 5)
    expect(t.lat).toBeCloseTo(ref.lat, 5)
    expect(t.height).toBe(0)
    // 地表が 500 m の高さなら、交点はカメラに近づく（手前）
    const high = pivotFromPose(pose, 500)
    expect(high.height).toBe(500)
    const d = (p: GeoPoint) => len(sub(geodeticToEcef(p), pos(pose)))
    expect(d(high)).toBeLessThan(d(t))
  })
  it('真下を向けば、カメラの真下。視線が地表に当たらない（水平・空向き）ときも、カメラの真下', () => {
    const down = pivotFromPose({ lng: 10, lat: 20, height: 3000, heading: 30, pitch: -90, roll: 0 })
    expect(down.lng).toBeCloseTo(10, 6)
    expect(down.lat).toBeCloseTo(20, 6)
    const sky = pivotFromPose({ lng: 10, lat: 20, height: 3000, heading: 30, pitch: 10, roll: 0 })
    expect(sky).toEqual({ lng: 10, lat: 20, height: 0 })
  })
  it('地球全体が見える遠い視点でも、視線が地球に当たる点（視線の上で、高さ 0）を返す。当たらなければ、カメラの真下', () => {
    // 高さ 20,000 km から地球を見込む角度は、真下から約 14°。真下から 10° なら当たる
    const far: CameraPose = { lng: 100, lat: -20, height: 20_000_000, heading: 120, pitch: -80, roll: 0 }
    const t = pivotFromPose(far)
    expect(t.height).toBe(0)
    expect(miss(far, t)).toBeLessThan(1)
    expect(t.lng === far.lng && t.lat === far.lat).toBe(false)
    // 真下から 30°（地球の外を向く）は、当たらない
    const off = pivotFromPose({ ...far, pitch: -60 })
    expect(off).toEqual({ lng: 100, lat: -20, height: 0 })
  })
})

describe('withTimeout', () => {
  it('時間内なら値、超えたら null、拒否されたら null', async () => {
    expect(await withTimeout(Promise.resolve(5), 50)).toBe(5)
    expect(await withTimeout(new Promise<number>(() => {}), 20)).toBeNull() // 完了しない promise でも待ち続けない
    expect(await withTimeout(Promise.reject(new Error('x')), 50)).toBeNull()
  })
})
