// 「場所」の項目に対する操作。右クリックメニューと上部メニューが、同じ関数を使う

import type { MenuItem } from '../components/KmlContextMenu'
import { copyToClipboard, useClipboard } from '../store/clipboardStore'
import { folderOf, PENDING_ID, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { resolveItem, usePlaceSelection, type PlaceSelection } from '../store/placeSelectionStore'
import { useProperties } from '../store/propertiesStore'
import { clipFromFeature, clipFromLayer, clipFromPanelFolder } from './clipboard'
import { descendantCount, extractFeature, removeFeatureAt } from './doc-edit'
import {
  addKmlFolder, clearFolderLayers, deleteEntry, deleteFolder, editEntryDoc, pasteAtFeature, pasteIntoDoc, pasteIntoPanelFolder,
  startModelDraft, startModelEdit, startOverlayDraft, startOverlayEdit, startPathDraft, startPathEdit, startPhotoDraft, startPhotoEdit,
  startPlacemarkDraft, startPlacemarkEdit, startTourDraft, startTourEdit,
} from './entry-actions'
import { ingestKmlFile, KML_PATTERN, readKmlEntry } from './ingest'
import { buildMergeTree, countLayers, mergeLayers, PENDING_NAME } from './merge'
import { fileStamp, saveFeature, saveKml, saveMerged, type SaveFormat } from './save'
import { featureAtPath, type FeaturePath } from './target'
import type { Feature } from './types'

export type PlaceTarget =
  | { kind: 'folder'; id: string }
  /** path が [] ならレイヤー全体 */
  | { kind: 'item'; entry: KmlEntry; path: FeaturePath; feature: Feature }

export function itemTarget(entry: KmlEntry, path: FeaturePath): PlaceTarget | null {
  const feature = entry.doc && featureAtPath(entry.doc, path)
  return feature ? { kind: 'item', entry, path, feature } : null
}

/** 選択を、操作の対象にする */
export function selectedTarget(sel: PlaceSelection | null = usePlaceSelection.getState().selected): PlaceTarget | null {
  if (!sel) return null
  const { entries, folders } = useKmlStore.getState()
  if (sel.kind === 'folder') return sel.id === PENDING_ID || folders.some((f) => f.id === sel.id) ? { kind: 'folder', id: sel.id } : null
  const item = resolveItem(sel, entries)
  return item && { kind: 'item', ...item }
}

export const folderName = (id: string) => (id === PENDING_ID ? PENDING_NAME : useKmlStore.getState().folders.find((f) => f.id === id)?.name ?? '')
const labelOf = (f: Feature) => f.name?.trim() || '(名称なし)'
const isContainer = (f: Feature) => f.kind === 'Folder' || f.kind === 'Document'
const layerCount = (id: string) => countLayers(id, useKmlStore.getState().entries, useKmlStore.getState().folders)
/** NetworkLink の先（派生エントリ）は、取得し直すと元に戻るので編集できない */
export const isReadOnly = (t: PlaceTarget) => t.kind === 'item' && !!t.entry.parent

/** KML の中の入れ先のフォルダ。地物を選んでいれば、その親 */
const containerPath = (t: Extract<PlaceTarget, { kind: 'item' }>): FeaturePath => (isContainer(t.feature) ? t.path : t.path.slice(0, -1))

export type AddKind = 'folder' | 'placemark' | 'path' | 'polygon' | 'model' | 'photo' | 'overlay' | 'tour'

/** 追加する先。何も選んでいなければ「保留」。編集できない先は null */
function draftTarget(t: PlaceTarget | null) {
  if (!t) return { kind: 'panel' as const, folderId: PENDING_ID }
  if (t.kind === 'folder') return { kind: 'panel' as const, folderId: t.id }
  return t.entry.parent ? null : { kind: 'doc' as const, entryId: t.entry.id, folderPath: containerPath(t) }
}

export const canAdd = (t: PlaceTarget | null) => !!draftTarget(t)

export function add(kind: AddKind, t: PlaceTarget | null): void {
  const to = draftTarget(t)
  if (!to) return
  if (kind === 'folder') {
    const name = window.prompt('フォルダ名', '新しいフォルダ')
    if (name === null) return
    if (to.kind === 'panel') {
      useKmlStore.getState().addFolder(to.folderId, name.trim() || '新しいフォルダ')
      usePlaceSelection.getState().setFolderOpen(to.folderId, true)
    } else {
      const entry = useKmlStore.getState().entries.find((e) => e.id === to.entryId)
      if (entry) addKmlFolder(entry, to.folderPath, name)
    }
    return
  }
  const start = {
    placemark: () => void startPlacemarkDraft(to),
    path: () => startPathDraft(to),
    polygon: () => startPathDraft(to, 'polygon'),
    model: () => void startModelDraft(to),
    photo: () => void startPhotoDraft(to),
    overlay: () => void startOverlayDraft(to),
    tour: () => startTourDraft(to),
  }
  start[kind]()
}

/** 右クリックメニューの「追加」の中身 */
export function addSubmenu(t: PlaceTarget): MenuItem[] {
  const item = (kind: AddKind, label: string) => ({ label, onSelect: () => add(kind, t) })
  return [
    item('folder', 'フォルダを作成'),
    item('placemark', '目印'),
    item('path', 'パス'),
    item('polygon', 'ポリゴン'),
    item('overlay', 'イメージ オーバーレイ'),
    item('photo', 'フォト オーバーレイ'),
    item('model', '3Dモデル'),
    item('tour', 'ツアー'),
  ]
}

export function canCopy(t: PlaceTarget | null): boolean {
  return !!t && (t.kind === 'item' || layerCount(t.id) > 0)
}

export function copy(t: PlaceTarget): void {
  const { entries, folders } = useKmlStore.getState()
  if (t.kind === 'folder') copyToClipboard(clipFromPanelFolder(t.id, folderName(t.id), entries, folders))
  else copyToClipboard(t.path.length ? clipFromFeature(t.entry, t.path) : clipFromLayer(t.entry))
}

export function canPaste(t: PlaceTarget | null): boolean {
  return !!useClipboard.getState().clip && (!t || !isReadOnly(t))
}

export function paste(t: PlaceTarget | null): void {
  if (!t || t.kind === 'folder') {
    const id = t?.id ?? PENDING_ID
    if (pasteIntoPanelFolder(id)) usePlaceSelection.getState().setFolderOpen(id, true)
  } else if (t.path.length) pasteAtFeature(t.entry.id, t.path)
  else pasteIntoDoc(t.entry.id, [], null)
}

export function canRemove(t: PlaceTarget | null): boolean {
  if (!t) return false
  if (t.kind === 'folder') return t.id !== PENDING_ID
  return !t.entry.parent
}

const NOTE = '（読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）'

export function remove(t: PlaceTarget): void {
  if (!canRemove(t)) return
  if (t.kind === 'folder') {
    const n = layerCount(t.id)
    const msg = n > 0 ? `「${folderName(t.id)}」と、中の ${n} 件のレイヤーを削除しますか？` : `「${folderName(t.id)}」を削除しますか？`
    if (window.confirm(`${msg}\n${NOTE}`)) deleteFolder(t.id)
  } else if (!t.path.length) {
    if (window.confirm(`「${t.entry.name}」を削除しますか？\n${NOTE}`)) deleteEntry(t.entry.id)
  } else {
    const n = descendantCount(t.feature)
    const msg = n > 0 ? `「${labelOf(t.feature)}」と、中の ${n} 件を削除しますか？` : `「${labelOf(t.feature)}」を削除しますか？`
    if (!window.confirm(`${msg}\n（読み込んだ内容から外れます。元のファイルは変わりません）`)) return
    const next = removeFeatureAt(t.entry.doc!, t.path)
    if (next) editEntryDoc(t.entry, next)
  }
}

/** 「コンテンツを削除」: フォルダの中身だけを消す */
export function canClearContents(t: PlaceTarget | null): boolean {
  if (!t) return false
  if (t.kind === 'folder') return layerCount(t.id) > 0
  return !t.entry.parent && (t.feature.kind === 'Folder' || t.feature.kind === 'Document') && t.feature.children.length > 0
}

export function clearContents(t: PlaceTarget): void {
  if (!canClearContents(t)) return
  if (t.kind === 'folder') {
    const n = layerCount(t.id)
    if (window.confirm(`${folderName(t.id)}フォルダ内の ${n} 件のレイヤー（作ったフォルダの中も含む）をすべて削除しますか？\n（フォルダは残ります。読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）`)) clearFolderLayers(t.id)
    return
  }
  const folder = t.feature as Extract<Feature, { kind: 'Folder' | 'Document' }>
  const name = t.path.length ? labelOf(folder) : t.entry.name
  if (!window.confirm(`「${name}」の中の ${descendantCount(folder)} 件をすべて削除しますか？\n（フォルダは残ります。元のファイルは変わりません）`)) return
  let doc = t.entry.doc!
  for (let i = folder.children.length - 1; i >= 0; i--) doc = removeFeatureAt(doc, [...t.path, i]) ?? doc
  editEntryDoc(t.entry, doc)
}

export const canClearAll = () => layerCount(PENDING_ID) > 0

/** 「場所全体のクリア」: 読み込んだ KML レイヤーをすべて削除する（整理用フォルダと観光ツアーは残る） */
export function clearAll(): void {
  const n = layerCount(PENDING_ID)
  if (n > 0 && window.confirm(`読み込んだ ${n} 件のレイヤーをすべて削除しますか？\n（フォルダと観光ツアーは残ります。元のファイルは変わりません）`)) clearFolderLayers(PENDING_ID)
}

export const canSave = (t: PlaceTarget | null) => !!t && (t.kind === 'folder' || !!t.entry.doc)

export function save(t: PlaceTarget, format: SaveFormat): void {
  if (t.kind === 'folder') {
    const { entries, folders } = useKmlStore.getState()
    const name = folderName(t.id)
    const tree = buildMergeTree(t.id, name, entries, folders)
    if (layerCount(t.id) === 0) return window.alert('このフォルダには、保存できるレイヤーがありません')
    // 「保留」は、保存のたびに別のファイルになるよう、保存時の年月日時分秒を接尾語にする（保留_20261206T173045.kml）
    saveMerged(t.id === PENDING_ID ? `${name}_${fileStamp()}` : name, mergeLayers(tree), format)
  } else if (!t.path.length) saveKml(t.entry, format)
  else {
    const part = extractFeature(t.entry.doc!, t.path)
    if (part) saveFeature(t.entry, part, format)
  }
}

export function openProperties(t: PlaceTarget): void {
  const props = useProperties.getState()
  if (t.kind === 'folder') return props.open({ kind: 'folder', id: t.id })
  if (!t.path.length) return props.open({ kind: 'layer', entryId: t.entry.id })
  const { id } = t.entry
  const path = t.path
  const fallback = () => useProperties.getState().open({ kind: 'feature', entryId: id, path })
  if (t.entry.parent) return fallback()
  // ツアーは、ツアーのエディタ
  if (startTourEdit(id, path)) return
  // Point は目印の編集、LineString はパスの編集（どちらも、地図の上で編集できる）。ほかは従来のダイアログ
  // GroundOverlay は、イメージ オーバーレイの編集（位置を、地図の上で直せる）
  void startModelEdit(id, path)
    .then((started) => started || startPlacemarkEdit(id, path))
    .then((started) => started || startPathEdit(id, path))
    .then((started) => started || startOverlayEdit(id, path))
    .then((started) => started || startPhotoEdit(id, path))
    .then((started) => !started && fallback())
}

/**
 * 「ファイル → 開く」。KML レイヤーやその中のフォルダを選んでいれば、読み込んだ内容を Folder として取り込む。
 * 整理用フォルダや未選択なら、そのフォルダ（保留）に、新しいレイヤーとして足す
 */
export async function openFiles(files: File[], t: PlaceTarget | null): Promise<void> {
  const kml = files.filter((f) => KML_PATTERN.test(f.name))
  if (!kml.length) return window.alert('KML か KMZ のファイルを選んでください')
  const into = t?.kind === 'item' && !t.entry.parent ? { lineage: t.entry.lineage ?? t.entry.id, path: containerPath(t) } : null
  const folderId = t?.kind === 'folder' ? t.id : t?.kind === 'item' ? folderOf(t.entry) : PENDING_ID
  usePlaceSelection.getState().setFolderOpen(folderId, true)
  for (const file of kml) {
    if (!into) {
      await ingestKmlFile(file, folderId)
      continue
    }
    try {
      const loaded = await readKmlEntry(file)
      const clip = clipFromLayer({ id: '', status: 'loaded', file, ...loaded })
      // 取り込みで画像の URL を作り直すので、読み込み時のものは放す
      Object.values(loaded.resources ?? {}).forEach((u) => URL.revokeObjectURL(u))
      const entry = useKmlStore.getState().entries.find((e) => (e.lineage ?? e.id) === into.lineage && !e.parent)
      if (!entry || !pasteIntoDoc(entry.id, into.path, null, clip)) window.alert(`「${file.name}」を取り込めませんでした`)
    } catch (err: unknown) {
      window.alert(`「${file.name}」を読み込めませんでした: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
