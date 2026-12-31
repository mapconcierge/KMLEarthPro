import { CAMERA_SHORTCUTS, isEditableTarget } from './cameraShortcuts'
import { useEngineStore, type Engine } from './engineStore'
import { isEntryHidden, useKmlStore, userFly, type KmlEntry } from './kmlStore'

/**
 * 読み込んだ文書への視点移動のうち、まだ着いていないもの。移動の前や途中でエンジンを切り替えても失われないよう、
 * エンジンの外で覚えておき、表示中のエンジンが着くか、利用者がカメラを動かすまで持ち越す。
 */
const waiting = new Map<string, string>() // エントリの id → 系統（編集で id が変わっても追う）

const lineageOf = (e: KmlEntry) => e.lineage ?? e.id
const ready = (e: KmlEntry) => e.status === 'loaded' && !!e.doc && e.autoFly !== false

useKmlStore.subscribe((state, prev) => {
  if (state.entries === prev.entries) return
  for (const [id, lineage] of [...waiting]) {
    const now = state.entries.find((e) => e.id === id) ?? state.entries.find((e) => lineageOf(e) === lineage)
    const shown = now && !isEntryHidden(state.entries, now.id) // 親を隠した文書（NetworkLink の先）も取り消す
    if (shown && now.id === id) continue
    waiting.delete(id)
    if (shown) waiting.set(now.id, lineage)
  }
  const before = new Set(prev.entries.filter(ready).map((e) => e.id))
  for (const e of state.entries) if (ready(e) && !before.has(e.id) && !isEntryHidden(state.entries, e.id)) waiting.set(e.id, lineageOf(e))
})

export const isFlyPending = (id: string) => waiting.has(id)

/**
 * エンジンが目的地に着いた。表示していないエンジンの移動は、利用者に見えていないので数えない。
 * それより前に読み込んだ文書への移動は、この移動に追い越されたので、持ち越さない
 */
export function flyArrived(id: string, engine: Engine): void {
  if (useEngineStore.getState().engine !== engine || !waiting.has(id)) return
  for (const older of [...waiting.keys()]) {
    waiting.delete(older)
    if (older === id) break
  }
}

/** 利用者がカメラを動かした、または別の場所へ移動した回数 */
let moves = 0

/** 利用者がカメラを動かした、または別の場所へ移動した。持ち越さない */
export const cancelPendingFly = () => {
  moves++
  waiting.clear()
}

/** 呼んだ時点から、利用者のカメラ操作や別の移動がないかを返す関数を作る（待ってから飛ぶ処理が、新しい移動を上書きしないため） */
export function watchNewerMove(): () => boolean {
  const start = moves
  return () => moves === start
}
userFly.onStart = cancelPendingFly

/** エンジン切替でカメラを引き継いだあとに、着いていない移動をやり直す（描画の準備がまだなら、描いたときに飛ぶ） */
export function resumePendingFly(engine: Engine): void {
  const last = [...waiting].at(-1)
  if (!last || useEngineStore.getState().engine !== engine) return
  useKmlStore.getState().flyers[engine]?.(last[0])
  waiting.set(...last) // 呼んだ flyer は「別の場所への移動」として取り消すので、戻しておく
}

// 地図の上のキーで、カメラを動かすもの（各エンジンの矢印キー・拡大縮小）
const MAP_KEYS = /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Equal|Minus|NumpadAdd|NumpadSubtract)$/
const inMap = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('.map-area')

function movesCamera(e: KeyboardEvent): boolean {
  if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return false // 文字の入力やブラウザの操作
  return (!e.shiftKey && !!CAMERA_SHORTCUTS[e.code]) || (MAP_KEYS.test(e.code) && inMap(e.target))
}

// 地図・下部の北／直下ボタン・カメラのキー操作は、利用者がカメラを動かす操作
const onInput = (e: Event) => {
  if (e.type === 'keydown') {
    if (movesCamera(e as KeyboardEvent)) cancelPendingFly()
  } else if (inMap(e.target) || (e.target as Element | null)?.closest?.('.status-bar')) cancelPendingFly()
}
for (const type of ['pointerdown', 'wheel', 'keydown']) globalThis.window?.addEventListener(type, onInput, { capture: true, passive: true })
