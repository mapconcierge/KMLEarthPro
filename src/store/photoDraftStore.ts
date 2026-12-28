import { create } from 'zustand'
import type { PhotoGeo } from '../kml/photo-overlay'
import type { FeaturePath } from '../kml/target'
import { releaseImage, type OverlayImage } from './overlayDraftStore'
import { t } from '../i18n'

/**
 * フォト オーバーレイ（PhotoOverlay）の下書き（「追加 ▸ フォト オーバーレイ」）。確定（OK）までは文書に入れない（キャンセルで破棄）。
 * 写真の位置・視点・視体積は、地図の上の層（PhotoDraftLayer.tsx）のハンドルと、ダイアログの数値で編集し、履歴（Undo / Redo）に積む
 */
export type PhotoTarget =
  | { kind: 'doc'; entryId: string; folderPath: FeaturePath }
  | { kind: 'panel'; folderId: string }
  /** 既存の PhotoOverlay の編集（OK で、その PhotoOverlay を書き換える） */
  | { kind: 'edit'; entryId: string; path: FeaturePath }

export interface PhotoDraft {
  target: PhotoTarget
  name: string
  description: string
  image: OverlayImage | null
  geo: PhotoGeo
  /** 既存の編集で、開いた時点の位置・視点・視体積（触っていない視点は、文書の視点を、そのまま保つために使う）。新規は null */
  origin: PhotoGeo | null
  /** 視野の端のハンドルを動かすとき、写真の縦横比を保つ（上下の視野を、写真の縦横比に合わせ直す） */
  lockAspect: boolean
  /** 写真を、ビューアーの表示で確認している */
  preview: boolean
  /** 画像を選んだとき、初期の位置を決めるための、画面の中心と、画面の幅の約 60% の経度の幅（度） */
  anchor: { lng: number; lat: number; widthDeg: number }
  past: PhotoGeo[]
  future: PhotoGeo[]
}

const HISTORY_LIMIT = 200
const push = (past: PhotoGeo[], g: PhotoGeo): PhotoGeo[] => [...past, g].slice(-HISTORY_LIMIT)

interface PhotoDraftState {
  draft: PhotoDraft | null
  start: (target: PhotoTarget, anchor: PhotoDraft['anchor'], geo: PhotoGeo, initial?: Partial<Pick<PhotoDraft, 'name' | 'description' | 'image' | 'origin'>>) => void
  /** 名前・説明・画像（位置以外。履歴の対象外） */
  patch: (p: Partial<Pick<PhotoDraft, 'name' | 'description' | 'image' | 'geo' | 'anchor' | 'lockAspect' | 'preview'>>) => void
  /** 位置・視点・視体積を置き換える（履歴に積む。新しい編集で、Redo は捨てる） */
  setGeo: (g: PhotoGeo) => void
  beginDrag: () => void
  dragGeo: (g: PhotoGeo) => void
  endDrag: (moved: boolean) => void
  undo: () => void
  redo: () => void
  cancel: () => void
}

export const usePhotoDraft = create<PhotoDraftState>((set, get) => {
  const update = (fn: (d: PhotoDraft) => PhotoDraft | null) => set((s) => (s.draft ? { draft: fn(s.draft) ?? s.draft } : s))
  return {
    draft: null,
    start: (target, anchor, geo, initial = {}) => {
      releaseImage(get().draft?.image)
      set({ draft: { target, name: initial.name ?? t('無題 - フォト オーバーレイ'), description: initial.description ?? '', image: initial.image ?? null, geo, origin: initial.origin ?? null, lockAspect: true, preview: false, anchor, past: [], future: [] } })
    },
    patch: (p) => update((d) => ({ ...d, ...p })),
    setGeo: (g) => update((d) => ({ ...d, past: push(d.past, d.geo), future: [], geo: g })),
    beginDrag: () => update((d) => ({ ...d, past: push(d.past, d.geo) })),
    dragGeo: (g) => update((d) => ({ ...d, geo: g })),
    endDrag: (moved) => update((d) => (moved ? { ...d, future: [] } : { ...d, past: d.past.slice(0, -1) })),
    undo: () =>
      update((d) => {
        const prev = d.past.at(-1)
        return prev ? { ...d, geo: prev, past: d.past.slice(0, -1), future: [...d.future, d.geo] } : null
      }),
    redo: () =>
      update((d) => {
        const next = d.future.at(-1)
        return next ? { ...d, geo: next, future: d.future.slice(0, -1), past: push(d.past, d.geo) } : null
      }),
    cancel: () => {
      releaseImage(get().draft?.image)
      set({ draft: null })
    },
  }
})
