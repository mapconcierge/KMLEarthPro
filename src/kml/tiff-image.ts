import { zlib } from 'fflate'
import { crsInfo } from './crs'
import type { WorldParams } from './worldfile'
import { t } from '../i18n'

/**
 * TIFF / GeoTIFF の読み込み。ブラウザは TIFF を表示できないので、デコードして PNG にして貼る（KMZ に同梱）。
 * 色の画像（RGB・グレースケール・パレット・YCbCr・CMYK。8 / 16 ビット）だけが対象。標高などの数値（浮動小数・符号つき・多バンド）は拒否する。
 * GeoTIFF の座標情報（ModelTiepoint + ModelPixelScale か ModelTransformation、座標系は GeoKeys）は、ワールドファイルと同じ形にそろえて返す。
 * `geotiff` は、使うときだけ動的に読み込む。
 */

/** 上限。デコードの負荷・メモリのため */
export const MAX_TIFF_BYTES = 30 * 1024 * 1024
export const MAX_TIFF_PIXELS = 100_000_000

/** 利用者に見せる理由つきの拒否 */
export class TiffError extends Error {}

export interface TiffGeo {
  /** ワールドファイルと同じ形（(c, f) は左上の画素の中心） */
  params: WorldParams
  /** 内蔵の座標系の EPSG。GeoKeys に無い・内蔵に無いときは null（利用者が選ぶ） */
  epsg: number | null
  /** 内蔵に無い EPSG など、利用者に伝えたいこと */
  note?: string
}

