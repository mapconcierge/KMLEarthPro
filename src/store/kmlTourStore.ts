// KML のツアー（gx:Tour）の再生。カメラは cameraStore の access で動かすので、3 エンジン共通

import { create } from 'zustand'
import { drawnGround } from './drawnGround'
import { geoidHeight, terrainHeight } from '../adapters/geoid'
import { toGroundMode } from '../kml/altitude-mode'
import { resolveAbsoluteView } from '../kml/camera'
import { featureAtPath, type FeaturePath } from '../kml/target'
import { resolveIconHref } from '../kml/style'
import { buildTimeline, frameAt, poseKey, viewKey, type Key, type Step, type Timeline } from '../kml/tour'
import type { AbstractView, TourItem } from '../kml/types'
import { useCameraStore } from './cameraStore'
import { cancelCameraAnimation, withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { useKmlStore } from './kmlStore'
import { useLayerStore } from './layerStore'
import { cancelVisit } from './tourVisit'
import { t } from '../i18n'

const HEIGHT_TIMEOUT_MS = 2500

export type TourStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended'

/** 音声の href を解くための情報 */
export interface SoundSource {
  resources?: Record<string, string>
  baseUrl?: string
}

interface State {
  /** entryId が null は、編集中の下書きの試し再生 */
  tour: ({ entryId: string | null; path: FeaturePath; name: string; items: TourItem[] } & SoundSource) | null
  /** 音声を鳴らせなかったとき */
  soundError: boolean
  /** 最後まで行ったら、最初から繰り返す（停止しても、選んだままにする） */
  repeat: boolean
  toggleRepeat: () => void
  status: TourStatus
  /** 再生の位置と長さ（秒） */
  time: number
  duration: number
  play: (entryId: string, path: FeaturePath) => Promise<void>
  /** 文書に入れていない項目を再生する */
  preview: (name: string, items: TourItem[], source: SoundSource) => Promise<void>
  pause: () => void
  /** 一時停止からは続きを、最後まで行ったあとは最初から */
  resume: () => void
  stop: () => void
}

let timeline: Timeline | null = null
/** 繰り返すときに、時間の表を作り直す元 */
let steps: Step[] = []
/** 再生のたびに増やし、古い非同期の処理をやめさせる */
let run = 0
/** 次に止まる TourControl の番号 */
let nextPause = 0
/** 直前に置いた姿勢（同じなら置き直さない。待ちの間は、カメラに触らない） */
let applied = ''
/** カメラを置くたび・利用者が止めるたびに増やし、遅れて届く古い set を捨てる */
let writes = 0
let unwatch: (() => void) | null = null

/** 鳴らし始めた音声（timeline.sounds の番号 → 要素） */
const audios = new Map<number, HTMLAudioElement>()

const playAudio = (a: HTMLAudioElement, failed: () => void) => {
  void a.play()?.catch((err: unknown) => {
    // 一時停止・停止で中断したものは、失敗にしない
    if ((err as DOMException)?.name !== 'AbortError') failed()
  })
}

function silence(forget: boolean) {
  for (const a of audios.values()) a.pause()
  if (forget) audios.clear()
}

const access = () => useCameraStore.getState().access[useEngineStore.getState().engine]
const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** 視点の高度を、楕円体高の絶対値にする。地形を表示していないときは、地表は 0 m */
async function absolute(view: AbstractView): Promise<AbstractView> {
  const terrain = useLayerStore.getState().terrain
  const { longitude: lng, latitude: lat } = view
  // ジオイド高は先に読んでおく（置くときに待たないように）
  const geoid = withTimeout(geoidHeight(lng, lat), HEIGHT_TIMEOUT_MS)
  const v = await resolveAbsoluteView(view, async () => (terrain ? await drawnGround(lng, lat, (await withTimeout(terrainHeight(lng, lat), HEIGHT_TIMEOUT_MS)) ?? 0) : 0))
  if (!terrain || toGroundMode(view.altitudeMode) !== 'absolute') {
    await geoid
    return v
  }
  // KML の absolute は標高（ジオイド基準）なので、ジオイド高を足す
  const n = (await geoid) ?? 0
  return { ...v, altitude: v.altitude + n }
}

const toStep = async (item: TourItem): Promise<Step> =>
  item.type !== 'flyTo' ? item : { type: 'flyTo', duration: item.duration, mode: item.mode, key: item.view && viewKey(await absolute(item.view)) }

function apply(time: number, final: boolean) {
  const a = access()
  if (!a || !timeline) return
  const f = frameAt(timeline, time, reducedMotion())
  const key = `${useEngineStore.getState().engine}|${f.moving && !final}|${JSON.stringify(f.pose)}`
  if (key === applied) return
  applied = key
  const seq = ++writes
  if (f.moving && !final && a.step) a.step(f.pose, f.targetHeight)
  else void a.set(f.pose, f.targetHeight, () => seq === writes)
}

/** 再生中に、利用者がほかの操作をしたら一時停止する（カメラの取り合いを防ぐ）。カメラを動かさない操作は除く */
function watchInterruptions(pause: () => void): () => void {
  const own = '.tour-player, .tour-editor, .time-slider, .statusbar, .folder-header, .layer-info, .kml-tree-caret'
  const inside = (e: Event, selector: string) => e.target instanceof Element && !!e.target.closest(selector)
  const onPointer = (e: Event) => !inside(e, own) && pause()
  const onWheel = (e: Event) => inside(e, '.map-area') && !inside(e, own) && pause()
  const onKey = (e: KeyboardEvent) => e.key !== 'Tab' && e.key !== 'Shift' && !inside(e, own) && pause()
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('keydown', onKey, true)
  }
}

