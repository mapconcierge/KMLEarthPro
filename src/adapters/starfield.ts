/**
 * 星空の背景画像（静的）。MapLibre の canvas は地球の外側が透明なので、その後ろの要素の背景（黒 #000000）に、
 * 星を散らした画像を敷く。canvas に 1 回描いて data: URL にするだけで、描画中の負荷は無い（地図の描画には関与しない）。
 * 乱数は固定の種で決める（毎回同じ星空）。タイルとして繰り返す
 */
export const STAR_TILE_PX = 1024
export const STAR_COUNT = 320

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

export interface Star {
  x: number
  y: number
  /** 半径（px） */
  r: number
  /** 明るさ（0..1） */
  a: number
  /** 色味（淡い青〜白〜淡い黄） */
  color: string
}

/** 星の位置・大きさ・明るさ（種が同じなら同じ）。小さく暗い星が多く、明るい星は少ない */
export function makeStars(count = STAR_COUNT, size = STAR_TILE_PX, seed = 20261209): Star[] {
  const rnd = seededRandom(seed)
  const tints = ['255,255,255', '200,220,255', '255,244,214']
  return Array.from({ length: count }, () => {
    const m = rnd() ** 3 // 0 に偏らせる（明るい星は少ない）
    return { x: rnd() * size, y: rnd() * size, r: 0.35 + m * 1.1, a: 0.25 + m * 0.75, color: tints[Math.floor(rnd() * tints.length)] }
  })
}

/** 星空のタイル画像（透明な背景に星）の data: URL。canvas が使えない環境では null */
export function starfieldDataUrl(): string | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = STAR_TILE_PX
  const g = canvas.getContext('2d')
  if (!g) return null
  for (const s of makeStars()) {
    g.fillStyle = `rgba(${s.color},${s.a.toFixed(2)})`
    g.beginPath()
    g.arc(s.x, s.y, s.r, 0, Math.PI * 2)
    g.fill()
  }
  return canvas.toDataURL('image/png')
}
