/**
 * イメージ オーバーレイ（GroundOverlay）の位置合わせ（ジオリファレンス）の数学。エンジンに依存しない純関数。
 * 座標は WGS84 の度（経度・緯度）。矩形の回転・拡大縮小は、中心緯度の cos(lat) で経度の度を縮めた「等方な度」で行う
 * （kml/overlay.ts の overlayCorners と同じ約束。度のまま回すと、高緯度で画像が平行四辺形にゆがむ）。
 */
export type LngLat = [lng: number, lat: number]
/** 4 隅。gx:LatLonQuad と同じ順（左下・右下・右上・左上） */
export type Quad = [LngLat, LngLat, LngLat, LngLat]

const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI
/** 緯度 1° の長さ（m）。残差の表示に使う */
export const M_PER_DEG = 111_320

/** 回転を (-180, 180] へ */
export const normalizeRotation = (d: number): number => {
  const r = ((((d + 180) % 360) + 360) % 360) - 180
  return r === -180 ? 180 : r
}

// ---- 矩形（LatLonBox）----

export interface BoxSpec {
  north: number
  south: number
  east: number
  west: number
  /** 中心まわりの反時計回り（度） */
  rotation: number
}

export const boxCenter = (b: BoxSpec): LngLat => [(b.east + b.west) / 2, (b.north + b.south) / 2]
const kOf = (b: BoxSpec) => Math.cos(rad(boxCenter(b)[1]))

/** 矩形の 4 隅（左下・右下・右上・左上）。回転は等方な度で、overlayCorners と同じ */
export function boxToQuad(b: BoxSpec): Quad {
  const [cx, cy] = boxCenter(b)
  const k = kOf(b)
  const hw = ((b.east - b.west) / 2) * k
  const hh = (b.north - b.south) / 2
  const t = rad(b.rotation)
  const cos = Math.cos(t)
  const sin = Math.sin(t)
  if (!b.rotation) return [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north]]
  const at = (x: number, y: number): LngLat => [cx + (x * cos - y * sin) / k, cy + (x * sin + y * cos)]
  return [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)]
}

/** 中心・等方な幅と高さ（度）・回転から、矩形を作る */
function boxFromIso(cx: number, cy: number, w: number, h: number, rotation: number): BoxSpec {
  const k = Math.cos(rad(cy))
  return { north: cy + h / 2, south: cy - h / 2, east: cx + w / k / 2, west: cx - w / k / 2, rotation: normalizeRotation(rotation) }
}

/** 矩形の、中心から見た等方な位置（度）→ 経緯度 */
const unIso = (b: BoxSpec, x: number, y: number): LngLat => {
  const [cx, cy] = boxCenter(b)
  return [cx + x / kOf(b), cy + y]
}
/** 経緯度 → 矩形の中心から見た等方な位置（度）。矩形の軸（回転を戻した向き）での成分は axes() で */
const iso = (b: BoxSpec, p: LngLat): [number, number] => {
  const [cx, cy] = boxCenter(b)
  return [(p[0] - cx) * kOf(b), p[1] - cy]
}
const axes = (b: BoxSpec) => {
  const t = rad(b.rotation)
  return { u: [Math.cos(t), Math.sin(t)] as [number, number], v: [-Math.sin(t), Math.cos(t)] as [number, number] }
}
const dot = (a: [number, number], b: [number, number]) => a[0] * b[0] + a[1] * b[1]

/** 最小の大きさ（等方な度）。つぶれた矩形（幅・高さ 0）を作らない */
const MIN_SIZE = 1e-9

/** 矩形を、経度・緯度の差だけ動かす */
export const moveBox = (b: BoxSpec, dLng: number, dLat: number): BoxSpec => ({ ...b, north: b.north + dLat, south: b.south + dLat, east: b.east + dLng, west: b.west + dLng })

/** 矩形の中心を、指定の経緯度にする（大きさ・回転は保つ） */
export const centerBox = (b: BoxSpec, p: LngLat): BoxSpec => {
  const [cx, cy] = boxCenter(b)
  return moveBox(b, p[0] - cx, p[1] - cy)
}