export interface DecodedTiff {
  width: number
  height: number
  /** RGB（3）か RGBA（4）。画素ごとに並べた 8 ビット */
  channels: 3 | 4
  pixels: Uint8Array
  geo: TiffGeo | null
  /** 座標情報が読めなかった理由（座標情報が無いだけなら無し） */
  geoNote?: string
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`

/** TIFF（GeoTIFF）のバイト列を、8 ビットの RGB(A) と座標情報に */
export async function decodeTiff(buf: ArrayBuffer): Promise<DecodedTiff> {
  if (buf.byteLength > MAX_TIFF_BYTES) throw new TiffError(t('ファイルが大きすぎます（{0}。上限は {1}）', mb(buf.byteLength), mb(MAX_TIFF_BYTES)))
  const { fromArrayBuffer } = await import('geotiff')
  let image
  try {
    image = await (await fromArrayBuffer(buf)).getImage()
  } catch (e) {
    throw new TiffError(t('TIFF を読めません（{0}）', (e as Error).message))
  }
  const width = image.getWidth()
  const height = image.getHeight()
  if (!width || !height) throw new TiffError(t('TIFF の大きさを読めません'))
  if (width * height > MAX_TIFF_PIXELS) throw new TiffError(t('画像が大きすぎます（{0} × {1} px = {2} 百万画素。上限は {3} 百万画素）', width, height, (width * height / 1e6).toFixed(1), MAX_TIFF_PIXELS / 1e6))
  const fd = image.getFileDirectory()
  const samples = image.getSamplesPerPixel()
  const bits = image.getBitsPerSample(0)
  const format = image.getSampleFormat(0)
  const pi = fd.getValue('PhotometricInterpretation')
  const smallOk = (pi === 0 || pi === 1 || pi === 3) && bits < 8 // 1〜4 ビットのグレースケール・パレット
  if (format !== 1 || !(bits === 8 || bits === 16 || smallOk)) {
    throw new TiffError(t('標高・数値の TIFF（浮動小数・符号つき・8 / 16 ビット以外）は、色にできないため読み込めません。色の画像（RGB・グレースケール・パレット）の TIFF を選んでください'))
  }
  const rgbLike = pi === 2
  const maxSamples = rgbLike || pi === 5 ? 4 : pi === 6 ? 3 : 2 // RGB(A)・CMYK・YCbCr・グレースケール / パレット（+ アルファ）
  if (samples > maxSamples) throw new TiffError(t('{0} バンドの TIFF は、読み込めません。色の画像（RGB・グレースケール・パレット）の TIFF を選んでください', samples))
  const alpha = rgbLike && samples === 4
  let raw
  try {
    raw = await image.readRGB({ interleave: true, enableAlpha: alpha })
  } catch (e) {
    throw new TiffError(t('TIFF の画素を読めません（{0}）', (e as Error).message))
  }
  const data = raw as unknown as ArrayLike<number>
  const channels: 3 | 4 = alpha ? 4 : 3
  let pixels: Uint8Array
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) pixels = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length)
  else {
    // 16 ビット → 8 ビット
    pixels = new Uint8Array(data.length)
    const src = data as Uint16Array
    for (let i = 0; i < src.length; i++) pixels[i] = src[i] >> 8
  }
  if (pixels.length < width * height * channels) throw new TiffError(t('TIFF の画素数が合いません'))
  const { geo, geoNote } = await readGeo(image)
  return { width, height, channels, pixels, geo, geoNote }
}

type Image = Awaited<ReturnType<Awaited<ReturnType<typeof import('geotiff').fromArrayBuffer>>['getImage']>>

/** GeoTIFF の座標情報を、ワールドファイルの形に */
async function readGeo(image: Image): Promise<{ geo: TiffGeo | null; geoNote?: string }> {
  const fd = image.getFileDirectory()
  const has = (t: string) => fd.hasTag(t as never)
  if (!has('ModelTiepoint') && !has('ModelTransformation')) return { geo: null }
  try {
    const keys = (await fd.loadValue('GeoKeyDirectory').then(() => image.getGeoKeys())) ?? {}
    const isPoint = keys.GTRasterTypeGeoKey === 2 // PixelIsPoint。既定は PixelIsArea（座標は画素の角）
    const off = isPoint ? 0 : 0.5 // 座標が指す点から、画素の中心までの、画素数
    let params: WorldParams
    if (has('ModelTransformation')) {
      const m = (await fd.loadValue('ModelTransformation')) as ArrayLike<number>
      // x = m0·col + m1·row + m3、y = m4·col + m5·row + m7（col・row は、画素の角が整数）
      params = { a: m[0], b: m[1], c: m[0] * off + m[1] * off + m[3], d: m[4], e: m[5], f: m[4] * off + m[5] * off + m[7] }
    } else {
      const ties = await image.getTiePoints()
      if (ties.length !== 1) return { geo: null, geoNote: t('座標の対応点が {0} 個ある TIFF は、位置を自動では決められません（コントロールポイントで合わせてください）', ties.length) }
      const scale = (await fd.loadValue('ModelPixelScale')) as ArrayLike<number> | undefined
      if (!scale) return { geo: null, geoNote: t('GeoTIFF の画素の大きさ（ModelPixelScale）がありません') }
      const tie = ties[0]
      // x = x0 + (col + off − i)·sx、y = y0 − (row + off − j)·sy
      params = { a: scale[0], b: 0, c: tie.x + (off - tie.i) * scale[0], d: 0, e: -scale[1], f: tie.y - (off - tie.j) * scale[1] }
    }
    // 座標系: 投影座標系 > 地理座標系。32767（ユーザー定義）・0 は、内蔵に無い扱い
    const code = (keys.ProjectedCSTypeGeoKey as number | undefined) ?? (keys.GeographicTypeGeoKey as number | undefined)
    const known = code && code !== 32767 ? crsInfo(code) : null
    const epsg = known ? known.epsg : null
    const note = epsg == null ? (code && code !== 32767 ? t('座標系 EPSG:{0} は、内蔵の一覧にありません。近い座標系を選んでください', code) : t('座標系が指定されていません。座標系を選んでください')) : undefined
    return { geo: { params, epsg, note } }
  } catch (e) {
    return { geo: null, geoNote: t('GeoTIFF の座標情報を読めません（{0}）', (e as Error).message) }
  }
}

// ---- PNG への書き出し ----

let crcTable: Uint32Array | null = null
const crc32 = (bytes: Uint8Array): number => {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type: string, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + body.length)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, body.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(body, 8)
  dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)))
  return out
}

/** 8 ビットの RGB / RGBA を、PNG のバイト列に（fflate の zlib は、別スレッドで圧縮する） */
export async function encodePng(width: number, height: number, channels: 3 | 4, pixels: Uint8Array): Promise<Uint8Array> {
  const stride = width * channels
  const raw = new Uint8Array((stride + 1) * height) // 各行の先頭にフィルター 0（なし）
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  const deflated = await new Promise<Uint8Array>((ok, ng) => zlib(raw, { level: 6 }, (err, out) => (err ? ng(err) : ok(out))))
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, width)
  dv.setUint32(4, height)
  ihdr[8] = 8 // ビット深度
  ihdr[9] = channels === 4 ? 6 : 2 // 色の種類: RGBA / RGB
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflated), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) (out.set(p, o), (o += p.length))
  return out
}

export interface TiffAsPng {
  png: Uint8Array
  width: number
  height: number
  geo: TiffGeo | null
  geoNote?: string
}

/** TIFF（GeoTIFF）を、PNG にして、座標情報とともに返す。寸法は縮小しない（ワールドファイルの画素と合わせるため） */
export async function tiffToPng(buf: ArrayBuffer): Promise<TiffAsPng> {
  const t = await decodeTiff(buf)
  const png = await encodePng(t.width, t.height, t.channels, t.pixels)
  return { png, width: t.width, height: t.height, geo: t.geo, geoNote: t.geoNote }
}
