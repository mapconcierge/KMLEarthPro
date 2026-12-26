import type { Corners } from './overlay'
import { cornersBounds, renderTile, tileBounds, tileTouches, TILE_SIZE, type OverlayMapping, type RGBA } from './overlay-tiles'
import type { Region } from './types'

// 複数の GroundOverlay を、1 つの XYZ タイルへ重ねて合成する純関数（エンジンにも DOM にも依存しない）。
// Navara は、地形に貼る raster レイヤーを、シーン全体で 4 枚（基図を含めて 5 枚）までしか持てない（Navara 0.3.1 の実測。
// `show:false` のレイヤーも数に入る）。階層タイルの KML（NetworkLink が入れ子で、親子が同時に有効）は数百枚の GroundOverlay を
// 持つので、1 枚ずつレイヤーにはできない。そこで、全オーバーレイを 1 つのソースにまとめ、タイルごとに重ねて返す。

/** 合成する 1 枚のオーバーレイ */
export interface CompositeItem {
  /** 時間の範囲外（時間スライダー） */
  hidden?: boolean
  corners: Corners
  mapping: OverlayMapping
  mips: RGBA[]
  /** 0〜1（color のアルファ） */
  opacity: number
  drawOrder: number
  /** 登録順（同順位の決定性のため） */
  order: number
  /** 自分と祖先の Region。すべてがそのズームで有効なときだけ描く */
  regions: Region[]
  /** 自分と祖先の visibility がすべて 1 か */
  visible: boolean
  /** 画像を遅延して読む項目の読み込み（mips を埋める）。読めたら true。無ければ mips は作成時に埋まっている */
  ensureLoaded?: () => Promise<boolean>
}

/**
 * Region が、そのズームのタイルで占める大きさ（px）。範囲を、そのズームの縮尺（256 px のタイル）に投影した矩形の面積の平方根。
 * 画面で測る regionPixelSize（region.ts）と同じ測り方を、視点でなくズームに対して行う。
 * 視点に依存しないので、タイルの内容が視点で変わらず、Navara のタイルのキャッシュを壊さない
 */
export function regionPixelSizeAtZoom(box: Region['box'], z: number): number {
  const world = TILE_SIZE * 2 ** z
  const mercY = (latDeg: number) => {
    const lat = (Math.max(Math.min(latDeg, 85.0511), -85.0511) * Math.PI) / 180
    return Math.log(Math.tan(Math.PI / 4 + lat / 2))
  }
  const w = ((box.east - box.west) / 360) * world
  const h = ((mercY(box.north) - mercY(box.south)) / (2 * Math.PI)) * world
  return Math.sqrt(Math.max(w, 0) * Math.max(h, 0))
}

/** Region が、タイル（z/x/y）で有効か。範囲がタイルと交差し、Lod があれば minLodPixels ≤ 大きさ < maxLodPixels（-1 は上限なし） */
export function regionActiveAtTile(region: Region, z: number, x: number, y: number): boolean {
  const t = tileBounds(z, x, y)
  const b = region.box
  if (!(b.west <= t.east && b.east >= t.west && b.south <= t.north && b.north >= t.south)) return false
  const lod = region.lod
  if (!lod) return true
  const size = regionPixelSizeAtZoom(b, z)
  if (size < lod.minLodPixels) return false
  return lod.maxLodPixels < 0 || size < lod.maxLodPixels
}

const areaOf = (c: Corners) => {
  const b = cornersBounds(c)
  return (b.east - b.west) * (b.north - b.south)
}

/**
 * タイルに描くオーバーレイ（見えて・タイルに触れ・全 Region が有効）を、描画順に並べて返す。
 * 描画順: drawOrder の昇順 → 範囲が大きい（＝粗い）順 → 登録順。後のものが上に重なる（細かいものが粗いものの上）
 */
export function itemsForTile<T extends CompositeItem>(items: Iterable<T>, z: number, x: number, y: number): T[] {
  const out: T[] = []
  for (const it of items) {
    if (!it.visible || it.hidden || !tileTouches(z, x, y, it.corners)) continue
    if (!it.regions.every((r) => regionActiveAtTile(r, z, x, y))) continue
    out.push(it)
  }
  const area = new Map(out.map((it) => [it, areaOf(it.corners)]))
  return out.sort((a, b) => a.drawOrder - b.drawOrder || area.get(b)! - area.get(a)! || a.order - b.order)
}

/** src を opacity 倍して dst の上に重ねる（ストレートアルファの over。dst を書き換える） */
export function blendOver(dst: Uint8ClampedArray, src: Uint8ClampedArray, opacity: number): void {
  for (let i = 0; i < dst.length; i += 4) {
    const sa = (src[i + 3] / 255) * opacity
    if (sa <= 0) continue
    const da = dst[i + 3] / 255
    const oa = sa + da * (1 - sa)
    for (let k = 0; k < 3; k++) dst[i + k] = (src[i + k] * sa + dst[i + k] * da * (1 - sa)) / oa
    dst[i + 3] = oa * 255
  }
}

/** タイル（z/x/y）の RGBA。重なる有効なオーバーレイが無ければ null（呼び出し側は「持ち主ではない」を返せる） */
export function compositeTile(
  items: Iterable<CompositeItem>,
  z: number,
  x: number,
  y: number,
  size = TILE_SIZE,
  render: typeof renderTile = renderTile,
): Uint8ClampedArray | null {
  const list = itemsForTile(items, z, x, y)
  if (list.length === 0) return null
  const out = new Uint8ClampedArray(size * size * 4)
  for (const it of list) blendOver(out, render(it.mips, it.mapping, it.corners, z, x, y, size), it.opacity)
  return out
}

/**
 * compositeTile の非同期版。タイルに描く項目だけ画像を読み込んで（遅延読み込み）から合成する。
 * 読めなかった項目は飛ばし、描くものが無ければ null
 */
export async function compositeTileAsync(
  items: Iterable<CompositeItem>,
  z: number,
  x: number,
  y: number,
  size = TILE_SIZE,
  render: typeof renderTile = renderTile,
): Promise<Uint8ClampedArray | null> {
  const list = itemsForTile(items, z, x, y)
  if (list.length === 0) return null
  const ok = await Promise.all(list.map((it) => (it.ensureLoaded ? it.ensureLoaded() : Promise.resolve(true))))
  const ready = list.filter((it, i) => ok[i] && it.mips.length > 0)
  if (ready.length === 0) return null
  const out = new Uint8ClampedArray(size * size * 4)
  for (const it of ready) blendOver(out, render(it.mips, it.mapping, it.corners, z, x, y, size), it.opacity)
  return out
}
