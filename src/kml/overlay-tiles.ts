import type { Corners } from './overlay'

// GroundOverlay（地図画像）を Web Mercator の XYZ タイルへ切り出す純関数。エンジンにも DOM にも依存しない
// （画像の読み込みと PNG 化は adapters/navara-overlay.ts）。Navara には 1 枚画像を貼る手段が無く、raster-tile の
// ソースへ Service Worker 経由でこのタイルを返す。座標は WGS84（EPSG:4326）の度、タイルは EPSG:3857 の XYZ（北が y=0）。

/** RGBA の画素（ストレート＝非プリマルチプライド。ImageData と同じ並び） */
export interface RGBA {
  data: Uint8ClampedArray
  width: number
  height: number
}

export const TILE_SIZE = 256
/** ズームの上限（Navara の raster-tile の実用上の上限） */
export const MAX_ZOOM = 22
/**
 * 元画像の解像度に合うズーム（maxZoomFor）より、さらに細かいタイルまで作る段数。粗い画像（数 m/px）を寄って見るとき、
 * 元の解像度のタイルを引き伸ばすと縁が大きくぼやけるため（箱の縁が数 px ぼけた）、タイルの画素を細かくして縁を締める。
 * 中身は元画像の解像度以上にはならない。作るのは見えているタイルだけなので、負担は寄ったときの見える枚数ぶん
 */
export const OVERSAMPLE_ZOOM = 2

export interface TileBounds {
  west: number
  south: number
  east: number
  north: number
}

const tileLng = (x: number, z: number) => (x / 2 ** z) * 360 - 180
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI

/** タイル（z/x/y）の範囲（度） */
export function tileBounds(z: number, x: number, y: number): TileBounds {
  return { west: tileLng(x, z), east: tileLng(x + 1, z), north: tileLat(y, z), south: tileLat(y + 1, z) }
}

/** 4 隅の外接の範囲（度） */
export function cornersBounds(c: Corners): TileBounds {
  const xs = c.map((p) => p[0])
  const ys = c.map((p) => p[1])
  return { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) }
}

/** タイルが 4 隅の外接の範囲と重なるか（重ならなければ、描かずに透明で返せる。外接なので少し甘く、描いてから範囲外の画素は透明になる） */
export function tileTouches(z: number, x: number, y: number, c: Corners): boolean {
  const t = tileBounds(z, x, y)
  const b = cornersBounds(c)
  return t.west <= b.east && t.east >= b.west && t.south <= b.north && t.north >= b.south
}

type Mat3 = [number, number, number, number, number, number, number, number, number]

/** 8 元連立 1 次方程式（a は 8×8、b は 8）をガウスの消去法（部分ピボット）で解く。特異なら null */
function solve8(a: number[][], b: number[]): number[] | null {
  const n = 8
  const m = a.map((row, i) => [...row, b[i]])
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r
    if (Math.abs(m[piv][col]) < 1e-12) return null
    ;[m[col], m[piv]] = [m[piv], m[col]]
    for (let r = col + 1; r < n; r++) {
      const f = m[r][col] / m[col][col]
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n]
    for (let c = r + 1; c < n; c++) s -= m[r][c] * x[c]
    x[r] = s / m[r][r]
  }
  return x
}

/** 経緯度 → 画像の (u, v)（左上 = (0,0)、右下 = (1,1)）への写像 */
export interface OverlayMapping {
  /** (u, v)。4 隅が作る図形（凸四角形）の外では範囲外の値（0..1 に入らない）。縮退していて引けなければ null */
  uv(lng: number, lat: number): [number, number] | null
}

/**
 * 4 隅（左上・右上・右下・左下の経緯度）から、経緯度 → (u, v) の写像（ホモグラフィ）を作る。
 * LatLonBox（回転を含む）の 4 隅は平行四辺形になり、ホモグラフィはアフィン変換に一致する（厳密）。
 * gx:LatLonQuad の台形は透視で貼る（MapLibre の image ソースと同じ性質）。縮退（面積ゼロ）なら null。
 * 経度 140° 付近の座標と範囲（数十 m ≒ 1e-4°）の桁の差で精度が落ちないよう、最初の隅を原点にして範囲で割った座標で解く
 */
export function overlayMapping(c: Corners): OverlayMapping | null {
  const [ox, oy] = c[0]
  const scale = Math.max(...c.map((p) => Math.hypot(p[0] - ox, p[1] - oy)))
  if (!(scale > 0)) return null
  const p = c.map(([x, y]) => [(x - ox) / scale, (y - oy) / scale])
  const q = [[0, 0], [1, 0], [1, 1], [0, 1]]
  // 変換 (x, y) → (u, v) = ((h0 x + h1 y + h2) / w, (h3 x + h4 y + h5) / w), w = h6 x + h7 y + 1
  const a: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = p[i]
    const [u, v] = q[i]
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(u, v)
  }
  const h = solve8(a, b)
  if (!h) return null
  const H: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
  return {
    uv(lng, lat) {
      const x = (lng - ox) / scale
      const y = (lat - oy) / scale
      const w = H[6] * x + H[7] * y + 1
      if (!(Math.abs(w) > 1e-12)) return null
      return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]
    },
  }
}

