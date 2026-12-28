import { create } from 'zustand'
import { DEFAULT_PATH_ALTITUDE, DEFAULT_PATH_NAME, DEFAULT_PATH_STYLE, DEFAULT_POLYGON_NAME, pushHistory, type PathGeomAltitude, type PathPoint, type PathShape, type PathSnapshot, type PathStyleSpec } from '../kml/path'
import type { FeaturePath } from '../kml/target'
import { t } from '../i18n'

/**
 * パスの下書き（「追加 ▸ パス」で作る線、または既存の LineString の編集）。Google Earth Pro の「新しいパス」と同じく、
 * 確定（OK）までは文書に入れない（キャンセルで破棄）。線・点は、地図の上に重ねる HTML の層（PathDraftLayer.tsx）で、エンジンを問わず編集できる。
 * 点の編集（追加・移動・挿入・削除・全消去）は、履歴（Undo / Redo）に積む
 */
export type PathTarget =
  /** KML レイヤー（entryId）の folderPath のフォルダの末尾へ */
  | { kind: 'doc'; entryId: string; folderPath: FeaturePath }
  /** パネルのフォルダの末尾へ（新しい KML レイヤーとして） */
  | { kind: 'panel'; folderId: string }
  /** 既存の LineString の Placemark の編集（OK で、その Placemark を書き換える） */
  | { kind: 'edit'; entryId: string; path: FeaturePath }

export interface PathDraft {
  /** 描く形: 線（パス）か、ポリゴン（閉じた輪）。ポリゴンは、最後の点と最初の点が、自動でつながる */
  shape: PathShape
  target: PathTarget
  name: string
  description: string
  points: PathPoint[]
  /** 選択中の点（削除の対象）。なければ null */
  selected: number | null
  style: PathStyleSpec
  /** 高度の指定（高度モード・extrude・tessellate と、全点に当てる高度。null は、各点の元の高度を保つ）。履歴の対象外 */
  geom: PathGeomAltitude
  /** スタイルを触ったか（既存の編集で、触っていなければ、スタイルを書き換えない） */
  styleTouched: boolean
  /** 履歴（Undo で戻す手 / Redo でやり直す手） */
  past: PathSnapshot[]
  future: PathSnapshot[]
}

interface PathDraftState {
  draft: PathDraft | null
  /** 下書きを始める（いまの下書きは破棄する）。既存の編集では、現在の値を渡す */
  start: (target: PathTarget, initial?: Partial<Pick<PathDraft, 'shape' | 'name' | 'description' | 'points' | 'style' | 'geom'>>) => void
  /** 名前・説明・スタイルの変更（履歴の対象外） */
  patch: (p: Partial<Pick<PathDraft, 'name' | 'description' | 'style' | 'geom'>>) => void
  select: (i: number | null) => void
  /** 末尾に点を足す */
  addPoint: (p: PathPoint) => void
  /** i の位置に点を挿入する（中点のハンドル）。選択も、その点にする */
  insertPoint: (i: number, p: PathPoint) => void
  deletePoint: (i: number) => void
  clear: () => void
  /** ドラッグの開始: いまの状態を、履歴に 1 手として積む（ドラッグ中の動きは、履歴に積まない） */
  beginMove: () => void
  /** ドラッグ中: 点の位置を更新する（履歴に積まない） */
  movePoint: (i: number, p: Pick<PathPoint, 'lng' | 'lat' | 'height'>) => void
  /** ドラッグの終了: 動いていなければ、beginMove で積んだ 1 手を取り消す（クリックだけで、履歴を汚さない） */
  endMove: (moved: boolean) => void
  undo: () => void
  redo: () => void
  cancel: () => void
}

const snap = (d: PathDraft): PathSnapshot => ({ points: d.points, selected: d.selected })

/** 点の編集を、履歴つきで行う（新しい編集で、Redo の履歴は捨てる） */
function edit(d: PathDraft, points: PathPoint[], selected: number | null): PathDraft {
  return { ...d, points, selected, past: pushHistory(d.past, snap(d)), future: [] }
}

export const usePathDraft = create<PathDraftState>((set) => {
  const update = (fn: (d: PathDraft) => PathDraft | null) => set((s) => (s.draft ? { draft: fn(s.draft) ?? s.draft } : s))
  return {
    draft: null,
    start: (target, initial = {}) =>
      set({
        draft: {
          shape: initial.shape ?? 'line',
          target,
          name: initial.name ?? t(initial.shape === 'polygon' ? DEFAULT_POLYGON_NAME : DEFAULT_PATH_NAME),
          description: initial.description ?? '',
          points: initial.points ?? [],
          selected: null,
          style: initial.style ?? DEFAULT_PATH_STYLE(),
          geom: initial.geom ?? DEFAULT_PATH_ALTITUDE(),
          styleTouched: target.kind !== 'edit', // 新規は、スタイルを必ず書く。既存の編集は、触ったときだけ
          past: [],
          future: [],
        },
      }),
    patch: (p) => update((d) => ({ ...d, ...p, ...('style' in p ? { styleTouched: true } : {}) })),
    select: (i) => update((d) => ({ ...d, selected: i })),
    addPoint: (p) => update((d) => edit(d, [...d.points, p], d.points.length)),
    insertPoint: (i, p) => update((d) => edit(d, [...d.points.slice(0, i), p, ...d.points.slice(i)], i)),
    deletePoint: (i) =>
      update((d) => {
        if (i < 0 || i >= d.points.length) return null
        const points = d.points.filter((_, k) => k !== i)
        return edit(d, points, points.length === 0 ? null : Math.min(i, points.length - 1))
      }),
    clear: () => update((d) => (d.points.length === 0 ? null : edit(d, [], null))),
    beginMove: () => update((d) => ({ ...d, past: pushHistory(d.past, snap(d)) })),
    movePoint: (i, p) => update((d) => (i < 0 || i >= d.points.length ? null : { ...d, points: d.points.map((q, k) => (k === i ? { ...q, ...p } : q)), selected: i })),
    endMove: (moved) => update((d) => (moved ? { ...d, future: [] } : { ...d, past: d.past.slice(0, -1) })), // 動いたときだけ、新しい編集として Redo の履歴を捨てる
    undo: () =>
      update((d) => {
        const prev = d.past.at(-1)
        return prev ? { ...d, points: prev.points, selected: prev.selected, past: d.past.slice(0, -1), future: [...d.future, snap(d)] } : null
      }),
    redo: () =>
      update((d) => {
        const next = d.future.at(-1)
        return next ? { ...d, points: next.points, selected: next.selected, future: d.future.slice(0, -1), past: pushHistory(d.past, snap(d)) } : null
      }),
    cancel: () => set({ draft: null }),
  }
})
