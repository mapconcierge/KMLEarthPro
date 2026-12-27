import type { Feature, KmlDocument, Style } from './types'

/** Feature の styleUrl / インライン Style を解決する（StyleMap は normal 側）。外部 URL は未対応 */
export function resolveStyle(doc: KmlDocument, f: Feature): Style | undefined {
  if (f.style) return f.style
  if (!f.styleUrl?.startsWith('#')) return undefined
  const id = f.styleUrl.slice(1)
  const sm = doc.styleMaps[id]
  if (sm) {
    const n = sm.pairs.normal
    if (typeof n !== 'string') return n
    return n.startsWith('#') ? doc.styles[n.slice(1)] : undefined
  }
  return doc.styles[id]
}

/**
 * IconStyle の href を、描画に使える URL へ解決する。
 * - http(s) / data / blob はそのまま
 * - それ以外は KMZ 同梱リソース（相対パス）として resources から引く
 * 解決できなければ undefined（呼び出し側は円で代用する）
 */
export function resolveIconHref(
  href: string | undefined,
  resources: Record<string, string> | undefined,
  baseUrl?: string,
): string | undefined {
  if (!href) return undefined
  if (/^(https?:|data:|blob:)/i.test(href)) return href
  // URL から取得した KML（NetworkLink の先など）の相対パスは、その KML の URL を基準に解決する。
  // 同梱ファイル（KMZ）に在るものを優先する
  const viaBase = (): string | undefined => {
    if (!baseUrl) return undefined
    try {
      return new URL(href, baseUrl).href
    } catch {
      return undefined
    }
  }
  if (!resources) return viaBase()
  const key = resourceKey(href, resources)
  return key === undefined ? viaBase() : resources[key]
}

/** href が指す同梱リソースの名前（`./`・% エンコード・NFD の違いを吸収する）。無ければ undefined */
export function resourceKey(href: string, resources: Record<string, unknown>): string | undefined {
  // 不正な % 列（"100%.png" など）は、そのままのパスとして扱う
  let path = href
  try {
    path = decodeURIComponent(href)
  } catch {
    /* そのまま */
  }
  const key = path.replace(/^\.\//, '').replace(/^\/+/, '')
  if (key in resources) return key
  // macOS は名前を NFD（濁点・半濁点を分解）で保存するので、KML の href（NFC）と文字列が違うことがある。正規化して照合する
  const nfc = key.normalize('NFC')
  return Object.keys(resources).find((name) => name.normalize('NFC') === nfc)
}

/** KML 既定のアイコン寸法（px）。scale=1 でこの大きさに描く */
export const KML_ICON_BASE_PX = 32

/**
 * https のページから http の画像を fetch すると混在コンテンツとして遮断される
 * （<img> はブラウザが https へ自動で引き上げるので表示できる）。MapLibre の loadImage は fetch なので、
 * ページが https のときは http の URL を https へ直してから取得する。http のページや他のスキームはそのまま
 */
export function upgradeInsecureUrl(href: string, pageProtocol: string | undefined): string {
  return pageProtocol === 'https:' && /^http:\/\//i.test(href) ? href.replace(/^http:/i, 'https:') : href
}
