// KML のツアー（gx:Tour）の再生。カメラは cameraStore の access で動かすので、3 エンジン共通

import { create } from 'zustand'
import { drawnGround } from './drawnGround'
import { geoidHeight, terrainHeight } from '../adapters/geoid'
import { toGroundMode } from '../kml/altitude-mode'
import { resolveAbsoluteView } from '../kml/camera'
import { featureAtPath, type FeaturePath } from '../kml/target'
import { resolveIconHref } from '../kml/style'
import { buildTimeline, frameAt, poseKey, viewKey, type Key, type Step, type Timeline } from '../kml/tour'
import { childrenOf, type AbstractView, type Feature, type Tour, type TourItem } from '../kml/types'
import { useCameraStore } from './cameraStore'
import { cancelCameraAnimation, withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { useKmlStore, type KmlEntry } from './kmlStore'
import { entryWithDoc, updateTargets, swapEntry } from '../kml/linkManager'
import { resolveHref } from '../kml/networkLink'
import { parseKml } from '../kml/parse'
import { serializeKml } from '../kml/serialize'
import { applyUpdate } from '../kml/update'
import { pathOf } from '../kml/tree-path'
import { useLayerStore } from './layerStore'
import { cancelVisit } from './tourVisit'
import { t } from '../i18n'

const HEIGHT_TIMEOUT_MS = 2500

export type TourStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended'

/** 音声の href を解くための情報 */
export interface SoundSource {
  resources?: Record<string, string>
  baseUrl?: string
  /** 試し再生で、targetHref の無い Update の対象になる文書 */
  entryId?: string
}

interface State {
  /** entryId が null は、編集中の下書きの試し再生 */
  tour: ({ entryId: string | null; path: FeaturePath; name: string; items: TourItem[]; sourceId?: string } & Omit<SoundSource, 'entryId'>) | null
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

/** AnimatedUpdate の対象の文書。original は再生前のエントリ */
interface UpdateTarget {
  original: KmlEntry
  currentId: string
  ops: { at: number; changes: string; namespaces?: Record<string, string> }[]
  /** 適用済みの数と、その結果の KML */
  applied: number
  kml: string
}
let targets: UpdateTarget[] = []
/** 文書を差し替えている間は、下の「ツアーが無くなったら止める」を働かせない */
let swapping = false
/** 再生を始めたときのツアー（文書を差し替える前の ID と項目）。最初から再生し直すときに使う */
let started: State['tour'] = null

/** root の中の、tour と同じツアーの位置（id があれば id、無ければ名前と項目）。同じ位置を先に見る */
function findTour(root: Feature, tour: Tour, hint: FeaturePath): FeaturePath | null {
  const same = (f: Feature) => f.kind === 'Tour' && (tour.id ? f.id === tour.id : f.name === tour.name && JSON.stringify(f.items) === JSON.stringify(tour.items))
  const at = hint.reduce<Feature | undefined>((f, i) => f && childrenOf(f)[i], root)
  if (at && same(at)) return hint
  const walk = (f: Feature, path: FeaturePath): FeaturePath | null =>
    same(f) ? path : childrenOf(f).reduce<FeaturePath | null>((found, c, i) => found ?? walk(c, [...path, i]), null)
  return walk(root, [])
}

/** 再生する Update を、対象の文書ごとにまとめる */
function prepareUpdates(timeline: Timeline, sourceId: string | null | undefined) {
  targets = []
  const { entries } = useKmlStore.getState()
  const source = entries.find((e) => e.id === sourceId)
  for (const u of timeline.updates) {
    // 同じ URL の文書を複数読み込んでいれば、すべてを書き換える（NetworkLinkControl の Update と同じ）
    let matched: (KmlEntry | undefined)[] = [source]
    if (u.targetHref) {
      const to = resolveHref(u.targetHref, source?.base ?? {}, source?.files, globalThis.location?.protocol)
      const url = to.kind === 'url' ? to.url.replace(/#.*$/, '') : to.kind === 'file' ? `file:${to.name}` : undefined
      matched = url ? updateTargets(entries, url, source?.files) : []
    }
    const docs = matched.filter((e): e is KmlEntry => !!e?.doc)
    if (!docs.length) console.warn(`[Tour] AnimatedUpdate の対象がありません: ${u.targetHref || '(このツアーの文書)'}`)
    for (const entry of docs) {
      let target = targets.find((x) => x.original.id === entry.id)
      if (!target) targets.push((target = { original: entry, currentId: entry.id, ops: [], applied: 0, kml: '' }))
      // 中身の名前空間の接頭辞は、ツアーのある文書で宣言されている
      target.ops.push({ at: u.at, changes: u.changes, namespaces: source?.doc?.namespaces })
    }
  }
}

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

  /** 差し替えた文書の中で、再生中のツアーを指し直す */
  const follow = (oldId: string, next: KmlEntry) => {
    const tour = get().tour
    if (tour?.entryId !== oldId || !next.doc) return
    const before = started?.items
    const find = (f: Feature): Tour | undefined => {
      if (f.kind === 'Tour') return (f.name?.trim() || t('(ツアー)')) === tour.name && f.items.length === before?.length ? f : undefined
      for (const c of childrenOf(f)) {
        const found = find(c)
        if (found) return found
      }
    }
    const here = featureAtPath(next.doc, tour.path)
    const found = here?.kind === 'Tour' ? here : find(next.doc.root)
    const path = found && pathOf(next.doc.root, found)
    set({ tour: path ? { ...tour, entryId: next.id, path, items: found.items } : { ...tour, entryId: null } })
  }

  /**
   * NetworkLink の Update が、再生中に対象の文書を差し替えることがある。いまのエントリと戻し先を取り直す。
   * 戻し先が変わった（変化を作り直す必要がある）なら true
   */
  const sync = (target: UpdateTarget): boolean => {
    const { entries } = useKmlStore.getState()
    const lineage = target.original.lineage ?? target.original.id
    const current = entries.find((e) => e.id === target.currentId) ?? entries.find((e) => (e.lineage ?? e.id) === lineage)
    if (!current) return false
    const original = current.original ?? (current.id !== target.currentId ? current : target.original)
    const stale = original !== target.original
    target.original = original
    target.currentId = current.id
    return stale
  }

  /** target の文書を next に差し替える */
  const replace = (target: UpdateTarget, next: KmlEntry) => {
    const current = useKmlStore.getState().entries.find((e) => e.id === target.currentId)
    if (!current) return
    swapping = true
    // 再生中に変えた一覧の状態（表示・入っているフォルダ）と、いまの親（親の差し替えで ID が変わる）は、引き継ぐ
    const entry = { ...next, hidden: current.hidden, folderId: current.folderId, parent: current.parent, autoFly: false }
    swapEntry(current.id, entry)
    follow(current.id, entry)
    target.currentId = entry.id
    swapping = false
  }

  /** 時刻 time の文書にする（戻るときは、再生前から作り直す） */
  const update = (time: number) => {
    for (const target of targets) {
      const count = target.ops.filter((o) => o.at <= time).length
      const stale = sync(target)
      if (count === target.applied && !stale) continue
      if (count < target.applied || stale) {
        target.applied = 0
        target.kml = ''
      }
      if (!count) {
        replace(target, target.original)
        continue
      }
      const doc0 = target.original.doc!
      let kml = target.kml || serializeKml(doc0)
      for (const op of target.ops.slice(target.applied, count)) {
        const result = applyUpdate(kml, op.changes, { ...doc0.namespaces, ...op.namespaces })
        for (const issue of result.issues) console.warn(`[Tour] ${issue}`)
        kml = result.kml
      }
      target.applied = count
      target.kml = kml
      replace(target, { ...entryWithDoc(target.original, parseKml(kml), kml), original: target.original })
    }
  }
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
    // 止めると再生前の文書に戻り、適用中の ID は無くなる。元の ID に付け替えておく
    const originalId = <T extends string | null | undefined>(id: T) => (useKmlStore.getState().entries.find((e) => e.id === id)?.original?.id ?? id) as T
    tour = { ...tour, entryId: originalId(tour.entryId), sourceId: originalId(tour.sourceId) }
    get().stop()
    const id = run
    started = tour
    set({ tour, status: 'loading' })
    const loaded = await Promise.all(tour.items.map(toStep))
    if (id !== run) return
    const pose = access()?.get()
    if (!pose) return get().stop()
    steps = loaded
    rewind(poseKey(pose))
    // 止めると再生前の文書に戻るので、ID が変わっていることがある。start() より前に、対象を決める
    prepareUpdates(timeline!, tour.entryId ?? tour.sourceId)
    update(0)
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
        update(time)
        halt()
        return
      }
      if (time >= timeline.duration) {
        set({ time: timeline.duration })
        apply(timeline.duration, true)
        sound(timeline.duration)
        update(timeline.duration)
        // 長さが無いツアーは、繰り返すと止まらないので除く
        if (get().repeat && timeline.duration > 0) {
          // 鳴っている音声が終わるのを待ってから、最後の視点から最初の視点へ
          if (![...audios.values()].some((a) => !a.ended && !a.error && !a.paused)) {
            rewind(timeline.segments.at(-1)?.end ?? timeline.start)
            update(0)
          }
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
      update(time)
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
      let entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
      let f = entry?.doc && featureAtPath(entry.doc, path)
      if (f?.kind !== 'Tour') return
      // AnimatedUpdate を適用中の文書のツアーは、元の文書に戻してから、その中の同じツアーを再生する
      if (entry!.original) {
        const id = entry!.original.id
        get().stop()
        entry = useKmlStore.getState().entries.find((e) => e.id === id)
        const found = entry?.doc && findTour(entry.doc.root, f, path)
        if (!found) return
        ;[entryId, path, f] = [id, found, featureAtPath(entry!.doc!, found) as typeof f]
      }
      await run_({ entryId, path, name: f.name?.trim() || t('(ツアー)'), items: f.items, resources: entry!.resources, baseUrl: entry!.base?.url })
    },

    preview: (name, items, { entryId, ...source }) => run_({ entryId: null, path: [], name, items, sourceId: entryId, ...source }),

    pause: () => {
      if (get().status !== 'playing') return
      writes++
      halt()
    },

    resume: () => {
      const { status, tour } = get()
      if (status === 'paused') start()
      else if (status === 'ended' && tour) {
        // 止めて再生前の文書に戻してから、始めたときのツアーを再生する
        if (started) void run_(started)
      }
    },

    stop: () => {
      run++
      writes++
      unwatch?.()
      silence(true)
      timeline = null
      const restore = targets
      targets = []
      for (const target of restore) {
        sync(target)
        if (target.applied) replace(target, target.original)
      }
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
useKmlStore.subscribe((s, prev) => {
  const t = useKmlTourStore.getState().tour
  if (swapping || !t || t.entryId === null) return
  const entry = s.entries.find((e) => e.id === t.entryId)
  if (!entry) {
    // NetworkLink の Update がツアーのある文書を差し替えた（lineage が同じ）なら、差し替え先を追う
    const old = prev.entries.find((e) => e.id === t.entryId)
    const next = old && s.entries.find((e) => (e.lineage ?? e.id) === (old.lineage ?? old.id))
    const tour = old?.doc && featureAtPath(old.doc, t.path)
    const path = next?.doc && tour?.kind === 'Tour' && findTour(next.doc.root, tour, t.path)
    const found = next?.doc && path ? (featureAtPath(next.doc, path) as Tour) : undefined
    // ツアーの中身が変わっていなければ、再生を続ける
    if (next && path && found && JSON.stringify(found.items) === JSON.stringify(tour && tour.kind === 'Tour' ? tour.items : null)) {
      const moved = { entryId: next.id, path, items: found.items }
      if (started?.entryId === t.entryId) started = { ...started, ...moved }
      useKmlTourStore.setState({ tour: { ...t, ...moved } })
      return
    }
    return useKmlTourStore.getState().stop()
  }
  const f = entry.doc && featureAtPath(entry.doc, t.path)
  if (f?.kind !== 'Tour' || f.items !== t.items) useKmlTourStore.getState().stop()
})
