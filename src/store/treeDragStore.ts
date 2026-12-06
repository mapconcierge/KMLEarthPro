import { create } from 'zustand'
import type { FeaturePath } from '../kml/target'

/** ツリーの地物のドラッグの、ドラッグ中の項目と、いまのドロップ先の表示（レイヤーごとの KmlTree と、レイヤー名の行で共有する） */
export interface TreeDragSource {
  entryId: string
  path: FeaturePath
}
export interface TreeDropOver {
  entryId: string
  /** 行の位置（レイヤー名の行は []） */
  path: FeaturePath
  /** before/after は行の手前・後ろ、into はそのフォルダ（レイヤー）の中の末尾 */
  pos: 'before' | 'after' | 'into'
}

interface TreeDragState {
  drag: TreeDragSource | null
  over: TreeDropOver | null
  setDrag: (d: TreeDragSource | null) => void
  setOver: (o: TreeDropOver | null) => void
}

export const useTreeDrag = create<TreeDragState>((set) => ({
  drag: null,
  over: null,
  setDrag: (drag) => set({ drag, over: null }),
  setOver: (over) =>
    set((s) => (s.over && over && s.over.entryId === over.entryId && s.over.pos === over.pos && s.over.path.join('/') === over.path.join('/') ? s : { over })),
}))

/** ドラッグの MIME（独自の型。地図へのファイルのドロップ・レイヤーのドラッグと干渉しない） */
export const TREE_DRAG_MIME = 'application/x-kmlearthpro-feature'