export const useKmlTourStore = create<State>((set, get) => {
  const failed = () => set({ soundError: true })
  /** time までに鳴らし始める音声を鳴らす */
  const sound = (time: number) => {
    const tour = get().tour
    timeline?.sounds.forEach((s, i) => {
      if (s.at > time || audios.has(i) || !tour) return
      const url = resolveIconHref(s.href, tour.resources, tour.baseUrl)
      if (!url) return failed()
      const a = new Audio()
      // COEP（require-corp）の本番では、CORS で読まないと遮断される
      a.crossOrigin = 'anonymous'
      a.src = url
      a.addEventListener('error', failed)
      audios.set(i, a)
      playAudio(a, failed)
    })
  }

  const run_ = async (tour: NonNullable<State['tour']>) => {
    get().stop()
    const id = run
    set({ tour, status: 'loading' })
    const loaded = await Promise.all(tour.items.map(toStep))
    if (id !== run) return
    const pose = access()?.get()
    if (!pose) return get().stop()
    steps = loaded
    rewind(poseKey(pose))
    start()
  }

  /** from の視点から、最初の位置に戻す */
  const rewind = (from: Key) => {
    silence(true)
    timeline = buildTimeline(from, steps)
    nextPause = 0
    // 先頭の一時停止は、押した直後に止まってしまうので、数えない
    while (timeline.pauses[nextPause] === 0) nextPause++
    set({ time: 0, duration: timeline.duration })
  }

  const loop = (id: number) => {
    let last = performance.now()
    const frame = () => {
      if (id !== run || get().status !== 'playing' || !timeline) return
      const now = performance.now()
      // タブが裏にあった間などは、まとめて進めない
      let time = get().time + Math.min((now - last) / 1000, 1)
      last = now
      const stopAt = timeline.pauses[nextPause]
      if (stopAt !== undefined && time >= stopAt) {
        nextPause++
        time = stopAt
        set({ time })
        apply(time, true)
        sound(time)
        halt()
        return
      }
      if (time >= timeline.duration) {
        set({ time: timeline.duration })
        apply(timeline.duration, true)
        sound(timeline.duration)
        // 長さが無いツアーは、繰り返すと止まらないので除く
        if (get().repeat && timeline.duration > 0) {
          // 鳴っている音声が終わるのを待ってから、最後の視点から最初の視点へ
          if (![...audios.values()].some((a) => !a.ended && !a.error && !a.paused)) rewind(timeline.segments.at(-1)?.end ?? timeline.start)
          requestAnimationFrame(frame)
          return
        }
        unwatch?.()
        set({ status: 'ended' })
        return
      }
      set({ time })
      apply(time, false)
      sound(time)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }

  const halt = () => {
    run++
    unwatch?.()
    silence(false)
    set({ status: 'paused' })
  }

  const start = () => {
    cancelVisit()
    cancelCameraAnimation()
    applied = ''
    unwatch?.()
    unwatch = watchInterruptions(() => get().pause())
    set({ status: 'playing' })
    for (const a of audios.values()) if (!a.ended && !a.error) playAudio(a, failed)
    loop(++run)
  }

  return {
    tour: null,
    status: 'idle',
    time: 0,
    duration: 0,

    soundError: false,
    repeat: false,
    toggleRepeat: () => set({ repeat: !get().repeat }),

    play: async (entryId, path) => {
      const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
      const f = entry?.doc && featureAtPath(entry.doc, path)
      if (f?.kind !== 'Tour') return
      await run_({ entryId, path, name: f.name?.trim() || t('(ツアー)'), items: f.items, resources: entry!.resources, baseUrl: entry!.base?.url })
    },

    preview: (name, items, source) => run_({ entryId: null, path: [], name, items, ...source }),

    pause: () => {
      if (get().status !== 'playing') return
      writes++
      halt()
    },

    resume: () => {
      const { status, tour } = get()
      if (status === 'paused') start()
      else if (status === 'ended' && tour) void run_(tour)
    },

    stop: () => {
      run++
      writes++
      unwatch?.()
      silence(true)
      timeline = null
      set({ tour: null, status: 'idle', time: 0, duration: 0, soundError: false })
    },
  }
})

/** 視点へ移る（エディタの「この視点へ移動」）。再生と同じ高度の解釈にする */
export async function goToView(view: AbstractView): Promise<void> {
  useKmlTourStore.getState().stop()
  cancelVisit()
  cancelCameraAnimation()
  const f = frameAt(buildTimeline(viewKey(await absolute(view)), []), 0)
  await access()?.set(f.pose, f.targetHeight)
}

// 再生しているツアーが無くなったら（レイヤの削除・地物の削除）、止める
useKmlStore.subscribe((s) => {
  const t = useKmlTourStore.getState().tour
  if (!t || t.entryId === null) return
  const doc = s.entries.find((e) => e.id === t.entryId)?.doc
  const f = doc && featureAtPath(doc, t.path)
  if (f?.kind !== 'Tour' || f.items !== t.items) useKmlTourStore.getState().stop()
})
