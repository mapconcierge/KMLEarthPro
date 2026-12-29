import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { t } from '../i18n'

const ICON_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
}

/** ツアーの音声（SoundCue）で使う形式 */
const AUDIO_MIME: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' }

/**
 * 先頭のバイト列（マジックナンバー）から画像の MIME を判定する。拡張子の無い画像（MapTiler の SuperOverlay は
 * `0/0/0` のような拡張子なしのファイルで、PNG と JPEG が混在する）を、同梱リソースとして扱うため。画像でなければ undefined
 */
export function sniffImageMime(b: Uint8Array): string | undefined {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return undefined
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
  /** KMZ のメイン文書の、アーカイブ内の名前 */
  main?: string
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

/** 同梱ファイルの MIME（画像のみ。拡張子で分かればそれ、無い・未知なら中身で判定。.kml や画像でないものは undefined） */
export function mimeForResource(name: string, bytes: Uint8Array): string | undefined {
  const ext = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return ICON_MIME[ext] ?? AUDIO_MIME[ext] ?? (ext === 'kml' ? undefined : sniffImageMime(bytes))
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
  if (!main) throw new Error(t('KMZ に .kml が含まれていません'))

  const resources: Record<string, string> = {}
  const files: Record<string, Uint8Array> = {}
  for (const n of names) {
    if (n === main || n.endsWith('/')) continue
    files[n] = entries[n]
    // 拡張子で分かるものは拡張子で。無い・未知のもの（.kml 以外）は、中身で画像か判定する
    const mime = mimeForResource(n, entries[n])
    if (mime) resources[n] = URL.createObjectURL(new Blob([entries[n] as BlobPart], { type: mime }))
  }
  return { kml: strFromU8(entries[main]), resources, files, main }
}

/** 圧縮済み形式は再圧縮しても縮まないので、無圧縮で格納する */
const STORED = /\.(png|jpe?g|gif|webp|zip|kmz|mp3|m4a|aac|ogg|opus|flac)$/i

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
