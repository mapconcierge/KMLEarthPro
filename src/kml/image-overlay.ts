import { boxToQuad, quadToBox, type BoxSpec, type Quad } from './georef'
import type { GroundOverlay, KmlColor } from './types'

/**
 * イメージ オーバーレイ（GroundOverlay）の作成・編集の部品。エンジンに依存しない。
 * 範囲は、矩形（LatLonBox + rotation）か、4 隅（gx:LatLonQuad）。矩形に収まる形は box（Google Earth の古い版でも読める）で保存する。
 */
export type OverlayGeom = { kind: 'box'; box: BoxSpec } | { kind: 'quad'; quad: Quad }

/** 4 隅（左下・右下・右上・左上） */
export const geomQuad = (g: OverlayGeom): Quad => (g.kind === 'box' ? boxToQuad(g.box) : g.quad)

/** 4 隅から範囲を作る。長方形（回転つき）に収まれば box、そうでなければ quad */
export function geomFromQuad(q: Quad): OverlayGeom {
  const b = quadToBox(q)
  return b ? { kind: 'box', box: b } : { kind: 'quad', quad: q }
}

/** 既存の GroundOverlay の範囲（無ければ null） */
export function geomFromOverlay(o: GroundOverlay): OverlayGeom | null {
  if (o.quad) return { kind: 'quad', quad: [[o.quad[0][0], o.quad[0][1]], [o.quad[1][0], o.quad[1][1]], [o.quad[2][0], o.quad[2][1]], [o.quad[3][0], o.quad[3][1]]] }
  if (o.box) return { kind: 'box', box: { north: o.box.north, south: o.box.south, east: o.box.east, west: o.box.west, rotation: o.box.rotation ?? 0 } }
  return null
}

/** 範囲を、GroundOverlay の box / quad に（どちらか一方だけ） */
export function geomToOverlayFields(g: OverlayGeom): Pick<GroundOverlay, 'box' | 'quad'> {
  if (g.kind === 'box') {
    const { north, south, east, west, rotation } = g.box
    return { box: { north, south, east, west, ...(rotation ? { rotation } : {}) }, quad: undefined }
  }
  return { quad: g.quad.map((c) => [c[0], c[1], 0]) as GroundOverlay['quad'], box: undefined }
}

/** 不透明度（0..1）を、画像に掛ける色（アルファ）に。不透明（1）なら色を持たない */
export const opacityToColor = (opacity: number, base?: KmlColor): KmlColor | undefined =>
  opacity >= 1 ? undefined : { hex: base?.hex ?? '#ffffff', opacity: Math.max(0, Math.round(opacity * 1000) / 1000) }

/** 画像に掛ける色から、不透明度（既定 1） */
export const colorToOpacity = (c: KmlColor | undefined): number => c?.opacity ?? 1

export interface NewOverlayInput {
  name: string
  description: string
  href: string
  opacity: number
  geom: OverlayGeom
}

/** 新しい GroundOverlay */
export function newGroundOverlay(i: NewOverlayInput): GroundOverlay {
  return {
    kind: 'GroundOverlay',
    name: i.name,
    description: i.description.trim() ? i.description : undefined,
    visibility: true,
    open: false,
    href: i.href,
    color: opacityToColor(i.opacity),
    ...geomToOverlayFields(i.geom),
  }
}

// ---- 画像ファイル ----

/**
 * 選べるファイル: ブラウザが読める画像（png・jpeg・webp・gif）・TIFF / GeoTIFF（PNG にして貼る）、
 * 画像と一緒に選べる、ワールドファイル（.wld・.pgw・.jgw・.tfw・.gfw など）と座標系の .prj
 */
export const IMAGE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.tif,.tiff,.wld,.pgw,.pngw,.jgw,.jpgw,.jpegw,.gfw,.gifw,.tfw,.tifw,.tiffw,.wpw,.webpw,.prj'
const EXT_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

/** ファイル名（と MIME）から、対応する画像の拡張子と MIME。対応しなければ null */
export function imageKind(name: string, mime?: string): { ext: string; mime: string } | null {
  const ext = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase()
  if (ext && EXT_MIME[ext]) return { ext, mime: EXT_MIME[ext] }
  const byMime = Object.entries(EXT_MIME).find(([, m]) => m === mime)
  return byMime ? { ext: byMime[0], mime: byMime[1] } : null
}

/** KMZ の同梱パス `files/名前.拡張子`。パスの区切りなどを除き、既存の同梱ファイルと衝突しない名前にする */
export function uniqueImagePath(fileName: string, existing: Record<string, unknown> | undefined): string {
  const m = /^(.*?)(\.[^./]+)?$/.exec(fileName.replace(/^.*[\\/]/, ''))!
  const stem = (m[1] || 'image').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '') || 'image'
  const ext = (m[2] ?? '').toLowerCase()
  let path = `files/${stem}${ext}`
  for (let n = 2; existing && path in existing; n++) path = `files/${stem}-${n}${ext}`
  return path
}

/** 画像の寸法の目安（px）。これを超えると、描画が重くなりうる */
export const LARGE_IMAGE_PX = 8000
