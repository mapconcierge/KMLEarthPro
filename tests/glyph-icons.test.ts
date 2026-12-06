// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { glyphHref, glyphTag, parseGlyphHref } from '../src/kml/glyph-icon'
import { ICONS as MAKI, VIEW_BOX as MAKI_BOX } from '../src/kml/glyph-icons/maki.data'
import { ICONS as TEMAKI, VIEW_BOX as TEMAKI_BOX } from '../src/kml/glyph-icons/temaki.data'
import { DEFAULT_STYLE_SPEC, iconHotSpot, specFromStyle, styleFromSpec } from '../src/kml/placemark-style'

describe('Maki・Temaki のデータ（パッケージから生成）', () => {
  it('Maki: 215 個・Temaki: 557 個。名前は重複せず、パスデータが空でない', () => {
    expect(MAKI).toHaveLength(215)
    expect(TEMAKI).toHaveLength(557)
    expect(MAKI_BOX).toBe(15)
    expect(TEMAKI_BOX).toBe(50)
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
  it('Temaki は、各アイコンにグループ（分類）があり、全体で 38 グループ', () => {
    for (const [name, , groups] of TEMAKI) expect(groups.length, name).toBeGreaterThan(0)
    expect(new Set(TEMAKI.flatMap(([, , g]) => g)).size).toBe(38)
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
