import { useEngineStore, type Engine } from './engineStore'
import { useKmlStore, userFly, type KmlEntry } from './kmlStore'

/**
 * 読み込んだ文書への視点移動のうち、まだ着いていないもの。移動の前や途中でエンジンを切り替えても失われないよう、
 * エンジンの外で覚えておき、表示中のエンジンが着くか、利用者がカメラを動かすまで持ち越す。
 */
const waiting = new Map<string, string>() // エントリの id → 系統（編集で id が変わっても追う）

const lineageOf = (e: KmlEntry) => e.lineage ?? e.id
const ready = (e: KmlEntry) => e.status === 'loaded' && !!e.doc && e.autoFly !== false && !e.hidden

useKmlStore.subscribe((state, prev) => {
  if (state.entries === prev.entries) return
  for (const [id, lineage] of [...waiting]) {
    const now = state.entries.find((e) => e.id === id) ?? state.entries.find((e) => lineageOf(e) === lineage)
    if (now?.id === id && !now.hidden) continue
    waiting.delete(id)
    if (now && !now.hidden) waiting.set(now.id, lineage)
  }
  const before = new Set(prev.entries.filter(ready).map((e) => e.id))
  for (const e of state.entries) if (ready(e) && !before.has(e.id)) waiting.set(e.id, lineageOf(e))
})

export const isFlyPending = (id: string) => waiting.has(id)

/** エンジンが目的地に着いた。表示していないエンジンの移動は、利用者に見えていないので数えない */
export function flyArrived(id: string, engine: Engine): void {
  if (useEngineStore.getState().engine === engine) waiting.delete(id)
}

/** 利用者がカメラを動かした、または別の場所へ移動した。持ち越さない */
export const cancelPendingFly = () => waiting.clear()
userFly.onStart = cancelPendingFly

/** エンジン切替でカメラを引き継いだあとに、着いていない移動をやり直す（描画の準備がまだなら、描いたときに飛ぶ） */
export function resumePendingFly(engine: Engine): void {
  const last = [...waiting].at(-1)
  if (!last || useEngineStore.getState().engine !== engine) return
  useKmlStore.getState().flyers[engine]?.(last[0])
  waiting.set(...last) // 呼んだ flyer は「別の場所への移動」として取り消すので、戻しておく
}

// 地図・下部の北／直下ボタン・キー操作は、利用者がカメラを動かす操作
const onInput = (e: Event) => {
  if (e.type === 'keydown') {
    if (!['Tab', 'Enter', ' ', 'Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) cancelPendingFly()
  } else if ((e.target as Element | null)?.closest?.('.map-area, .status-bar')) cancelPendingFly()
}
for (const type of ['pointerdown', 'wheel', 'keydown']) globalThis.window?.addEventListener(type, onInput, { capture: true, passive: true })