/** 隅（0 = 左下・1 = 右下・2 = 右上・3 = 左上）の、矩形の軸での符号（x, y）。中心から見て */
const CORNER_SIGN: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]

/**
 * 隅をドラッグして、拡大縮小する。反対の隅は固定。lockAspect なら縦横比（等方な幅 / 高さ）を保つ（対角線に沿った成分で決める）。
 * 隅を反対側へ越えると、最小の大きさで止める（裏返さない）。
 * 回転なしの矩形は、経緯度の矩形のまま扱う（北・南・東・西を直接決める）。回転つきは、固定する隅を基準に、新しい中心を決める
 * （中心緯度が変わると cos(lat) も変わるので、中心を基準にすると、固定する隅が動いてしまう）
 */
export function scaleBoxCorner(b: BoxSpec, corner: 0 | 1 | 2 | 3, target: LngLat, lockAspect: boolean): BoxSpec {
  const [sx, sy] = CORNER_SIGN[corner]
  const k = kOf(b)
  const w = (b.east - b.west) * k
  const h = b.north - b.south
  if (!b.rotation) {
    const oLng = sx > 0 ? b.west : b.east
    const oLat = sy > 0 ? b.south : b.north
    let dx = Math.max((target[0] - oLng) * sx, MIN_SIZE / k) // 経度の差（度。固定する隅から、動かす隅の向きへ）
    let dy = Math.max((target[1] - oLat) * sy, MIN_SIZE)
    if (lockAspect && w > 0 && h > 0) {
      const s = Math.max((((target[0] - oLng) * sx * k) * w + (target[1] - oLat) * sy * h) / (w * w + h * h), MIN_SIZE / Math.max(w, h))
      dx = (s * w) / k
      dy = s * h
    }
    const mLng = oLng + sx * dx
    const mLat = oLat + sy * dy
    return { north: Math.max(oLat, mLat), south: Math.min(oLat, mLat), east: Math.max(oLng, mLng), west: Math.min(oLng, mLng), rotation: 0 }
  }
  const { u, v } = axes(b)
  // 固定する反対の隅（中心から見た、矩形の軸での位置）
  const ox = (-sx * w) / 2
  const oy = (-sy * h) / 2
  const p = iso(b, target)
  const tx = dot(p, u)
  const ty = dot(p, v)
  let nw = Math.max((tx - ox) * sx, MIN_SIZE)
  let nh = Math.max((ty - oy) * sy, MIN_SIZE)
  if (lockAspect && w > 0 && h > 0) {
    const s = Math.max(((tx - ox) * sx * w + (ty - oy) * sy * h) / (w * w + h * h), MIN_SIZE / Math.max(w, h))
    nw = s * w
    nh = s * h
  }
  const fixed = unIso(b, ox * u[0] + oy * v[0], ox * u[1] + oy * v[1])
  return fromFixedPoint(b, fixed, (sx * nw) / 2, (sy * nh) / 2, nw, nh)
}

/**
 * 固定する点（経緯度）から、矩形の軸（回転つき）で (lx, ly)（等方な度）だけ離れた所を新しい中心にして、矩形を作る。
 * 中心の緯度が決まってから、cos(lat) で経度を直すので、固定する点は動かない
 */
function fromFixedPoint(b: BoxSpec, fixed: LngLat, lx: number, ly: number, nw: number, nh: number): BoxSpec {
  const { u, v } = axes(b)
  const offX = lx * u[0] + ly * v[0]
  const offY = lx * u[1] + ly * v[1]
  const cLat = fixed[1] + offY
  return boxFromIso(fixed[0] + offX / Math.cos(rad(cLat)), cLat, nw, nh, b.rotation)
}

/**
 * 辺（0 = 下・1 = 右・2 = 上・3 = 左）をドラッグして、その辺だけ伸縮する。反対の辺は固定。
 * 回転なしは、辺の値だけを直接変える（ほかの辺は、まったく動かない）
 */
