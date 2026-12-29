import { useKmlStore } from '../store/kmlStore'
import { readKmlFile, writeKmz } from './kmz'
import { parseKml } from './parse'
import { validateKmlSemantics } from './validate'
import { t } from '../i18n'

export const KML_PATTERN = /\.(kml|kmz)$/i

/**
 * ファイルを読み込み、共通の文書モデルとして kmlStore へ登録する。
 * 描画は各エンジンのビューが store を購読して行う（エンジンを切り替えても文書は残る）。
 */
export async function ingestKmlFile(file: File, folderId?: string): Promise<void> {
  const { add, update } = useKmlStore.getState()
  const id = crypto.randomUUID()
  add({ id, name: file.name, status: 'loading', file, ...(folderId ? { folderId } : {}) })
  try {
    update(id, { status: 'loaded', ...(await readKmlEntry(file)) })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[KML] load failed:', msg)
    update(id, { status: 'error', message: msg })
  }
}

/** ファイルを読んで、エントリの中身にする（一覧には足さない）。読めなければ例外 */
export async function readKmlEntry(file: File) {
  const { kml, resources, files, main } = await readKmlFile(file)
  const doc = parseKml(kml)
  if (doc.warnings.length) console.warn(`[KML] ${file.name}:`, doc.warnings)
  // 仕様上の制約の検査（描画は止めず、問題をコンソールへ出すだけ）
  const issues = validateKmlSemantics(kml)
  if (issues.length) {
    console.warn(`[KML] ${file.name}: 仕様の検査で ${issues.length} 件`, issues.map((i) => `${i.rule} [${i.severity}] ${i.where}: ${i.message}`))
  }
  // KMZ 内の文書は、NetworkLink の相対 href を同梱ファイルから解決する（dir はアーカイブ内のルート）
  const base = /\.kmz$/i.test(file.name) ? { dir: '' } : {}
  return { name: doc.root.name ?? file.name, doc, resources, files, mainPath: main, base, depth: 0 }
}

/**
 * フォルダの中身（フォルダ直下からの相対パス → バイト列）を、1 つの KMZ の File にする。メイン文書は直下の doc.kml（無ければ直下の最初の .kml）。
 * MapTiler などが書き出す SuperOverlay のフォルダ（doc.kml + z/x/y.kml + 画像）を、KMZ と同じ経路（相対参照を同梱ファイルから解決）で読むため。
 * 直下に .kml が無ければ null
 */
export function folderToKmz(folderName: string, entries: Record<string, Uint8Array>): File | null {
  const names = Object.keys(entries)
  const rootKml = names.filter((n) => !n.includes('/') && /\.kml$/i.test(n))
  const main = rootKml.find((n) => n.toLowerCase() === 'doc.kml') ?? rootKml[0]
  if (!main) return null
  const files: Record<string, Uint8Array> = {}
  for (const n of names) if (n !== main && !/(^|\/)\.DS_Store$/.test(n)) files[n] = entries[n]
  return new File([writeKmz(new TextDecoder().decode(entries[main]), files) as BlobPart], `${folderName}.kmz`)
}

/** フォルダ（FileSystemDirectoryEntry）の全ファイルを、フォルダ直下からの相対パスで読む */
async function readDirectory(dir: FileSystemDirectoryEntry): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {}
  const walk = async (d: FileSystemDirectoryEntry, prefix: string): Promise<void> => {
    const reader = d.createReader()
    const batch = (): Promise<FileSystemEntry[]> => new Promise((ok, ng) => reader.readEntries(ok, ng))
    // readEntries は 1 回に最大 100 件程度しか返さないので、空が返るまで繰り返す
    for (let list = await batch(); list.length > 0; list = await batch()) {
      for (const e of list) {
        if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, `${prefix}${e.name}/`)
        else {
          const f = await new Promise<File>((ok, ng) => (e as FileSystemFileEntry).file(ok, ng))
          out[`${prefix}${e.name}`] = new Uint8Array(await f.arrayBuffer())
        }
      }
    }
  }
  await walk(dir, '')
  return out
}

async function ingestFolder(dir: FileSystemDirectoryEntry): Promise<void> {
  const { add } = useKmlStore.getState()
  try {
    const kmz = folderToKmz(dir.name, await readDirectory(dir))
    if (kmz) await ingestKmlFile(kmz)
    else add({ id: crypto.randomUUID(), name: dir.name, status: 'error', message: t('フォルダの直下に .kml がありません（doc.kml を直下に置いてください）') })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[KML] フォルダの読み込みに失敗:', msg)
    add({ id: crypto.randomUUID(), name: dir.name, status: 'error', message: msg })
  }
}

/**
 * ドロップされたものを読み込む（3 つのエンジンのビューで共通）。.kml / .kmz はそのまま、フォルダは KMZ にまとめて読む。
 * DataTransfer はイベントの間しか中身を取れないので、entry は同期的に先に取り出す
 */
export function ingestDrop(dt: DataTransfer): void {
  const entries = Array.from(dt.items ?? []).map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() ?? null : null))
  const files = Array.from(dt.files)
  if (!entries.some((e) => e?.isDirectory)) {
    for (const f of files) if (KML_PATTERN.test(f.name)) void ingestKmlFile(f)
    return
  }
  for (const e of entries) {
    if (e?.isDirectory) void ingestFolder(e as FileSystemDirectoryEntry)
    else if (e?.isFile && KML_PATTERN.test(e.name)) (e as FileSystemFileEntry).file((f) => void ingestKmlFile(f))
  }
}
