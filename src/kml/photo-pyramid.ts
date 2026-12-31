import { sphereDir, type FullVolume } from './photo-geometry'
import type { ImagePyramid } from './types'

/**
 * PhotoOverlay の ImagePyramid（多解像度のタイル）の計算（純関数）。
 * レベル 0 は全体が 1 タイルに収まる大きさで、レベルが 1 つ上がるごとに 2 倍、最大レベルが原寸（maxWidth × maxHeight）。
 * タイルは tileSize の正方形で、写真の端を超える部分は余白。x は左から、y は gridOrigin が upperLeft なら上から、
 * lowerLeft（KML の既定）なら下から数える。画像の座標は、左上が (0, 0)、右下が (1, 1) の割合で表す
 */
export interface Pyramid {
  tileSize: number
  width: number
  height: number
  maxLevel: number
  origin: 'lowerLeft' | 'upperLeft'
}

export interface Tile {
  level: number
  x: number
  y: number
}

/** ImagePyramid として使える値がそろい、href にタイルの番号（$[x] か $[y]）があるときだけ返す */
export function pyramidOf(p: ImagePyramid | undefined, href: string | undefined): Pyramid | null {
  if (!p || !href || !/\$\[[xy]\]/.test(href)) return null
  const { maxWidth: width = 0, maxHeight: height = 0 } = p
  const tileSize = p.tileSize ?? 256
  if (!(width >= 1 && height >= 1 && tileSize >= 1)) return null
  const maxLevel = Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / tileSize)))
  return { tileSize, width, height, maxLevel, origin: p.gridOrigin ?? 'lowerLeft' }
}

export const tileHref = (href: string, { level, x, y }: Tile): string => href.replace(/\$\[level\]/g, String(level)).replace(/\$\[x\]/g, String(x)).replace(/\$\[y\]/g, String(y))

/** そのレベルの写真の大きさ（px。端数あり）と、タイルの数 */
export function levelSize(p: Pyramid, level: number): { width: number; height: number; cols: number; rows: number } {
  const k = 2 ** (p.maxLevel - level)
  const width = p.width / k
  const height = p.height / k
  return { width, height, cols: Math.max(1, Math.ceil(width / p.tileSize)), rows: Math.max(1, Math.ceil(height / p.tileSize)) }
}

/** タイルのうち写真が入っている大きさ（px）と、写真の中の位置（割合。u は右、v は下が正） */
export function tileContent(p: Pyramid, t: Tile): { width: number; height: number; u0: number; v0: number; u1: number; v1: number } {
  const l = levelSize(p, t.level)
  const left = t.x * p.tileSize
  const right = Math.min(left + p.tileSize, l.width)
  const from = t.y * p.tileSize // 数え始めの端からの距離
  const to = Math.min(from + p.tileSize, l.height)
  const [top, bottom] = p.origin === 'upperLeft' ? [from, to] : [l.height - to, l.height - from]
  return { width: right - left, height: to - from, u0: left / l.width, v0: top / l.height, u1: right / l.width, v1: bottom / l.height }
}

const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

/** 写真の中の位置（割合）を、視点から見た方位・仰角に。球は角度に比例、円筒の縦は tan に比例 */
function angleAt(shape: 'sphere' | 'cylinder', v: FullVolume, u: number, w: number): [number, number] {
  const az = v.leftFov + (v.rightFov - v.leftFov) * u
  if (shape === 'sphere') return [az, v.topFov - (v.topFov - v.bottomFov) * w]
  const top = Math.tan(rad(v.topFov))
  return [az, deg(Math.atan(top - (top - Math.tan(rad(v.bottomFov))) * w))]
}

/** タイルが占める角度の範囲 */
export function tileVolume(p: Pyramid, t: Tile, shape: 'sphere' | 'cylinder', v: FullVolume): FullVolume {
  const c = tileContent(p, t)
  const [leftFov, topFov] = angleAt(shape, v, c.u0, c.v0)
  const [rightFov, bottomFov] = angleAt(shape, v, c.u1, c.v1)
  return { leftFov, rightFov, bottomFov, topFov, near: v.near }
}

