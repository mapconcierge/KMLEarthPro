import { folderOf, folderSubtreeIds, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { removeEntryTree } from './linkManager'
import { writeKmz } from './kmz'
import { serializeKml } from './serialize'
import { addFolderAt } from './doc-edit'
import type { FeaturePath } from './target'
import type { KmlDocument } from './types'

/**
 * レイヤー（読み込んだ KML）を削除する。NetworkLink から取得した派生エントリも一緒に消す（各エンジンの描画は、
 * エントリの消えたことを検知して片付ける）。KMZ の同梱画像の Blob URL は、描画の後始末のあとで解放する
 * （派生エントリは親の Blob URL を共有するので、ルートのときだけ）
 */
export function deleteEntry(id: string): void {
  const entry = useKmlStore.getState().entries.find((e) => e.id === id)
  if (!entry) return
  const urls = entry.parent ? [] : Object.values(entry.resources ?? {})
  removeEntryTree(id)
  if (urls.length > 0) setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 3000)
}

/** 名前と説明を変える（文書のルートにも反映する。描画には影響しないので、エンジンは再描画しない） */
export function updateEntryProperties(entry: KmlEntry, props: { name: string; description: string }): void {
  if (!entry.doc) return
  const name = props.name.trim() || entry.name
  const description = props.description.trim() ? props.description : undefined
  useKmlStore.getState().update(entry.id, { name, doc: { ...entry.doc, root: { ...entry.doc.root, name, description } } })
}

/**
 * 文書の構造・名前を変えた編集（doc-edit の結果）を、エントリに反映する。位置（FeaturePath）で参照している各エンジンの描画・
 * NetworkLink の管理を作り直すため、新しい ID のエントリに置き換える（一覧の同じ位置。NetworkLink の先は取り直す）。
 * Cesium は元のファイルから描くので、編集後の文書から KML（同梱ファイルがあれば KMZ）を作り直して渡す。視点は飛ばさない。
 * NetworkLink の先（派生エントリ）は、取得し直すと元に戻るので編集できない（null を返す）
 */
export function editEntryDoc(entry: KmlEntry, doc: KmlDocument): string | null {
  if (entry.parent || !entry.doc) return null
  const kml = serializeKml(doc)
  const archive = !!entry.files && Object.keys(entry.files).length > 0
  const base = entry.name.replace(/\.(kml|kmz)$/i, '') || 'kml'
  const file = archive ? new File([writeKmz(kml, entry.files) as BlobPart], `${base}.kmz`) : new File([kml], `${base}.kml`)
  const id = crypto.randomUUID()
  useKmlStore.getState().replace(entry.id, { ...entry, id, doc, file, autoFly: false, lineage: entry.lineage ?? entry.id })
  return id
}

/** パネルのフォルダを、中のレイヤー（と NetworkLink の派生）ごと削除する。KMZ の同梱画像の Blob URL は、描画の後始末のあとで解放する */
export function deleteFolder(id: string): void {
  const { entries, folders, removeFolder } = useKmlStore.getState()
  const ids = folderSubtreeIds(folders, id)
  const urls = entries.filter((e) => !e.parent && ids.has(folderOf(e))).flatMap((e) => Object.values(e.resources ?? {}))
  removeFolder(id)
  if (urls.length > 0) setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 3000)
}

/** KML の中に、新しい空のフォルダ（Folder 要素）を作る。path はそのフォルダを入れる場所（ルートは []）。作れたら新しいエントリの ID */
export function addKmlFolder(entry: KmlEntry, path: FeaturePath, name: string): string | null {
  if (!entry.doc) return null
  const next = addFolderAt(entry.doc, path, name)
  return next ? editEntryDoc(entry, next) : null
}