export function scaleBoxEdge(b: BoxSpec, edge: 0 | 1 | 2 | 3, target: LngLat): BoxSpec {
  const k = kOf(b)
  if (!b.rotation) {
    const r = { ...b }
    if (edge === 1) r.east = Math.max(target[0], b.west + MIN_SIZE / k)
    else if (edge === 3) r.west = Math.min(target[0], b.east - MIN_SIZE / k)
    else if (edge === 2) r.north = Math.max(target[1], b.south + MIN_SIZE)
    else r.south = Math.min(target[1], b.north - MIN_SIZE)
    return r
  }
  const { u, v } = axes(b)
  const w = (b.east - b.west) * k
  const h = b.north - b.south
  const p = iso(b, target)
  const tx = dot(p, u)
  const ty = dot(p, v)
  if (edge === 1 || edge === 3) {
    const s = edge === 1 ? 1 : -1
    const fx = (-s * w) / 2
    const nw = Math.max((tx - fx) * s, MIN_SIZE)
    return fromFixedPoint(b, unIso(b, fx * u[0], fx * u[1]), (s * nw) / 2, 0, nw, h)
  }
  const s = edge === 2 ? 1 : -1
  const fy = (-s * h) / 2
  const nh = Math.max((ty - fy) * s, MIN_SIZE)
  return fromFixedPoint(b, unIso(b, fy * v[0], fy * v[1]), 0, (s * nh) / 2, w, nh)
}

/** 回転ハンドルをドラッグして回す。中心から見たポインターの向き（北 = 0°）が、そのまま回転。0・90・180° の近く（snapDeg 以内）に吸着する */
export function rotateBox(b: BoxSpec, target: LngLat, snapDeg = 2): BoxSpec {
  const p = iso(b, target)
  if (Math.hypot(p[0], p[1]) < MIN_SIZE) return b
  let r = deg(Math.atan2(p[1], p[0])) - 90
  r = normalizeRotation(r)
  for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(r - s) <= snapDeg) r = s === -180 ? 180 : s
  return { ...b, rotation: r }
}

/** 回転ハンドルの位置（上辺の中点から、さらに外へ offsetDeg（等方な度）） */
export function rotateHandle(b: BoxSpec, offsetDeg: number): LngLat {
  const { v } = axes(b)
  const h = b.north - b.south
  const d = h / 2 + offsetDeg
  return unIso(b, v[0] * d, v[1] * d)
}

// ---- box ⇄ quad ----

/** 4 隅が、矩形（回転つき）に近ければ box にする。平行四辺形・台形・裏返し（左右・上下が反転）は null */
export function quadToBox(q: Quad, tolerance = 1e-3): BoxSpec | null {
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4
  const k = Math.cos(rad(cy))
  const P = q.map((p) => [(p[0] - cx) * k, p[1] - cy] as [number, number])
  const a: [number, number] = [P[1][0] - P[0][0], P[1][1] - P[0][1]] // 左下 → 右下
  const b: [number, number] = [P[3][0] - P[0][0], P[3][1] - P[0][1]] // 左下 → 左上
  const la = Math.hypot(...a)
  const lb = Math.hypot(...b)
  if (la < MIN_SIZE || lb < MIN_SIZE) return null
  // 直交（内積が小さい）・左回り（左下 → 右下 → 左上が反時計回り。裏返しでない）・平行四辺形（右上 = 右下 + b）
  if (Math.abs(dot(a, b)) / (la * lb) > tolerance) return null
  if (a[0] * b[1] - a[1] * b[0] <= 0) return null
  const dx = P[2][0] - (P[1][0] + b[0])
  const dy = P[2][1] - (P[1][1] + b[1])
  if (Math.hypot(dx, dy) / Math.max(la, lb) > tolerance) return null
  const rotation = deg(Math.atan2(a[1], a[0]))
  const rot = Math.abs(rotation) < 1e-6 ? 0 : rotation
  const box = boxFromIso(cx, cy, la, lb, rot)
  // 回転なしは、4 隅の値をそのまま（三角関数の端数を混ぜない）
  return rot === 0 ? { north: Math.max(q[2][1], q[3][1]), south: Math.min(q[0][1], q[1][1]), east: Math.max(q[1][0], q[2][0]), west: Math.min(q[0][0], q[3][0]), rotation: 0 } : box
}

