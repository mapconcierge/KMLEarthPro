// 「場所」の項目に対する操作。右クリックメニューと上部メニューが、同じ関数を使う

import type { MenuItem } from '../components/KmlContextMenu'
import { copyToClipboard, useClipboard } from '../store/clipboardStore'
import { folderOf, PENDING_ID, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { resolveItem, usePlaceSelection, type PlaceSelection } from '../store/placeSelectionStore'
import { useKmlTourStore } from '../store/kmlTourStore'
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
import { childrenOf, type Feature } from './types'
import { t } from '../i18n'

export type PlaceTarget =
  | { kind: 'folder'; id: string }
  /** path が [] ならレイヤー全体 */
  | { kind: 'item'; entry: KmlEntry; path: FeaturePath; feature: Feature }

export function itemTarget(entry: KmlEntry, path: FeaturePath): PlaceTarget | null {
  const feature = entry.doc && featureAtPath(entry.doc, path)
  return feature ? { kind: 'item', entry, path, feature } : null
}

/**
 * ツアーの AnimatedUpdate を適用して表示している文書は、ツアーを止めて元の内容に戻してから操作する（変化は保存・編集に含めない）。
 * 元の内容に、対象の地物が無ければ null
 */
export function restored(target: PlaceTarget): PlaceTarget | null {
  if (target.kind !== 'item' || !target.entry.original) return target
  const { id } = target.entry.original
  useKmlTourStore.getState().stop()
  const entry = useKmlStore.getState().entries.find((e) => e.id === id)
  if (!entry?.doc) return null
  if (!target.path.length) return itemTarget(entry, [])
  // 一時的な位置は、元の文書では別の地物のことがある。id があれば id で、無ければ同じ内容の地物だけを対象にする
  if (target.feature.id) {
    const path = pathById(entry.doc.root, target.feature.id)
    return path && itemTarget(entry, path)
  }
  const same = featureAtPath(entry.doc, target.path)
  return same && JSON.stringify(same) === JSON.stringify(target.feature) ? itemTarget(entry, target.path) : null
}

/** id の地物の位置 */
function pathById(f: Feature, id: string): FeaturePath | null {
  if (f.id === id) return []
  const children = childrenOf(f)
  for (let i = 0; i < children.length; i++) {
    const rest = pathById(children[i], id)
    if (rest) return [i, ...rest]
  }
  return null
}

/** 選択を、操作の対象にする */
export function selectedTarget(sel: PlaceSelection | null = usePlaceSelection.getState().selected): PlaceTarget | null {
  if (!sel) return null
  const { entries, folders } = useKmlStore.getState()
  if (sel.kind === 'folder') return sel.id === PENDING_ID || folders.some((f) => f.id === sel.id) ? { kind: 'folder', id: sel.id } : null
  const item = resolveItem(sel, entries)
  return item && { kind: 'item', ...item }
}

export const folderName = (id: string) => (id === PENDING_ID ? t(PENDING_NAME) : useKmlStore.getState().folders.find((f) => f.id === id)?.name ?? '')
const labelOf = (f: Feature) => f.name?.trim() || t('(名称なし)')
const isContainer = (f: Feature) => f.kind === 'Folder' || f.kind === 'Document'
const layerCount = (id: string) => countLayers(id, useKmlStore.getState().entries, useKmlStore.getState().folders)
/** NetworkLink の先（派生エントリ）は、取得し直すと元に戻るので編集できない */
export const isReadOnly = (target: PlaceTarget) => target.kind === 'item' && !!target.entry.parent

/** KML の中の入れ先のフォルダ。地物を選んでいれば、その親 */
const containerPath = (target: Extract<PlaceTarget, { kind: 'item' }>): FeaturePath => (isContainer(target.feature) ? target.path : target.path.slice(0, -1))

export type AddKind = 'folder' | 'placemark' | 'path' | 'polygon' | 'model' | 'photo' | 'overlay' | 'tour'

/** 追加する先。何も選んでいなければ「保留」。編集できない先は null */
function draftTarget(target: PlaceTarget | null) {
  if (!target) return { kind: 'panel' as const, folderId: PENDING_ID }
  if (target.kind === 'folder') return { kind: 'panel' as const, folderId: target.id }
  return target.entry.parent ? null : { kind: 'doc' as const, entryId: target.entry.id, folderPath: containerPath(target) }
}

export const canAdd = (target: PlaceTarget | null) => !!draftTarget(target)

export function add(kind: AddKind, chosen: PlaceTarget | null): void {
  const target = chosen && restored(chosen)
  if (chosen && !target) return
  const to = draftTarget(target)
  if (!to) return
  if (kind === 'folder') {
    const name = window.prompt(t('フォルダ名'), t('新しいフォルダ'))
    if (name === null) return
    if (to.kind === 'panel') {
      useKmlStore.getState().addFolder(to.folderId, name.trim() || t('新しいフォルダ'))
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
export function addSubmenu(target: PlaceTarget): MenuItem[] {
  const item = (kind: AddKind, label: string) => ({ label, onSelect: () => add(kind, target) })
  return [
    item('folder', t('フォルダを作成')),
    item('placemark', t('目印')),
    item('path', t('パス')),
    item('polygon', t('ポリゴン')),
    item('overlay', t('イメージ オーバーレイ')),
    item('photo', t('フォト オーバーレイ')),
    item('model', t('3Dモデル')),
    item('tour', t('ツアー')),
  ]
}

export function canCopy(target: PlaceTarget | null): boolean {
  return !!target && (target.kind === 'item' || layerCount(target.id) > 0)
}

export function copy(chosen: PlaceTarget): void {
  const target = restored(chosen)
  if (!target) return
  const { entries, folders } = useKmlStore.getState()
  if (target.kind === 'folder') copyToClipboard(clipFromPanelFolder(target.id, folderName(target.id), entries, folders))
  else copyToClipboard(target.path.length ? clipFromFeature(target.entry, target.path) : clipFromLayer(target.entry))
}

export function canPaste(target: PlaceTarget | null): boolean {
  return !!useClipboard.getState().clip && (!target || !isReadOnly(target))
}

export function paste(chosen: PlaceTarget | null): void {
  const target = chosen && restored(chosen)
  if (chosen && !target) return
  if (!target || target.kind === 'folder') {
    const id = target?.id ?? PENDING_ID
    if (pasteIntoPanelFolder(id)) usePlaceSelection.getState().setFolderOpen(id, true)
  } else if (target.path.length) pasteAtFeature(target.entry.id, target.path)
  else pasteIntoDoc(target.entry.id, [], null)
}

export function canRemove(target: PlaceTarget | null): boolean {
  if (!target) return false
  if (target.kind === 'folder') return target.id !== PENDING_ID
  return !target.entry.parent
}

const NOTE = '（読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）'

export function remove(chosen: PlaceTarget): void {
  const target = restored(chosen)
  if (!target || !canRemove(target)) return
  if (target.kind === 'folder') {
    const n = layerCount(target.id)
    const msg = n > 0 ? t('「{0}」と、中の {1} 件のレイヤーを削除しますか？', folderName(target.id), n) : t('「{0}」を削除しますか？', folderName(target.id))
    if (window.confirm(`${msg}\n${t(NOTE)}`)) deleteFolder(target.id)
  } else if (!target.path.length) {
    if (window.confirm(t('「{0}」を削除しますか？\n{1}', target.entry.name, t(NOTE)))) deleteEntry(target.entry.id)
  } else {
    const n = descendantCount(target.feature)
    const msg = n > 0 ? t('「{0}」と、中の {1} 件を削除しますか？', labelOf(target.feature), n) : t('「{0}」を削除しますか？', labelOf(target.feature))
    if (!window.confirm(t('{0}\n（読み込んだ内容から外れます。元のファイルは変わりません）', msg))) return
    const next = removeFeatureAt(target.entry.doc!, target.path)
    if (next) editEntryDoc(target.entry, next)
  }
}

/** 「コンテンツを削除」: フォルダの中身だけを消す */
export function canClearContents(target: PlaceTarget | null): boolean {
  if (!target) return false
  if (target.kind === 'folder') return layerCount(target.id) > 0
  return !target.entry.parent && (target.feature.kind === 'Folder' || target.feature.kind === 'Document') && target.feature.children.length > 0
}

export function clearContents(chosen: PlaceTarget): void {
  const target = restored(chosen)
  if (!target || !canClearContents(target)) return
  if (target.kind === 'folder') {
    const n = layerCount(target.id)
    if (window.confirm(t('{0}フォルダ内の {1} 件のレイヤー（作ったフォルダの中も含む）をすべて削除しますか？\n（フォルダは残ります。読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）', folderName(target.id), n))) clearFolderLayers(target.id)
    return
  }
  const folder = target.feature as Extract<Feature, { kind: 'Folder' | 'Document' }>
  const name = target.path.length ? labelOf(folder) : target.entry.name
  if (!window.confirm(t('「{0}」の中の {1} 件をすべて削除しますか？\n（フォルダは残ります。元のファイルは変わりません）', name, descendantCount(folder)))) return
  let doc = target.entry.doc!
  for (let i = folder.children.length - 1; i >= 0; i--) doc = removeFeatureAt(doc, [...target.path, i]) ?? doc
  editEntryDoc(target.entry, doc)
}

export const canClearAll = () => layerCount(PENDING_ID) > 0

/** 「場所全体のクリア」: 読み込んだ KML レイヤーをすべて削除する（整理用フォルダと観光ツアーは残る） */
export function clearAll(): void {
  const n = layerCount(PENDING_ID)
  if (n > 0 && window.confirm(t('読み込んだ {0} 件のレイヤーをすべて削除しますか？\n（フォルダと観光ツアーは残ります。元のファイルは変わりません）', n))) clearFolderLayers(PENDING_ID)
}

export const canSave = (target: PlaceTarget | null) => !!target && (target.kind === 'folder' || !!target.entry.doc)

export function save(chosen: PlaceTarget, format: SaveFormat): void {
  const target = restored(chosen)
  if (!target) return
  if (target.kind === 'folder') {
    const { entries, folders } = useKmlStore.getState()
    const name = folderName(target.id)
    const tree = buildMergeTree(target.id, name, entries, folders)
    if (layerCount(target.id) === 0) return window.alert(t('このフォルダには、保存できるレイヤーがありません'))
    // 「保留」は、保存のたびに別のファイルになるよう、保存時の年月日時分秒を接尾語にする（保留_20261206T173045.kml）
    saveMerged(target.id === PENDING_ID ? `${name}_${fileStamp()}` : name, mergeLayers(tree), format)
  } else if (!target.path.length) saveKml(target.entry, format)
  else {
    const part = extractFeature(target.entry.doc!, target.path)
    if (part) saveFeature(target.entry, part, format)
  }
}

export function openProperties(chosen: PlaceTarget): void {
  const target = restored(chosen)
  if (!target) return
  const props = useProperties.getState()
  if (target.kind === 'folder') return props.open({ kind: 'folder', id: target.id })
  if (!target.path.length) return props.open({ kind: 'layer', entryId: target.entry.id })
  const { id } = target.entry
  const path = target.path
  const fallback = () => useProperties.getState().open({ kind: 'feature', entryId: id, path })
  if (target.entry.parent) return fallback()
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
export async function openFiles(files: File[], target: PlaceTarget | null): Promise<void> {
  const kml = files.filter((f) => KML_PATTERN.test(f.name))
  if (!kml.length) return window.alert(t('KML か KMZ のファイルを選んでください'))
  const into = target?.kind === 'item' && !target.entry.parent ? { lineage: target.entry.lineage ?? target.entry.id, path: containerPath(target) } : null
  const folderId = target?.kind === 'folder' ? target.id : target?.kind === 'item' ? folderOf(target.entry) : PENDING_ID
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
      if (!entry || !pasteIntoDoc(entry.id, into.path, null, clip)) window.alert(t('「{0}」を取り込めませんでした', file.name))
    } catch (err: unknown) {
      window.alert(t('「{0}」を読み込めませんでした: {1}', file.name, err instanceof Error ? err.message : String(err)))
    }
  }
}
