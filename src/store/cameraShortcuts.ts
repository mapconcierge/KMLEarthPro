import { easeInOutCubic, pivotFromPose, planReset, poseAt, resetDuration, resetPose, type ResetMode } from '../kml/camera-reset'
import type { CameraPose } from '../kml/camera'
import { useCameraStore, type CameraAccess } from './cameraStore'
import { useEngineStore } from './engineStore'

/** ショートカットキー（3 エンジン共通）: N = 北を上に向ける、U = 直下視にする、R = 北を上＆直下視 */
export const CAMERA_SHORTCUTS: Record<string, ResetMode> = { KeyN: 'north', KeyU: 'down', KeyR: 'both' }

/** 文字を入力する場所（入力欄・テキスト領域・セレクト・編集可能な要素）か。ここでのキーは、入力に使う */
export function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  return t instanceof HTMLInputElement
    ? !['checkbox', 'radio', 'button', 'range', 'color'].includes(t.type)
    : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable
}

/** 画面の中心の地表を、地図エンジンに問い合わせて待つ時間（ms）。これを超えたら、姿勢から求める */
export const PIVOT_TIMEOUT_MS = 600

/** promise を待つ。ms を超えたら null（元の promise は、そのまま続く） */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

/** 動いているアニメーションの番号（新しい操作・利用者のマウス操作で、古いアニメーションを止める） */
let animation = 0
/** 実行中のアニメーションを止める（カメラは、いまの途中の位置のまま） */
export function cancelCameraAnimation(): void {
  animation++
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * カメラを、at(t)（t = 0..1。ゆっくり始まり、ゆっくり止まる）に沿って duration ms で動かす。途中は軽い step（あれば）、
 * 最後は通常の set で置く。ground（見ている地表の高さ）は、分かるときだけ返す。止められたら false。
 * 動きを減らす設定（prefers-reduced-motion）のときは、瞬時に切り替える
 */
export async function animateCamera(access: CameraAccess, duration: number, at: (t: number) => { pose: CameraPose; ground?: number }): Promise<boolean> {
  const id = ++animation
  const engine = useEngineStore.getState().engine
  const start = performance.now()
  const alive = () => id === animation && useEngineStore.getState().engine === engine
  for (;;) {
    if (!reducedMotion()) await new Promise<void>((r) => requestAnimationFrame(() => r()))
    if (!alive()) return false
    const t = reducedMotion() ? 1 : Math.min((performance.now() - start) / duration, 1)
    const { pose, ground } = at(easeInOutCubic(t))
    if (t >= 1) {
      await access.set(pose, ground)
      return true
    }
    if (access.step) access.step(pose, ground)
    else await access.set(pose, ground)
  }
}

const accessOf = () => useCameraStore.getState().access[useEngineStore.getState().engine]

/**
 * いまのエンジンのカメラの向きを、滑らかに（アニメーションで）リセットする。見ている地点（画面の中心の地表）を軸に回す（kml/camera-reset.ts）。
 * 地点が求まらない（空を指すなど）ときは、カメラの真下の地表を軸にする。動きを減らす設定（prefers-reduced-motion）のときは、瞬時に切り替える
 */
export async function resetCamera(mode: ResetMode, options: { animated?: boolean } = {}): Promise<boolean> {
  const access = accessOf()
  if (!access || !access.get()) return false
  cancelCameraAnimation() // 動いている途中なら、いまの位置から新しい計画を立てる
  const area = document.querySelector('.map-area')?.getBoundingClientRect()
  // 画面の中心の地表を、地図エンジンに問い合わせる。Navara は、標高の取得が終わらないことがある（マウスで動かしたあと）ので、
  // 待たない: 一定時間で諦め、カメラの姿勢だけから求めた点（pivotFromPose）を使う
  const asked =
    access.unproject && area
      ? await withTimeout(access.unproject(area.width / 2, area.height / 2).catch(() => null), PIVOT_TIMEOUT_MS)
      : null
  const pose: CameraPose | null = access.get() // 地点を求めている間に動いていても、いまの位置から
  if (!pose) return false
  // 求められなかったときは、カメラの真下の標高（これも待たない）を地表の高さとして、視線との交点を軸にする
  const below = asked || !access.groundHeight ? null : await withTimeout(access.groundHeight(pose.lng, pose.lat), PIVOT_TIMEOUT_MS / 2)
  const target = asked ?? pivotFromPose(pose, below ?? 0)
  const plan = planReset(pose, target, mode)
  if (!plan || options.animated === false) {
    await access.set(resetPose(pose, target, mode))
    return true
  }
  return animateCamera(access, resetDuration(plan), (t) => ({ pose: poseAt(plan, t) }))
}

/** キーボードのショートカットを登録する（App が 1 回）。戻り値は解除 */
export function installCameraShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const mode = CAMERA_SHORTCUTS[e.code]
    if (!mode || isEditableTarget(e.target)) return
    e.preventDefault()
    void resetCamera(mode)
  }
  // 利用者が地図を操作したら（マウス・タッチ・ホイール）、アニメーションを止める（操作と競合しない）
  const stop = () => cancelCameraAnimation()
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('wheel', stop, { capture: true, passive: true })
  return () => {
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('pointerdown', stop, true)
    window.removeEventListener('wheel', stop, true)
  }
}
