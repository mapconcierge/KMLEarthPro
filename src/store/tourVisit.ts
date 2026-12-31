import { terrainHeight } from '../adapters/geoid'
import { easeInOutCubic } from '../kml/camera-reset'
import { useCameraStore } from './cameraStore'
import { cancelPendingFly } from './pendingFly'
import { cancelCameraAnimation, withTimeout } from './cameraShortcuts'
import { useEngineStore, type Engine } from './engineStore'
import { useKmlTourStore } from './kmlTourStore'
import { useLayerStore } from './layerStore'
import { FLY_DURATION_MS, tourPose, usePlaceStore, type Place } from './placeStore'
import { jumpDuration } from './settingsStore'
import { drawnGround } from './drawnGround'

/** 南側の視点で静止する時間 */
export const HOLD_MS = 4000
/** 飛行が終わってから、南側の視点に置き直すまでの余裕 */
const SETTLE_MS = 500
/** 注視点を中心に、近づきながら北側へ半周する時間 */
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
 * ステータスバー（LookAt のコピー）と一覧の開閉は、カメラを動かさないので除く。
 * ホイールは地図の上だけを見る（サイドバーのスクロールは、トラックパッドの慣性を含めて、やめる理由にしない）。戻り値は解除
 */
function watchInterruptions(): () => void {
  const onPointer = (e: Event) => {
    if (e.target instanceof Element && e.target.closest('.statusbar, .folder-header, .layer-info')) return
    cancelVisit()
  }
  const onWheel = (e: Event) => {
    if (e.target instanceof Element && e.target.closest('.map-area')) cancelVisit()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' && e.key !== 'Shift') cancelVisit()
  }
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
  }
}

let unwatch: (() => void) | null = null

/**
 * 注視点の地表の楕円体高。地形を表示していれば DEM から直接読む。取れなければ地図エンジンに聞くが、
 * 読み込み前は 0 が返るので、代用の値（fromDem が false）は、到着後に引き直す
 */
export async function placeGround(place: Place, engine: Engine, timeoutMs = GROUND_TIMEOUT_MS): Promise<{ height: number; fromDem: boolean }> {
  const dem = useLayerStore.getState().terrain ? await withTimeout(terrainHeight(place.lng, place.lat), timeoutMs) : null
  if (dem !== null && dem !== undefined) return { height: await drawnGround(place.lng, place.lat, dem), fromDem: true }
  const a = useCameraStore.getState().access[engine]
  const query = a?.surfaceHeight ?? a?.groundHeight
  return { height: query ? ((await withTimeout(query(place.lng, place.lat), timeoutMs)) ?? 0) : 0, fromDem: false }
}

/**
 * 観光ツアーの都市を訪れる: 南側から北を見る位置へ飛び、少し静止してから、注視点を中心に半周し、
 * 距離を半分に縮めて北側から南を見る。最後まで行ったら true、途中でやめたら false
 */
export async function visitPlace(place: Place): Promise<boolean> {
  cancelPendingFly()
  // KML のツアーの再生中は、動かさない（巡回のタイマーからの呼び出し。クリックは、先にツアーを一時停止する）
  if (useKmlTourStore.getState().status === 'playing') return false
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
  const surfaceHeight = () => placeGround(place, engine)

  const first = await surfaceHeight()
  if (!alive()) return false
  let target = { ...place, ground: first.height }
  fly(target)
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const poseFor = (t: number) => tourPose(target, t)
  await wait(jumpDuration(FLY_DURATION_MS) + SETTLE_MS)
  if (!alive()) return false
  if (!first.fromDem) target = { ...target, ground: (await surfaceHeight()).height }
  const a = access()
  if (!alive() || !a) return false
  // 飛行の途中で地形が読み込まれると、着地点がずれることがある（MapLibre）。南側の視点に置き直す
  await a.set(poseFor(0), target.ground)
  await wait(HOLD_MS - SETTLE_MS)
  if (!alive()) return false
  if (!reducedMotion()) {
    const start = performance.now()
    for (let t = 0; t < 1; ) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()))
      if (!alive()) return false
      t = Math.min((performance.now() - start) / ORBIT_MS, 1)
      if (t < 1) {
        const pose = poseFor(easeInOutCubic(t))
        if (a.step) a.step(pose, target.ground)
        else await a.set(pose, target.ground)
      }
    }
  }
  await a.set(poseFor(1), target.ground)
  return true
}
