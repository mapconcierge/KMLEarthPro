import { GOOGLE_ICON_BASE, GOOGLE_ICON_CATEGORIES } from './google-icons.data'
import type { HotSpot } from './types'

// 「Google互換」のアイコン: Google Earth・Google マップが使うサンプルアイコン一覧（sampledata/IconList/google_maps_icons_list.csv）。
// 画像は maps.google.com/mapfiles/ の外部の画像（CORS・CORP が許可されているので、本番の COEP の下でも、着色（乗算）もできる）。
// 一覧は scripts/gen-google-icons.mjs が CSV から作る（google-icons.data.ts）。

export { GOOGLE_ICON_CATEGORIES }

/** アイコン一覧の相対パスから、画像の URL */
export const googleIconUrl = (path: string): string => GOOGLE_ICON_BASE + path

/** Google 互換のアイコン（一覧の URL）か */
export function isGoogleIcon(href: string | undefined): boolean {
  return !!href && href.startsWith(GOOGLE_ICON_BASE)
}

/** 一覧のカテゴリ名（href が一覧にあれば、その属するカテゴリ） */
export function googleCategoryOf(href: string | undefined): string | undefined {
  if (!isGoogleIcon(href)) return undefined
  const path = href!.slice(GOOGLE_ICON_BASE.length)
  return GOOGLE_ICON_CATEGORIES.find((c) => c.icons.some(([, p]) => p === path))?.name
}

/**
 * アイコンのホットスポット（画像上の、座標に合わせる点）。Google Earth の同じアイコンの設定に合わせる（左・下からの割合）:
 * プッシュピンは針の先（左 20px・下 2px、64px 画像）、パドルは下端中央（32px・1px、64px 画像）、
 * 形（kml/shapes）は中心（KML の既定＝ undefined）、そのほかのピン（ms/micons・マーカー）は下端中央
 */
export function googleIconHotSpot(href: string): HotSpot | undefined {
  const path = href.slice(GOOGLE_ICON_BASE.length)
  if (path.startsWith('kml/pushpin/')) return { x: 20 / 64, y: 2 / 64, xunits: 'fraction', yunits: 'fraction' }
  if (path.startsWith('kml/paddle/')) return { x: 0.5, y: 1 / 64, xunits: 'fraction', yunits: 'fraction' }
  if (path.startsWith('kml/shapes/')) return undefined
  return { x: 0.5, y: 0, xunits: 'fraction', yunits: 'fraction' }
}