/** 画素のアルファで重みづけした 2×2 平均で、半分の大きさへ縮める（透明な画素の色を混ぜない）。幅・高さが奇数なら端を繰り返す */
function halve(src: RGBA): RGBA {
  const w = Math.max(1, Math.ceil(src.width / 2))
  const h = Math.max(1, Math.ceil(src.height / 2))
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(x * 2 + dx, src.width - 1)
          const sy = Math.min(y * 2 + dy, src.height - 1)
          const i = (sy * src.width + sx) * 4
          const al = src.data[i + 3]
          r += src.data[i] * al
          g += src.data[i + 1] * al
          b += src.data[i + 2] * al
          a += al
        }
      }
      const o = (y * w + x) * 4
      if (a > 0) {
        out[o] = r / a
        out[o + 1] = g / a
        out[o + 2] = b / a
      }
      out[o + 3] = a / 4
    }
  }
  return { data: out, width: w, height: h }
}

/** 元画像と、それを 2×2 平均で縮めた列（1×1 まで）。縮小して貼るとき、折り返し（ジャギー）を防ぐのに使う */
export function buildMips(base: RGBA): RGBA[] {
  const mips = [base]
  while (mips[mips.length - 1].width > 1 || mips[mips.length - 1].height > 1) mips.push(halve(mips[mips.length - 1]))
  return mips
}

/** (u, v) の位置を双線形補間で引く（アルファで重みづけ。範囲外は端の画素）。結果は out[o..o+3] へ */
function sampleBilinear(img: RGBA, u: number, v: number, out: Uint8ClampedArray, o: number): void {
  const fx = Math.min(Math.max(u * img.width - 0.5, 0), img.width - 1)
  const fy = Math.min(Math.max(v * img.height - 0.5, 0), img.height - 1)
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(x0 + 1, img.width - 1)
  const y1 = Math.min(y0 + 1, img.height - 1)
  const tx = fx - x0
  const ty = fy - y0
  let r = 0, g = 0, b = 0, a = 0
  const add = (x: number, y: number, wgt: number) => {
    const i = (y * img.width + x) * 4
    const al = img.data[i + 3] * wgt
    r += img.data[i] * al
    g += img.data[i + 1] * al
    b += img.data[i + 2] * al
    a += al
  }
  add(x0, y0, (1 - tx) * (1 - ty))
  add(x1, y0, tx * (1 - ty))
  add(x0, y1, (1 - tx) * ty)
  add(x1, y1, tx * ty)
  if (a > 0) {
    out[o] = r / a
    out[o + 1] = g / a
    out[o + 2] = b / a
  }
  out[o + 3] = a
}

/**
 * タイル（z/x/y）の RGBA（size × size）を、元画像から描く。画素の中心を経緯度へ戻し、写像で (u, v) を求めて標本化する。
 * 4 隅の外（u, v が 0..1 の外）の画素は透明。縮尺は、タイル 1 画素が元画像の何画素に当たるかで、ミップの段を 1 つ選ぶ。
 * 重ならないタイルは、全面が透明のまま返す
 */
export function renderTile(
  mips: RGBA[],
  mapping: OverlayMapping,
  corners: Corners,
  z: number,
  x: number,
  y: number,
  size = TILE_SIZE,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4)
  if (!tileTouches(z, x, y, corners)) return out
  const n = 2 ** z
  const lngAt = (px: number) => ((x + px / size) / n) * 360 - 180
  const latAt = (py: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / size)) / n))) * 180) / Math.PI
  // ミップの段: 中心の 1 画素ぶんの動きに対する元画像の画素数
  const mid = size / 2
  const c0 = mapping.uv(lngAt(mid), latAt(mid))
  const cx = mapping.uv(lngAt(mid + 1), latAt(mid))
  const cy = mapping.uv(lngAt(mid), latAt(mid + 1))
  let level = 0
  if (c0 && cx && cy) {
    const base = mips[0]
    const texels = Math.max(Math.hypot((cx[0] - c0[0]) * base.width, (cx[1] - c0[1]) * base.height), Math.hypot((cy[0] - c0[0]) * base.width, (cy[1] - c0[1]) * base.height))
    level = Math.min(Math.max(Math.floor(Math.log2(Math.max(texels, 1))), 0), mips.length - 1)
  }
  const img = mips[level]
  for (let py = 0; py < size; py++) {
    const lat = latAt(py + 0.5)
    for (let px = 0; px < size; px++) {
      const uv = mapping.uv(lngAt(px + 0.5), lat)
      if (!uv || uv[0] < 0 || uv[0] > 1 || uv[1] < 0 || uv[1] > 1) continue
      sampleBilinear(img, uv[0], uv[1], out, (py * size + px) * 4)
    }
  }
  return out
}

/**
 * 元画像の地上解像度に合うズーム（その縮尺でタイル 1 画素 ≒ 元画像 1 画素）。上限は MAX_ZOOM。
 * 地上の長さは、辺の経緯度の差を中心緯度の cos と m/度で換算する。細かいほうの軸（辺の長さ ÷ 画素数）に合わせる
 */
export function maxZoomFor(c: Corners, widthPx: number, heightPx: number): number {
  const lat0 = (c[0][1] + c[2][1]) / 2
  const k = Math.cos((lat0 * Math.PI) / 180)
  const metres = (a: [number, number], b: [number, number]) => Math.hypot((b[0] - a[0]) * k * 111320, (b[1] - a[1]) * 110540)
  const res = Math.min(metres(c[0], c[1]) / Math.max(widthPx, 1), metres(c[0], c[3]) / Math.max(heightPx, 1))
  if (!(res > 0)) return MAX_ZOOM
  const z = Math.ceil(Math.log2((40075016.686 * Math.max(k, 1e-6)) / (TILE_SIZE * res)))
  return Math.min(Math.max(z, 0), MAX_ZOOM)
}
