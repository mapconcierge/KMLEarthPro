import type { KmlEntry } from '../store/kmlStore'
import { referencedFiles } from './doc-edit'
import { writeKmz } from './kmz'
import { serializeKml } from './serialize'
import type { KmlDocument } from './types'
import { t } from '../i18n'

export type SaveFormat = 'kml' | 'kmz'

const MIME: Record<SaveFormat, string> = {
  kml: 'application/vnd.google-earth.kml+xml',
  kmz: 'application/vnd.google-earth.kmz',
}

/** 保存するときの、拡張子を除いたファイル名（レイヤー名から。ファイル名に使えない文字は _ にする） */
export function saveBaseName(entry: Pick<KmlEntry, 'name'>): string {
  return (entry.name || 'kml').replace(/\.(kml|kmz)$/i, '').replace(/[\\/:*?"<>|]/g, '_')
}

/**
 * 文書モデルを .kml / .kmz の Blob にする。KMZ では同梱ファイル（アイコン画像など）も書き戻す。KML 単体では同梱できない。
 * onlyReferenced を立てると、KMZ には、その KML が参照している同梱ファイルだけを入れる（一部の場所だけを保存するとき）
 */
export function buildDocBlob(doc: KmlDocument, files: Record<string, Uint8Array> | undefined, format: SaveFormat, onlyReferenced = false): Blob {
  const kml = serializeKml(doc)
  return format === 'kml'
    ? new Blob([kml], { type: MIME.kml })
    : new Blob([writeKmz(kml, onlyReferenced && files ? referencedFiles(kml, files) : files) as BlobPart], { type: MIME.kmz })
}

export function buildKmlBlob(entry: KmlEntry, format: SaveFormat): Blob | null {
  // ツアーの AnimatedUpdate を表示している間も、保存するのは元の内容
  const { doc, files } = entry.original ?? entry
  return doc ? buildDocBlob(doc, files, format) : null
}

function download(blob: Blob, fileName: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** 文書モデルを .kml / .kmz としてダウンロードする（保存先はブラウザの既定） */
export function saveKml(entry: KmlEntry, format: SaveFormat): void {
  // .kml はファイルを同梱できないので、3D モデルの参照先が失われる
  const bundled = Object.keys(entry.files ?? {}).some((p) => /\.(glb|gltf|dae)$/i.test(p))
  if (format === 'kml' && bundled && !window.confirm(t('この文書には 3D モデルのファイルがあります。KML（.kml）には同梱できず、別の環境ではモデルが表示されません。\nモデルも保存するには「KMZ保存」を使ってください。このまま .kml で保存しますか？'))) return
  const blob = buildKmlBlob(entry, format)
  if (blob) download(blob, `${saveBaseName(entry)}.${format}`)
}

/** 文書の一部（フォルダ・Placemark など。extractFeature で取り出したもの）を保存する。KMZ は参照する同梱ファイルだけ */
export function saveFeature(entry: KmlEntry, doc: KmlDocument, format: SaveFormat): void {
  download(buildDocBlob(doc, entry.files, format, true), `${saveBaseName({ name: doc.root.name ?? entry.name })}.${format}`)
}

/** フォルダ以下をまとめた文書（mergeLayers の結果）を保存する。KMZ は参照する同梱ファイルだけ。ファイル名はフォルダ名 */
export function saveMerged(name: string, merged: { doc: KmlDocument; files: Record<string, Uint8Array> }, format: SaveFormat): void {
  download(buildDocBlob(merged.doc, merged.files, format, true), `${saveBaseName({ name })}.${format}`)
}

/** 保存時の年月日時分秒（ローカル時刻）を、ファイル名の接尾語にする形（YYYYMMDDTHHMMSS）。例: 20261206T173045 */
export function fileStamp(d: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getFullYear(), 4)}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
