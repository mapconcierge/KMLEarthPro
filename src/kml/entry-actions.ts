import { useKmlStore, type KmlEntry } from '../store/kmlStore'
import { removeEntryTree } from './linkManager'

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