/**
 * 4 隅に近い矩形（回転つき）。台形・平行四辺形を、矩形に戻すとき（自由変形 → 矩形）に使う。
 * 中心 = 4 隅の平均、回転 = 下辺・上辺の向きの平均、幅 = 下辺・上辺の長さの平均、高さ = 左辺・右辺の長さの平均
 */
export function quadFitBox(q: Quad): BoxSpec {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4
  const k = Math.cos(rad(cy))
  const P = q.map((p) => [(p[0] - cx) * k, p[1] - cy] as [number, number])
  const sub = (a: [number, number], b: [number, number]): [number, number] => [a[0] - b[0], a[1] - b[1]]
  const bottom = sub(P[1], P[0])
  const top = sub(P[2], P[3])
  const left = sub(P[3], P[0])
  const right = sub(P[2], P[1])
  const rotation = deg(Math.atan2(bottom[1] + top[1], bottom[0] + top[0]))
  const w = (Math.hypot(...bottom) + Math.hypot(...top)) / 2
  const h = (Math.hypot(...left) + Math.hypot(...right)) / 2
  const rot = Math.abs(rotation) < 1e-6 ? 0 : rotation
  return boxFromIso(cx, cy, Math.max(w, MIN_SIZE), Math.max(h, MIN_SIZE), rot)
}

/** 画面の中心に、画像の縦横比（幅 / 高さ）で置く初期の矩形。widthDeg は経度方向の幅（度） */
export function initialBox(center: LngLat, widthDeg: number, aspect: number): BoxSpec {
  const k = Math.cos(rad(center[1]))
  const hDeg = (widthDeg * k) / Math.max(aspect, 1e-6) // 等方な高さ = 緯度の度
  return { north: center[1] + hDeg / 2, south: center[1] - hDeg / 2, east: center[0] + widthDeg / 2, west: center[0] - widthDeg / 2, rotation: 0 }
}

// ---- 連立 1 次方程式・最小二乗 ----

/** A x = b（正方行列）をガウスの消去法（部分ピボット）で解く。特異（ピボットが小さい）なら null */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) return null
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n]
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]
    x[r] = s / M[r][r]
  }
  return x
}

/** 最小二乗（正規方程式）。A は m×n（m ≥ n）、b は m。解けなければ null */
export function leastSquares(A: number[][], b: number[]): number[] | null {
  const n = A[0].length
  const AtA = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  const Atb = new Array<number>(n).fill(0)
  for (let i = 0; i < A.length; i++)
    for (let r = 0; r < n; r++) {
      Atb[r] += A[i][r] * b[i]
      for (let c = 0; c < n; c++) AtA[r][c] += A[i][r] * A[i][c]
    }
  return solveLinear(AtA, Atb)
}

// ---- コントロールポイント ----

/** 画像上の点（画素。左上が原点・v は下向き）と、地図上の点（経緯度）の対応 */
export interface ControlPoint {
  u: number
  v: number
  lng: number
  lat: number
}
export type FitModel = 'affine' | 'projective'

export interface FitResult {
  /** 画像の 4 隅（左下・右下・右上・左上）の経緯度 */
  quad: Quad
  /** 各コントロールポイントの、当てはめた位置と地図上の点との距離（m） */
  residuals: number[]
  model: FitModel
}

/** 必要な最小の点の数: アフィンは 3、射影は 4 */
export const minControlPoints = (model: FitModel): number => (model === 'affine' ? 3 : 4)

/**
 * コントロールポイントから、画像の位置・変形を求める。画像の大きさ（width × height 画素）が、4 隅の画素。
 * 計算は、点の重心を原点にした等方な度（局所平面）で行う。点が足りない・縮退（一直線・同じ点）・射影で隅が裏返る（凸でない）は null。
 * アフィンは平行四辺形（回転・拡大縮小・ずれ・ゆがみ）、射影は台形も表せる。点が最小数より多いと、最小二乗（誤差を平均化）
 */
