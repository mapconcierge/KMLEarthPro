import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const ICON_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
}

export interface KmlSource {
  kml: string
  /** KMZ 内の相対パス → Blob URL（アイコン等）。KML 単体では空 */
  resources: Record<string, string>
  /**
   * KMZ 内のメイン文書以外のファイルの中身（相対パス → バイト列）。画像以外（モデル・別の .kml など）も含む。
   * KMZ として保存し直すときにそのまま書き戻す（Blob URL からは元のバイト列を復元できないため保持する）
   */
  files: Record<string, Uint8Array>
}

/**
 * ZIP のファイル名の符号化を直すための、「fflate が返す名前 → 正しい名前」の対応表。
 * ZIP のファイル名は、一般目的フラグの bit 11 が立っていれば UTF-8、無ければ「環境の文字コード」と定められているが、
 * fflate は無ければ Latin-1 として読む。Google Earth Pro などが作る KMZ は、日本語の名前を UTF-8 のバイト列で
 * 書きながら bit 11 を立てないことがあり（OSM_GroundImageOverlay.kmz の `files/地図.png` で確認）、そのままだと
 * `files/å°å³.png` のように化けて、KML の href と一致せず画像を引けない（保存し直すと名前も化けたまま書き戻される）。
 * 中央ディレクトリを読み、bit 11 が無い名前は、UTF-8 として妥当ならそれ、そうでなければ Shift_JIS として妥当ならそれ
 * （日本語 Windows の標準）、どちらでもなければ fflate の読みのままにする。Zip64 や壊れた構造のときは空の対応表
 */
export function zipNameFixes(buf: Uint8Array): Map<string, string> {
  const fixes = new Map<string, string>()
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  // 末尾から End of Central Directory（PK\x05\x06）を探す（コメントは最大 65535 バイト）
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return fixes
  const count = v.getUint16(eocd + 10, true)
  let off = v.getUint32(eocd + 16, true)
  if (count === 0xffff || off === 0xffffffff) return fixes
  const decode = (label: string, bytes: Uint8Array): string | undefined => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes)
    } catch {
      return undefined
    }
  }
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || v.getUint32(off, true) !== 0x02014b50) return fixes
    const flags = v.getUint16(off + 8, true)
    const nameLen = v.getUint16(off + 28, true)
    const extraLen = v.getUint16(off + 30, true)
    const commentLen = v.getUint16(off + 32, true)
    const raw = buf.subarray(off + 46, off + 46 + nameLen)
    off += 46 + nameLen + extraLen + commentLen
    if (flags & 0x800 || raw.every((b) => b < 0x80)) continue // fflate が正しく読む
    const latin1 = String.fromCharCode(...raw)
    const fixed = decode('utf-8', raw) ?? decode('shift_jis', raw)
    if (fixed && fixed !== latin1) fixes.set(latin1, fixed)
  }
  return fixes
}

/** .kml / .kmz を読み、KML 文字列と同梱リソースを返す */
export async function readKmlFile(file: File): Promise<KmlSource> {
  const buf = new Uint8Array(await file.arrayBuffer())
  // ZIP のシグネチャ "PK" で判定（拡張子偽装に強い）
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return { kml: strFromU8(buf), resources: {}, files: {} }

  const decoded = unzipSync(buf)
  // 名前の符号化を直す（zipNameFixes 参照）。以降は、直した名前で扱う
  const fixes = zipNameFixes(buf)
  const entries: Record<string, Uint8Array> = {}
  for (const [name, data] of Object.entries(decoded)) entries[fixes.get(name) ?? name] = data
  const names = Object.keys(entries)
  // メイン文書はアーカイブのルート直下の .kml（通常は doc.kml）。複数あれば最初のエントリ（OGC 12-007r2 付録 C.1）。
  // サブフォルダ内の .kml（NetworkLink 先など）はメインにしない
  const rootKml = names.filter((n) => !n.includes('/') && /\.kml$/i.test(n))
  const main = rootKml.find((n) => n.toLowerCase() === 'doc.kml') ?? rootKml[0]
  if (!main) throw new Error('KMZ に .kml が含まれていません')

  const resources: Record<string, string> = {}
  const files: Record<string, Uint8Array> = {}
  for (const n of names) {
    if (n === main || n.endsWith('/')) continue
    files[n] = entries[n]
    const mime = ICON_MIME[n.split('.').pop()?.toLowerCase() ?? '']
    if (mime) resources[n] = URL.createObjectURL(new Blob([entries[n] as BlobPart], { type: mime }))
  }
  return { kml: strFromU8(entries[main]), resources, files }
}

/** 圧縮済み形式は再圧縮しても縮まないので、無圧縮で格納する */
const STORED = /\.(png|jpe?g|gif|webp|zip|kmz)$/i

/**
 * KML 文字列を doc.kml として KMZ 化する。files（読み込んだ KMZ の同梱ファイル）はそのまま書き戻す。
 * doc.kml を先頭に置く（KMZ の仕様: 最初の .kml がメイン文書）。files に doc.kml があっても KML 文字列を優先する
 */
export function writeKmz(kml: string, files: Record<string, Uint8Array> = {}): Uint8Array {
  const zip: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { 'doc.kml': strToU8(kml) }
  for (const [name, data] of Object.entries(files)) {
    if (name === 'doc.kml') continue
    zip[name] = STORED.test(name) ? [data, { level: 0 }] : data
  }
  return zipSync(zip as never)
}
