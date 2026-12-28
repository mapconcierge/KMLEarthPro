// 「場所」パネルで選んでいる項目（整理用フォルダ・KML レイヤー・中の地物）と、整理用フォルダの開閉。
// 上部メニューの「編集」「追加」「保存」は、ここで選んでいる項目に対して働く

import { create } from 'zustand'
import { featureAtPath, type FeaturePath } from '../kml/target'
import { pathOf } from '../kml/tree-path'
import type { Feature } from '../kml/types'
import { useKmlStore, type KmlEntry } from './kmlStore'

export type PlaceSelection =
  | { kind: 'folder'; id: string }
  /** path が [] ならレイヤー全体。編集でエントリの ID や地物の位置が変わっても追えるように、lineage と地物も持つ */
  | { kind: 'item'; entryId: string; lineage: string; path: FeaturePath; feature: Feature; siblings: Feature[] }

interface State {
  selected: PlaceSelection | null
  /** 閉じている整理用フォルダ */
  closed: Record<string, boolean>
  selectFolder: (id: string) => void
  selectItem: (entryId: string, path: FeaturePath) => void
  clear: () => void
  setFolderOpen: (id: string, open: boolean) => void
}

/** 同じフォルダの中の地物（自分を含む）。レイヤー全体なら空 */
function siblingsOf(entry: KmlEntry, path: FeaturePath): Feature[] {
  const parent = path.length && entry.doc ? featureAtPath(entry.doc, path.slice(0, -1)) : undefined
  return parent && (parent.kind === 'Folder' || parent.kind === 'Document') ? parent.children : []
}

const itemSelection = (entryId: string, path: FeaturePath): PlaceSelection | null => {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const feature = entry?.doc && featureAtPath(entry.doc, path)
  return entry && feature ? { kind: 'item', entryId, lineage: entry.lineage ?? entry.id, path, feature, siblings: siblingsOf(entry, path) } : null
}

export const usePlaceSelection = create<State>((set) => ({
  selected: null,
  closed: {},
  selectFolder: (id) => {
    useKmlStore.getState().select(null) // 地図とツリーの、地物の強調を外す
    set({ selected: { kind: 'folder', id } })
  },
  selectItem: (entryId, path) => {
    if (path.length === 0) useKmlStore.getState().select(null)
    set({ selected: itemSelection(entryId, path) })
  },
  clear: () => set({ selected: null }),
  setFolderOpen: (id, open) => set((s) => ({ closed: { ...s.closed, [id]: !open } })),
}))

// 地図やツリーで地物を選んだら、それを選択にする
useKmlStore.subscribe((s, prev) => {
  if (s.selection && s.selection !== prev.selection) usePlaceSelection.setState({ selected: itemSelection(s.selection.id, s.selection.path) })
})

/** 選択の、いまの対象（編集のあとも追う）。無くなっていれば null */
export function resolveItem(sel: PlaceSelection, entries: KmlEntry[]): { entry: KmlEntry; path: FeaturePath; feature: Feature } | null {
  if (sel.kind !== 'item') return null
  const entry = entries.find((e) => e.id === sel.entryId) ?? entries.find((e) => !e.parent && (e.lineage ?? e.id) === sel.lineage)
  if (!entry?.doc) return null
  if (sel.path.length === 0) return { entry, path: [], feature: entry.doc.root }
  const moved = pathOf(entry.doc.root, sel.feature)
  if (moved) return { entry, path: moved, feature: sel.feature }
  // 地物が作り直された（名前の変更など）ときは、同じ位置の同じ種類。
  // 削除されて隣が詰まった場合（数が変わる、または元からあった地物が来る）は、選択を無効にする
  const feature = featureAtPath(entry.doc, sel.path)
  const replaced = feature && feature.kind === sel.feature.kind && siblingsOf(entry, sel.path).length === sel.siblings.length && !sel.siblings.includes(feature)
  return replaced ? { entry, path: sel.path, feature } : null
}