export function fitControlPoints(points: ControlPoint[], width: number, height: number, model: FitModel): FitResult | null {
  if (points.length < minControlPoints(model) || width <= 0 || height <= 0) return null
  const lng0 = points.reduce((s, p) => s + p.lng, 0) / points.length
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length
  const k = Math.cos(rad(lat0))
  const X = points.map((p) => (p.lng - lng0) * k)
  const Y = points.map((p) => p.lat - lat0)
  // 画素は [0, 1] に正規化（条件数を抑える）
  const U = points.map((p) => p.u / width)
  const V = points.map((p) => p.v / height)
  let map: ((u: number, v: number) => [number, number] | null) | null = null
  if (model === 'affine') {
    const A = U.map((u, i) => [u, V[i], 1])
    const ax = leastSquares(A, X)
    const ay = leastSquares(A, Y)
    if (!ax || !ay) return null
    map = (u, v) => [ax[0] * u + ax[1] * v + ax[2], ay[0] * u + ay[1] * v + ay[2]]
  } else {
    const A: number[][] = []
    const b: number[] = []
    for (let i = 0; i < points.length; i++) {
      A.push([U[i], V[i], 1, 0, 0, 0, -X[i] * U[i], -X[i] * V[i]])
      b.push(X[i])
      A.push([0, 0, 0, U[i], V[i], 1, -Y[i] * U[i], -Y[i] * V[i]])
      b.push(Y[i])
    }
    const h = leastSquares(A, b)
    if (!h) return null
    map = (u, v) => {
      const w = h[6] * u + h[7] * v + 1
      return w > 1e-9 ? [(h[0] * u + h[1] * v + h[2]) / w, (h[3] * u + h[4] * v + h[5]) / w] : null
    }
  }
  const corner = (u: number, v: number): LngLat | null => {
    const m = map!(u, v)
    return m ? [lng0 + m[0] / k, lat0 + m[1]] : null
  }
  // 4 隅: 左下 (0, 1)・右下 (1, 1)・右上 (1, 0)・左上 (0, 0)（正規化した画素。v は下向き）
  const cs = [corner(0, 1), corner(1, 1), corner(1, 0), corner(0, 0)]
  if (cs.some((c) => !c)) return null
  const quad = cs as Quad
  if (!isConvexQuad(quad)) return null
  const residuals = points.map((_, i) => {
    const m = map!(U[i], V[i])
    return m ? Math.hypot(m[0] - X[i], m[1] - Y[i]) * M_PER_DEG : Infinity
  })
  return { quad, residuals, model }
}

/** 4 隅が凸（自己交差しない・退化していない）か。向き（左回り・右回り）は問わない */
export function isConvexQuad(q: Quad): boolean {
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4
  const k = Math.cos(rad(cy))
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = q[(i + 2) % 4]
    const cross = (b[0] - a[0]) * k * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) * k
    if (Math.abs(cross) < 1e-18) return false
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

// ---- 画像 → 画面の射影変換（CSS matrix3d）----

/** 4 点の対応（src → dst）から、3×3 の射影変換（行優先 9 要素。h33 = 1）。縮退は null */
export function homography(src: [number, number][], dst: [number, number][]): number[] | null {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]
    const [X, Y] = dst[i]
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y])
    b.push(X)
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y])
    b.push(Y)
  }
  const h = solveLinear(A, b)
  return h ? [...h, 1] : null
}

/**
 * 画像の 4 隅（画素。左上・右上・右下・左下）を、画面の 4 点へ写す CSS の matrix3d（transform-origin: 0 0 の要素に当てる）。
 * 4 点が縮退していれば null
 */
export function imageMatrix3d(width: number, height: number, screen: [[number, number], [number, number], [number, number], [number, number]]): string | null {
  const H = homography([[0, 0], [width, 0], [width, height], [0, height]], screen)
  if (!H) return null
  const [a, b, c, d, e, f, g, h, i] = H
  // 列優先: [a d 0 g | b e 0 h | 0 0 1 0 | c f 0 i]
  return `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, i].map((x) => Number(x.toPrecision(12))).join(',')})`
}

/** 4 隅（左下・右下・右上・左上）を、画像の見た目の順（左上・右上・右下・左下）に並べ替える */
export const quadToTopLeftFirst = <T>(q: [T, T, T, T]): [T, T, T, T] => [q[3], q[2], q[1], q[0]]
