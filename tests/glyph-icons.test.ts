// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { glyphHref, glyphTag, glyphTransform, parseGlyphHref } from '../src/kml/glyph-icon'
import { ICONS as MAKI, VIEW_BOX as MAKI_BOX } from '../src/kml/glyph-icons/maki.data'
import { ICONS as TEMAKI, VIEW_BOX as TEMAKI_BOX } from '../src/kml/glyph-icons/temaki.data'
import { DEFAULT_STYLE_SPEC, iconHotSpot, specFromStyle, styleFromSpec } from '../src/kml/placemark-style'

describe('Maki・Temaki のデータ（パッケージから生成）', () => {
  it('Maki: 215 個・Temaki: 557 個。名前は重複せず、パスデータが空でない', () => {
    expect(MAKI).toHaveLength(215)
    expect(TEMAKI).toHaveLength(557)
    expect(MAKI_BOX).toBe(15)
    expect(TEMAKI_BOX).toBe(15) // 一番多い viewBox。違うアイコンだけ、データに viewBox を持つ
    for (const [icons, label] of [[MAKI, 'maki'], [TEMAKI, 'temaki']] as const) {
      expect(new Set(icons.map(([n]) => n)).size, label).toBe(icons.length)
      for (const [name, paths] of icons) {
        expect(name, label).toMatch(/^[A-Za-z0-9_-]+$/)
        expect(paths.length, name).toBeGreaterThan(0)
        for (const d of paths) expect(d, name).toMatch(/^[Mm]/)
      }
    }
    expect(MAKI.some(([n]) => n === 'restaurant')).toBe(true)
  })
  it('Temaki の viewBox はアイコンごとに違う（15×15 が 485 個・50×50 が 65 個・縦長の 22×48 など）。違うものだけがデータに持つ', () => {
    const vb = (name: string) => TEMAKI.find(([n]) => n === name)?.[3] ?? [TEMAKI_BOX, TEMAKI_BOX]
    expect(vb('kerb-flush')).toEqual([15, 15])
    expect(vb('tennis')).toEqual([50, 50])
    expect(vb('abseiling')).toEqual([50, 50]) // パスの座標が 50 のスケールのもの（15 で描くと、はみ出す）
    expect(vb('cloth')).toEqual([100, 100])
    expect(vb('latrine')).toEqual([22, 48])
    expect(vb('water_bottle')).toEqual([20, 48])
    const overrides = TEMAKI.filter(([, , , v]) => v)
    expect(overrides).toHaveLength(72)
    expect(TEMAKI.length - overrides.length).toBe(485)
    // Maki は全部 15×15（上書きなし）
    expect(MAKI.filter(([, , v]) => v)).toHaveLength(0)
  })
  it('Temaki は、各アイコンにグループ（分類）があり、全体で 38 グループ', () => {
    for (const [name, , groups] of TEMAKI) expect(groups.length, name).toBeGreaterThan(0)
    expect(new Set(TEMAKI.flatMap(([, , g]) => g)).size).toBe(38)
  })
})

describe('glyphTransform（円の中央へ、アイコンの viewBox で収める）', () => {
  it('どの viewBox でも、長い辺が 128×0.56 になり、中央に置かれる（15 のアイコンが、50 で描かれて左上に小さくならない）', () => {
    const target = 128 * 0.56
    for (const vb of [15, 50, 100, [22, 48], [20, 48], [48, 47.99975]] as const) {
      const [w, h] = typeof vb === 'number' ? [vb, vb] : vb
      const t = glyphTransform(vb)
      expect(Math.max(w, h) * t.scale).toBeCloseTo(target, 6)
      expect(t.dx + (w * t.scale) / 2).toBeCloseTo(64, 6) // 横の中心
      expect(t.dy + (h * t.scale) / 2).toBeCloseTo(64, 6) // 縦の中心
    }
    // 15×15 のグリフは 50 のスケールの 3.33 倍で描く（以前は 50 固定で、30% の大きさに縮んで左上に寄っていた）
    expect(glyphTransform(15).scale / glyphTransform(50).scale).toBeCloseTo(50 / 15, 6)
    expect(glyphTransform(15).dx).toBeGreaterThan(0)
  })
})

describe('グリフのアイコン画像（data: URI）', () => {
  it('どのアイコンかが、メディアタイプのパラメーターに入り、解析で戻る', () => {
    const href = glyphHref('maki', 'restaurant', ['M0 0h15v15z'], 15)
    expect(href).toMatch(/^data:image\/png;glyph=maki\.restaurant;base64,/)
    expect(parseGlyphHref(href)).toEqual({ set: 'maki', name: 'restaurant' })
    expect(parseGlyphHref(glyphHref('temaki', 'a_b-c1', ['M0 0z'], 50))).toEqual({ set: 'temaki', name: 'a_b-c1' })
    expect(parseGlyphHref(glyphHref('maki', 'bank-JP', ['M0 0z'], 15))).toEqual({ set: 'maki', name: 'bank-JP' }) // Maki には大文字を含む名前がある
    expect(glyphTag('temaki', 'x')).toBe('glyph=temaki.x')
  })
  it('Maki・Temaki の画像でなければ null。不正な名前は拒否', () => {
    expect(parseGlyphHref('data:image/png;base64,AAAA')).toBeNull()
    expect(parseGlyphHref('https://maps.google.com/mapfiles/ms/micons/blue-dot.png')).toBeNull()
    expect(parseGlyphHref('data:image/png;glyph=other.x;base64,AA')).toBeNull()
    expect(parseGlyphHref(undefined)).toBeNull()
    expect(() => glyphHref('maki', 'Bad Name', ['M0 0z'], 15)).toThrow()
    expect(() => glyphHref('maki', '../x', ['M0 0z'], 15)).toThrow()
  })
  it('スタイル: ホットスポットは画像の中心（なし）。Style に入り、読み戻せる', () => {
    const href = glyphHref('maki', 'cafe', ['M0 0z'], 15)
    expect(iconHotSpot(href)).toBeUndefined()
    const st = styleFromSpec({ ...DEFAULT_STYLE_SPEC(), iconHref: href })
    expect(st.icon?.hotSpot).toBeUndefined()
    expect(specFromStyle(st)?.iconHref).toBe(href)
  })
})