/** 全体を先に描くレベル: タイルが 12 枚以内の、いちばん細かいレベル */
export function baseLevel(p: Pyramid): number {
  let level = 0
  while (level < p.maxLevel) {
    const n = levelSize(p, level + 1)
    if (n.cols * n.rows > 12) break
    level++
  }
  return level
}

export function levelTiles(p: Pyramid, level: number): Tile[] {
  const { cols, rows } = levelSize(p, level)
  return Array.from({ length: cols * rows }, (_, i) => ({ level, x: i % cols, y: Math.floor(i / cols) }))
}

export interface PanoView {
  yaw: number
  pitch: number
  /** 縦の視野（度） */
  fov: number
  /** キャンバスの大きさ（画素） */
  width: number
  height: number
}

/** 画面の解像度に足りるレベル（画面の中心の 1 度あたりの画素数を、写真が下回らない） */
export function levelForView(p: Pyramid, v: FullVolume, view: PanoView): number {
  const screen = (view.height / (2 * Math.tan(rad(view.fov) / 2))) * rad(1)
  const full = p.width / Math.max(1e-6, Math.abs(v.rightFov - v.leftFov))
  // 少しの不足（2 割弱）では、4 倍の枚数になる次のレベルに上げない
  const level = Math.ceil(p.maxLevel + Math.log2(screen / full) - 0.25)
  return Math.min(p.maxLevel, Math.max(baseLevel(p), level))
}

const angle = (a: number[], b: number[]) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))

/** タイルの中心の向きと、そこから端までの角度（半径） */
type Bounds = { t: Tile; center: number[]; radius: number }
// 最大レベルは数千枚になるので、見回すたびに作り直さない
const cache = new WeakMap<Pyramid, Map<string, Bounds[]>>()

function levelBounds(p: Pyramid, level: number, shape: 'sphere' | 'cylinder', v: FullVolume): Bounds[] {
  const key = [level, shape, v.leftFov, v.rightFov, v.bottomFov, v.topFov].join()
  const byKey = cache.get(p) ?? new Map<string, Bounds[]>()
  cache.set(p, byKey)
  let bounds = byKey.get(key)
  if (!bounds) {
    bounds = levelTiles(p, level).map((t) => {
      const c = tileContent(p, t)
      const at = (fu: number, fv: number) => sphereDir(...angleAt(shape, v, c.u0 + (c.u1 - c.u0) * fu, c.v0 + (c.v1 - c.v0) * fv))
      const center = at(0.5, 0.5)
      const edge = [at(0, 0), at(0.5, 0), at(1, 0), at(0, 0.5), at(1, 0.5), at(0, 1), at(0.5, 1), at(1, 1)]
      return { t, center, radius: Math.max(...edge.map((e) => angle(center, e))) }
    })
    byKey.set(key, bounds)
  }
  return bounds
}

/**
 * 画面に入る可能性のあるタイルを、画面の中心に近い順に返す。
 * 視線からタイルの中心までの角度が、画面の対角の半分とタイルの半径の和以下なら、入るとみなす（多めに選ぶ）
 */
export function visibleTiles(p: Pyramid, level: number, shape: 'sphere' | 'cylinder', v: FullVolume, view: PanoView): Tile[] {
  const tanY = Math.tan(rad(view.fov) / 2)
  const cone = Math.atan(Math.hypot(tanY, (tanY * view.width) / Math.max(1, view.height)))
  const forward = sphereDir(view.yaw, view.pitch)
  const seen: { t: Tile; away: number }[] = []
  for (const b of levelBounds(p, level, shape, v)) {
    const away = angle(forward, b.center)
    if (away <= cone + b.radius) seen.push({ t: b.t, away })
  }
  return seen.sort((a, b) => a.away - b.away).map((x) => x.t)
}
