// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { googleCategoryOf, googleIconHotSpot, googleIconUrl, GOOGLE_ICON_CATEGORIES, isGoogleIcon } from '../src/kml/google-icons'
import { GOOGLE_ICON_BASE } from '../src/kml/google-icons.data'
import { DEFAULT_STYLE_SPEC, specFromStyle, styleFromSpec } from '../src/kml/placemark-style'

describe('Google互換のアイコン一覧（CSV から生成）', () => {
  const all = GOOGLE_ICON_CATEGORIES.flatMap((c) => c.icons.map(([label, path]) => ({ category: c.name, label, path })))
  it('すべてのアイコン（464 個・16 カテゴリ。取得できない 1 個〈track.png〉は除く）が入っていて、URL は重複しない', () => {
    expect(GOOGLE_ICON_CATEGORIES).toHaveLength(16)
    expect(all).toHaveLength(464)
    expect(new Set(all.map((a) => a.path)).size).toBe(464)
    expect(all.some((a) => a.path === 'kml/shapes/track.png')).toBe(false) // 404（CSV の HTTP ステータスが failed）の画像は入れない
    expect(GOOGLE_ICON_BASE).toBe('https://maps.google.com/mapfiles/')
    for (const a of all) expect(a.path).toMatch(/^[\w./-]+\.png$/)
  })
  it('カテゴリの個数（CSV の集計と一致）', () => {
    const n = Object.fromEntries(GOOGLE_ICON_CATEGORIES.map((c) => [c.name, c.icons.length]))
    expect(n['アルファベット付きマーカー（色違い）']).toBe(208)
    expect(n['KML パドル（色別・記号）']).toBe(45)
    expect(n['KML プッシュピン']).toBe(8)
    expect(n['標準ピン（ドット付き）']).toBe(8)
    expect(n['KML シェイプ（交通・乗り物）']).toBe(9)
    expect(n['KML シェイプ（追加）']).toBe(75)
  })
  it('URL と、href から種類・カテゴリを引ける', () => {
    expect(googleIconUrl('ms/micons/blue-dot.png')).toBe('https://maps.google.com/mapfiles/ms/micons/blue-dot.png')
    expect(isGoogleIcon('https://maps.google.com/mapfiles/ms/micons/blue-dot.png')).toBe(true)
    expect(isGoogleIcon('https://example.com/a.png')).toBe(false)
    expect(isGoogleIcon(undefined)).toBe(false)
    expect(googleCategoryOf('https://maps.google.com/mapfiles/ms/micons/blue-dot.png')).toBe('標準ピン（ドット付き）')
    expect(googleCategoryOf('https://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png')).toBe('KML プッシュピン')
    expect(googleCategoryOf('https://maps.google.com/mapfiles/unknown.png')).toBeUndefined()
  })
  it('ホットスポット: プッシュピンは針の先、パドルは下端中央、形は中心、そのほかのピンは下端中央（Google Earth の設定）', () => {
    const base = 'https://maps.google.com/mapfiles/'
    expect(googleIconHotSpot(`${base}kml/pushpin/ylw-pushpin.png`)).toEqual({ x: 20 / 64, y: 2 / 64, xunits: 'fraction', yunits: 'fraction' })
    expect(googleIconHotSpot(`${base}kml/paddle/red-circle.png`)).toEqual({ x: 0.5, y: 1 / 64, xunits: 'fraction', yunits: 'fraction' })
    expect(googleIconHotSpot(`${base}kml/shapes/placemark_circle.png`)).toBeUndefined()
    expect(googleIconHotSpot(`${base}ms/micons/blue-dot.png`)).toEqual({ x: 0.5, y: 0, xunits: 'fraction', yunits: 'fraction' })
    expect(googleIconHotSpot(`${base}markerA.png`)).toEqual({ x: 0.5, y: 0, xunits: 'fraction', yunits: 'fraction' })
  })
  it('スタイル: Google のアイコンを選ぶと href と、そのホットスポットが Style に入り、読み戻せる', () => {
    const href = googleIconUrl('kml/paddle/red-circle.png')
    const st = styleFromSpec({ ...DEFAULT_STYLE_SPEC(), iconHref: href, iconColor: '#ffffff', iconScale: 1 })
    expect(st.icon).toMatchObject({ href, scale: 1, color: { hex: '#ffffff', opacity: 1 }, hotSpot: { x: 0.5, y: 1 / 64 } })
    expect(specFromStyle(st)?.iconHref).toBe(href)
  })
})
