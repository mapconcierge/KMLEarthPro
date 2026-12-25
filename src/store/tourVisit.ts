import { easeInOutCubic } from '../kml/camera-reset'
import { useCameraStore } from './cameraStore'
import { cancelCameraAnimation, withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { FLY_DURATION_MS, placeToPose, usePlaceStore, type Place } from './placeStore'

/** 南側の視点で静止する時間 */
export const HOLD_MS = 4000
/** 注視点を中心に、北側へ半周する時間 */
export const ORBIT_MS = 4000
/** 地表の高さの問い合わせを待つ時間。超えたら、分からないものとする */
const GROUND_TIMEOUT_MS = 1500

/** いまの訪問の番号。新しい訪問・中止で増え、古い訪問は何もしなくなる */
let visit = 0

export function cancelVisit(): void {
  visit++
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * 利用者がほかの操作をしたら、回り込みをやめる（カメラの取り合いを防ぐ）。
 * ステータスバー（LookAt のコピー）と一覧の開閉は、カメラを動かさないので除く。戻り値は解除
 */
function watchInterruptions(): () => void {
  const onPointer = (e: Event) => {
    if (e.target instanceof Element && e.target.closest('.statusbar, .folder-header')) return
    cancelVisit()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' && e.key !== 'Shift') cancelVisit()
  }
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('wheel', onPointer, { capture: true, passive: true })
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('wheel', onPointer, true)
    window.removeEventListener('keydown', onKey, true)
  }
}

let unwatch: (() => void) | null = null

/**
 * 観光ツアーの都市を訪れる: 南側から北を見る位置へ飛び、少し静止してから、注視点を中心に半周して北側から南を見る。
 * 最後まで行ったら true、途中でやめたら false
 */
export async function visitPlace(place: Place): Promise<boolean> {
  const id = ++visit
  const engine = useEngineStore.getState().engine
  usePlaceStore.getState().setCurrentId(place.id)
  const fly = usePlaceStore.getState().fliers[engine]
  if (!fly) return false
  cancelCameraAnimation()
  unwatch?.()
  unwatch = watchInterruptions()
  const alive = () => id === visit && useEngineStore.getState().engine === engine
  const access = () => useCameraStore.getState().access[engine]
  const groundOf = async (fallback: number) => {
    const a = access()
    const height = a?.surfaceHeight ?? a?.groundHeight
    return height ? ((await withTimeout(height(place.lng, place.lat), GROUND_TIMEOUT_MS)) ?? fallback) : fallback
  }

  const first = await groundOf(0)
  if (!alive()) return false
  fly({ ...place, ground: first })
  await new Promise((r) => setTimeout(r, FLY_DURATION_MS + HOLD_MS))
  if (!alive()) return false
  // 飛んだ先の地形が読み込まれたあとで、高さを引き直す（差は、回り込みながら詰める）
  const ground = await groundOf(first)
  const a = access()
  if (!alive() || !a) return false
  const poseFor = (t: number) => placeToPose({ ...place, ground: first + (ground - first) * t }, 180 * t)
  if (!reducedMotion()) {
    const start = performance.now()
    for (let t = 0; t < 1; ) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()))
      if (!alive()) return false
      t = Math.min((performance.now() - start) / ORBIT_MS, 1)
      if (t < 1) {
        const pose = poseFor(easeInOutCubic(t))
        if (a.step) a.step(pose)
        else await a.set(pose)
      }
    }
  }
  await a.set(poseFor(1))
  return true
}
