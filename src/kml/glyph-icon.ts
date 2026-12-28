// 記号アイコンセット（Maki・Temaki。どちらも CC0-1.0）のアイコンを、目印の IconStyle の画像（PNG の data: URI）にする。
// IconStyle の画像はラスターが前提（3 エンジンとも SVG は安定して描けない）なので、標準プリセットと同じく Canvas で描く。
// 白い円（濃い灰色の縁）の中央に濃い灰色のグリフ。IconStyle.color の乗算で、円の色を変えられる（グリフは濃い色のまま読める）。

import { t } from '../i18n'

export type GlyphSet = 'maki' | 'temaki'

const SIZE = 128
const GLYPH_RATIO = 0.56
const PLACEHOLDER_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/** data: URI のメディアタイプに埋め込む、どのアイコンかの印（`;glyph=maki.restaurant`）。プロパティを開き直したときに、選択状態を戻せる */
export const glyphTag = (set: GlyphSet, name: string): string => `glyph=${set}.${name}`

const NAME = /^[A-Za-z0-9_-]+$/

/** アイコンの画像（data: URI）から、どのアイコンか。Maki・Temaki のものでなければ null */
export function parseGlyphHref(href: string | undefined): { set: GlyphSet; name: string } | null {
  const m = href ? /^data:image\/png;glyph=(maki|temaki)\.([A-Za-z0-9_-]+);base64,/.exec(href) : null
  return m ? { set: m[1] as GlyphSet, name: m[2] } : null
}

/** アイコンの viewBox（幅, 高さ。原点は 0）。正方形なら、一辺の数値でもよい */
export type GlyphViewBox = number | [number, number]

/**
 * グリフを、円の中央に、長い辺が size × ratio になるよう収める変換（拡大率と、左上のずれ）。
 * viewBox はアイコンごとに違う（Temaki は 15×15 が 485 個、50×50 が 65 個、22×48 など縦長のものもある）ので、必ずアイコンの viewBox で求める。
 * 正方形でないものも、縦横比を保って、中央に置く
 */
export function glyphTransform(viewBox: GlyphViewBox, size = SIZE, ratio = GLYPH_RATIO): { scale: number; dx: number; dy: number } {
  const [w, h] = typeof viewBox === 'number' ? [viewBox, viewBox] : viewBox
  const scale = (size * ratio) / Math.max(w, h)
  return { scale, dx: (size - w * scale) / 2, dy: (size - h * scale) / 2 }
}

/** グリフを、画像（PNG の data: URI）にする。paths は SVG の path の d、viewBox はそのアイコンの viewBox。Canvas が使えない環境では、1×1 の PNG */
export function glyphHref(set: GlyphSet, name: string, paths: string[], viewBox: GlyphViewBox): string {
  if (!NAME.test(name)) throw new Error(t('アイコン名が不正です: {0}', name))
  const prefix = `data:image/png;${glyphTag(set, name)};base64,`
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  const g = canvas?.getContext('2d') ?? null
  if (!canvas || !g || typeof Path2D === 'undefined') return prefix + PLACEHOLDER_PNG
  canvas.width = canvas.height = SIZE
  g.fillStyle = '#ffffff'
  g.strokeStyle = '#3a3a3a'
  g.lineWidth = 5
  g.beginPath()
  g.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 4, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  const { scale, dx, dy } = glyphTransform(viewBox)
  g.save()
  g.translate(dx, dy)
  g.scale(scale, scale)
  g.fillStyle = '#262626'
  for (const d of paths) g.fill(new Path2D(d))
  g.restore()
  return canvas.toDataURL('image/png').replace('data:image/png;base64,', prefix)
}
