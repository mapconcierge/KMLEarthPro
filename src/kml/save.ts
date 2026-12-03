import type { KmlEntry } from '../store/kmlStore'
import { writeKmz } from './kmz'
import { serializeKml } from './serialize'

export type SaveFormat = 'kml' | 'kmz'

const MIME: Record<SaveFormat, string> = {
  kml: 'application/vnd.google-earth.kml+xml',
  kmz: 'application/vnd.google-earth.kmz',
}

/** 保存するときの、拡張子を除いたファイル名（レイヤー名から。ファイル名に使えない文字は _ にする） */
export function saveBaseName(entry: Pick<KmlEntry, 'name'>): string {
  return (entry.name || 'kml').replace(/\.(kml|kmz)$/i, '').replace(/[\\/:*?"<>|]/g, '_')
}

/** 文書モデルを .kml / .kmz の Blob にする。KMZ では読み込み時の同梱ファイル（アイコン画像など）も書き戻す。KML 単体では同梱できない */
export function buildKmlBlob(entry: KmlEntry, format: SaveFormat): Blob | null {
  if (!entry.doc) return null
  const kml = serializeKml(entry.doc)
  return format === 'kml'
    ? new Blob([kml], { type: MIME.kml })
    : new Blob([writeKmz(kml, entry.files) as BlobPart], { type: MIME.kmz })
}

/** 文書モデルを .kml / .kmz としてダウンロードする（保存先はブラウザの既定） */
export function saveKml(entry: KmlEntry, format: SaveFormat): void {
  const blob = buildKmlBlob(entry, format)
  if (!blob) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${saveBaseName(entry)}.${format}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

interface FilePickerHandle {
  name: string
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>
}
type SaveFilePicker = (options: {
  suggestedName?: string
  types?: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FilePickerHandle>

/**
 * 「名前をつけて場所を保存」（Google Earth Pro の「場所を別名で保存」）。既定は KMZ。
 * ブラウザが保存ダイアログ（showSaveFilePicker。Chrome 系）に対応していれば、保存先と形式（KMZ / KML）を選ばせる。
 * 対応していなければ、KMZ のダウンロード。ダイアログをキャンセルしたら 'cancelled'
 */
export async function saveKmlAs(entry: KmlEntry, picker: SaveFilePicker | undefined = (globalThis as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker?.bind(globalThis)): Promise<'saved' | 'cancelled' | 'unsupported'> {
  if (!entry.doc) return 'cancelled'
  if (!picker) {
    saveKml(entry, 'kmz')
    return 'unsupported'
  }
  try {
    const handle = await picker({
      suggestedName: `${saveBaseName(entry)}.kmz`,
      types: [
        { description: 'KMZ（Google Earth の圧縮ファイル）', accept: { [MIME.kmz]: ['.kmz'] } },
        { description: 'KML', accept: { [MIME.kml]: ['.kml'] } },
      ],
    })
    const format: SaveFormat = /\.kml$/i.test(handle.name) ? 'kml' : 'kmz'
    const writable = await handle.createWritable()
    await writable.write(buildKmlBlob(entry, format)!)
    await writable.close()
    return 'saved'
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
    throw err
  }
}
