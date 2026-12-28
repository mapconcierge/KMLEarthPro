import { create } from 'zustand'
import type { ModelHeights } from '../kml/model-pose'
import type { FeaturePath } from '../kml/target'
import type { ModelGeom } from '../kml/types'
import { t } from '../i18n'

/**
 * 3D モデル（<Model> の Placemark）の下書き（「追加 ▸ 3Dモデル」）。確定（OK）までは文書に入れない。
 * 位置・向き・縮尺は、地図の上の層（ModelDraftLayer.tsx）とダイアログ（ModelDialog.tsx）で編集し、履歴（Undo / Redo）に積む。
 * 下書きのモデルも、地図に描く（model-controller.ts）
 */
export type ModelTarget =
  | { kind: 'doc'; entryId: string; folderPath: FeaturePath }
  | { kind: 'panel'; folderId: string }
  | { kind: 'edit'; entryId: string; path: FeaturePath }

export interface ModelDraft {
  target: ModelTarget
  name: string
  description: string
  geom: ModelGeom
  /** この下書きで選んだモデルのファイル（KML 基準のパス → 中身）。既存の編集で、ファイルを選び直さなければ空 */
  files: Record<string, Uint8Array>
  /** 縮尺の x・y・z を同じ値にする */
  lockScale: boolean
  past: ModelGeom[]
  future: ModelGeom[]
}

const HISTORY_LIMIT = 200
const push = (past: ModelGeom[], g: ModelGeom): ModelGeom[] => [...past, g].slice(-HISTORY_LIMIT)

interface ModelDraftState {
  draft: ModelDraft | null
  /** 下書きのモデルを描いた高さ（編集のハンドルを、同じ高さに置く） */
  heights: ModelHeights | null
  /** 下書きのモデルを描けなかった理由 */
  error: string
  start: (target: ModelTarget, geom: ModelGeom, initial?: Partial<Pick<ModelDraft, 'name' | 'description'>>) => void
  patch: (p: Partial<Pick<ModelDraft, 'name' | 'description' | 'files' | 'lockScale' | 'geom'>>) => void
  setGeom: (p: Partial<ModelGeom>) => void
  beginDrag: () => void
  dragGeom: (p: Partial<ModelGeom>) => void
  endDrag: (moved: boolean) => void
  undo: () => void
  redo: () => void
  setError: (error: string) => void
  /** 描けたときの高さを覚えて、エラーを消す */
  setDrawn: (heights: ModelHeights) => void
  cancel: () => void
}

export const useModelDraft = create<ModelDraftState>((set) => {
  const update = (fn: (d: ModelDraft) => ModelDraft | null) => set((s) => (s.draft ? { draft: fn(s.draft) ?? s.draft } : s))
  return {
    draft: null,
    error: '',
    heights: null,
    start: (target, geom, initial = {}) =>
      set({ error: '', heights: null, draft: { target, name: initial.name ?? t('無題 - 3Dモデル'), description: initial.description ?? '', geom, files: {}, lockScale: geom.scale.x === geom.scale.y && geom.scale.y === geom.scale.z, past: [], future: [] } }),
    patch: (p) => update((d) => ({ ...d, ...p })),
    setGeom: (p) => update((d) => ({ ...d, past: push(d.past, d.geom), future: [], geom: { ...d.geom, ...p } })),
    beginDrag: () => update((d) => ({ ...d, past: push(d.past, d.geom) })),
    dragGeom: (p) => update((d) => ({ ...d, geom: { ...d.geom, ...p } })),
    endDrag: (moved) => update((d) => (moved ? { ...d, future: [] } : { ...d, past: d.past.slice(0, -1) })),
    undo: () =>
      update((d) => {
        const prev = d.past.at(-1)
        return prev ? { ...d, geom: prev, past: d.past.slice(0, -1), future: [...d.future, d.geom] } : null
      }),
    redo: () =>
      update((d) => {
        const next = d.future.at(-1)
        return next ? { ...d, geom: next, future: d.future.slice(0, -1), past: push(d.past, d.geom) } : null
      }),
    setError: (error) => set((s) => (s.error === error ? s : { error })),
    setDrawn: (heights) => set((s) => (s.error === '' && s.heights?.ellipsoid === heights.ellipsoid && s.heights.msl === heights.msl ? s : { error: '', heights })),
    cancel: () => set({ draft: null, error: '', heights: null }),
  }
})
