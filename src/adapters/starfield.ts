/**
 * 星空。MapLibre の canvas は地球の外側が透明なので、その後ろに星を描く canvas を敷く（MapView）。
 * 星は地球に固定した天球（ECEF）上の方向ベクトルで持ち、カメラの向き（地図の中心・方位・伏角）から画面の位置を毎回求めるので、
 * マウス操作（回転・傾け・ズーム）に合わせて星空も動く（Navara・Cesium の星空と同じ振る舞い）。星は数千個の点で、再描画は負荷にならない。
 * 乱数は固定の種で決める（毎回同じ星空）。
 */
/** 星の数。地球に隠れず画面に入るのは、このうち一部（地球全体が見える視点で、全天の約 5%）なので、多めに持つ（投影は単純な内積で、数千個でも負荷にならない） */
export const STAR_COUNT = 2500

/** 種つきの乱数（mulberry32）。0 以上 1 未満 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Vec3 = [number, number, number]

export interface Star {
  /** 天球上の方向（単位ベクトル。地球固定の ECEF 座標: x=経度0・緯度0、y=東経90°、z=北極） */
  dir: Vec3
  /** 半径（px） */
  r: number
  /** 明るさ（0..1） */
  a: number
  /** 色味（淡い青〜白〜淡い黄。r,g,b） */
  color: string
}

/** 星の方向（天球に一様）・大きさ・明るさ（種が同じなら同じ）。小さく暗い星が多く、明るい星は少ない */
export function makeStars(count = STAR_COUNT, seed = 20261209): Star[] {
  const rnd = seededRandom(seed)
  const tints = ['255,255,255', '200,220,255', '255,244,214']
  return Array.from({ length: count }, () => {
    const z = rnd() * 2 - 1
    const lon = rnd() * Math.PI * 2
    const rxy = Math.sqrt(1 - z * z)
    const m = rnd() ** 3 // 0 に偏らせる（明るい星は少ない）
    return { dir: [rxy * Math.cos(lon), rxy * Math.sin(lon), z], r: 0.4 + m * 1.2, a: 0.3 + m * 0.7, color: tints[Math.floor(rnd() * tints.length)] }
  })
}

/** 地図のカメラ（MapLibre の center・bearing・pitch から）。pitch は、真下を見る 0° から、水平の 90° まで */
export interface StarCamera {
  lng: number
  lat: number
  /** 方位（度。北が 0、時計回り） */
  bearing: number
  /** MapLibre の pitch（度。真下 = 0、水平 = 90） */
  pitch: number
}

const rad = (d: number) => (d * Math.PI) / 180
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]

/** カメラの右・上・前向きの単位ベクトル（ECEF）。地図の中心の ENU（東・北・上）を、方位・伏角で回す */
export function cameraBasis(c: StarCamera): { right: Vec3; up: Vec3; forward: Vec3 } {
  const lam = rad(c.lng)
  const phi = rad(c.lat)
  const east: Vec3 = [-Math.sin(lam), Math.cos(lam), 0]
  const north: Vec3 = [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)]
  const upDir: Vec3 = [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)]
  const h = rad(c.bearing)
  const p = rad(c.pitch - 90) // 伏角（上向きが正。真下 = -90°）
  const fh = add(scale(north, Math.cos(h)), east, Math.sin(h)) // 前向きの水平成分
  const right = add(scale(east, Math.cos(h)), north, -Math.sin(h))
  const forward = add(scale(fh, Math.cos(p)), upDir, Math.sin(p))
  return { right, up: cross(right, forward), forward }
}

export interface StarPoint {
  x: number
  y: number
  star: Star
}

/**
 * 星を画面の位置（px。左上が原点）にする。縦画角 vfovDeg の透視投影（無限遠なので向きだけ）。
 * 画面の外・カメラの後ろの星は含めない
 */
export function projectStars(stars: Star[], camera: StarCamera, width: number, height: number, vfovDeg = 50): StarPoint[] {
  const { right, up, forward } = cameraBasis(camera)
  const f = height / 2 / Math.tan(rad(vfovDeg) / 2) // 画面の中心から、画面の高さの半分の位置までの焦点距離（px）
  const out: StarPoint[] = []
  for (const star of stars) {
    const z = dot(star.dir, forward)
    if (z <= 0.01) continue
    const x = width / 2 + (dot(star.dir, right) / z) * f
    const y = height / 2 - (dot(star.dir, up) / z) * f
    if (x < -2 || x > width + 2 || y < -2 || y > height + 2) continue
    out.push({ x, y, star })
  }
  return out
}

/** canvas に星を描く（CSS px の座標。dpr は、canvas の画素数の倍率） */
export function drawStars(canvas: HTMLCanvasElement, points: StarPoint[], dpr: number): void {
  const g = canvas.getContext('2d')
  if (!g) return
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr)
  for (const { x, y, star } of points) {
    g.fillStyle = `rgba(${star.color},${star.a.toFixed(2)})`
    g.beginPath()
    g.arc(x, y, star.r, 0, Math.PI * 2)
    g.fill()
  }
}
