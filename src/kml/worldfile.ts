/**
 * ワールドファイル（.wld・.pgw・.jgw・.tfw・.gfw など）。画像の画素 (col, row) の座標系の座標は、
 *   x = a·col + b·row + c
 *   y = d·col + e·row + f
 * ファイルは 6 行で、A, D, B, E, C, F の順。(c, f) は、左上の画素の**中心**の座標。a は東向きの画素の大きさ、e は（北が上なので）通常は負
 */
export interface WorldParams {
  a: number
  d: number
  b: number
  e: number
  c: number
  f: number
}

/** ワールドファイルの本文を読む。6 つの数値が揃わない・A か E が 0 なら null */
export function parseWorldFile(text: string): WorldParams | null {
  const nums = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, 6)
    .map((l) => Number(l.split(/\s+/)[0]))
  if (nums.length < 6 || nums.some((n) => !Number.isFinite(n))) return null
  const [a, d, b, e, c, f] = nums
  if (a === 0 || e === 0) return null
  return { a, d, b, e, c, f }
}

/** 画素 (col, row) の座標（画素の中心が整数） */
export const worldPoint = (p: WorldParams, col: number, row: number): [number, number] => [p.a * col + p.b * row + p.c, p.d * col + p.e * row + p.f]

/** 画像の 4 隅（左上・右上・右下・左下）の座標。(c, f) は画素の中心なので、角は 0.5 画素外側 */
export function worldFileCorners(p: WorldParams, width: number, height: number): [number, number][] {
  return [worldPoint(p, -0.5, -0.5), worldPoint(p, width - 0.5, -0.5), worldPoint(p, width - 0.5, height - 0.5), worldPoint(p, -0.5, height - 0.5)]
}

/** 画素の大きさ（x 方向・y 方向。回転を含む長さ） */
export const pixelSizes = (p: WorldParams): [number, number] => [Math.hypot(p.a, p.d), Math.hypot(p.b, p.e)]

// ---- 選んだファイルの仕分け ----

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'tif', 'tiff'])
const WORLD_EXT = new Set(['wld', 'pgw', 'pngw', 'jgw', 'jpgw', 'jpegw', 'gfw', 'gifw', 'tfw', 'tifw', 'tiffw', 'wpw', 'webpw'])
/** 画像の拡張子 → その画像のワールドファイルの拡張子（共通の wld も使える） */
const WORLD_FOR: Record<string, string[]> = {
  png: ['pgw', 'pngw'],
  jpg: ['jgw', 'jpgw', 'jpegw'],
  jpeg: ['jgw', 'jpgw', 'jpegw'],
  gif: ['gfw', 'gifw'],
  tif: ['tfw', 'tifw', 'tiffw'],
  tiff: ['tfw', 'tifw', 'tiffw'],
  webp: ['wpw', 'webpw'],
}

const splitName = (name: string): { stem: string; ext: string } => {
  const base = name.replace(/^.*[\\/]/, '')
  const m = /^(.*)\.([^./]+)$/.exec(base)
  return m ? { stem: m[1], ext: m[2].toLowerCase() } : { stem: base, ext: '' }
}

export const isWorldFileName = (name: string): boolean => WORLD_EXT.has(splitName(name).ext)
export const isPrjName = (name: string): boolean => splitName(name).ext === 'prj'
export const isImageName = (name: string): boolean => IMAGE_EXT.has(splitName(name).ext)
export const isTiffName = (name: string): boolean => ['tif', 'tiff'].includes(splitName(name).ext)

export interface Sorted<T> {
  image: T | null
  world: T | null
  prj: T | null
  /** 使わなかったファイル（画像が複数・余分なワールドファイル・対応しない種類） */
  unused: T[]
}

/**
 * まとめて選んだファイルを、画像・ワールドファイル・.prj に仕分ける。画像が複数なら最初の 1 枚。
 * ワールドファイル・.prj は、画像と同じ名前（拡張子を除く）のものを優先し、無ければ、拡張子が画像に合うもの・残った 1 つ。
 * `imageName`: すでに選んだ画像がある場合（あとからワールドファイルだけを追加するとき）の、その画像の名前
 */
export function sortFiles<T extends { name: string }>(files: readonly T[], imageName?: string): Sorted<T> {
  const image = files.find((f) => isImageName(f.name)) ?? null
  const refName = image?.name ?? imageName ?? ''
  const ref = splitName(refName)
  const pick = (cands: readonly T[], fits: (f: T) => boolean): T | null => {
    const same = cands.filter((f) => splitName(f.name).stem === ref.stem)
    return same.find(fits) ?? same[0] ?? cands.find(fits) ?? cands[0] ?? null
  }
  const worlds = files.filter((f) => isWorldFileName(f.name))
  const prjs = files.filter((f) => isPrjName(f.name))
  const fitting = WORLD_FOR[ref.ext] ?? []
  const world = pick(worlds, (f) => {
    const ext = splitName(f.name).ext
    return ext === 'wld' || fitting.includes(ext)
  })
  const prj = pick(prjs, () => true)
  const used = new Set<T>([image, world, prj].filter((f): f is T => !!f))
  return { image, world, prj, unused: files.filter((f) => !used.has(f)) }
}
