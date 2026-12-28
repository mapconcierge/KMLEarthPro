// 中継サーバー（proxy/worker.js）を通した取得。相手のサーバーが CORS を許可していない、または http だけの
// KML は、ブラウザーから直接は読めないので、設定に中継サーバーがあれば、そこを通す

import { useSettings } from '../store/settingsStore'
import { resourceKey, upgradeInsecureUrl } from './style'

/** 直接の取得に失敗した接続先。次からは、初めから中継を通す */
const blocked = new Set<string>()

export const proxyBase = () => useSettings.getState().proxyUrl

/** url を中継サーバー経由にした URL */
export function viaProxy(url: string, base = proxyBase()): string {
  return `${base}${base.includes('?') ? '&' : '?'}url=${encodeURIComponent(url)}`
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

/**
 * まず直接取得し、ブラウザーに遮られたら（CORS・混在コンテンツ・証明書の不一致は TypeError）、中継サーバーを通して取り直す。
 * url は、書かれていたままの URL（https のページでの http → https への引き上げは、ここで行う）
 */
export async function fetchViaProxy(url: string, init: RequestInit): Promise<{ res: Response; proxied: boolean }> {
  const direct = upgradeInsecureUrl(url, globalThis.location?.protocol)
  const base = proxyBase()
  if (base && blocked.has(originOf(url))) return { res: await fetch(viaProxy(url, base), init), proxied: true }
  try {
    return { res: await fetch(direct, init), proxied: false }
  } catch (err) {
    if (!base || !(err instanceof TypeError)) throw err
    const res = await fetch(viaProxy(url, base), init)
    if (res.ok) blocked.add(originOf(url))
    return { res, proxied: true }
  }
}

/** アプリが同梱の画像に置き換える・直接読める配信元は、中継しない */
const DIRECT_HOSTS = new Set(['maps.google.com', 'maps.gstatic.com'])

/**
 * 中継して読んだ KML の、画像・音声・モデルの参照も、ブラウザーから直接は読めないので、中継の URL に直す
 * （同じ接続先のものと、http のもの）。直すものが無ければ null。NetworkLink の href は、取得の側で中継するので直さない
 */
export function proxyHrefs(kml: string, documentUrl: string, files: Record<string, unknown> = {}): string | null {
  const dom = new DOMParser().parseFromString(kml, 'application/xml')
  if (dom.getElementsByTagName('parsererror').length) return null
  let changed = false
  for (const el of Array.from(dom.getElementsByTagName('*'))) {
    if (el.localName !== 'href') continue
    const parent = el.parentElement
    const owner = parent?.localName
    const isAsset = owner === 'Icon' || owner === 'ItemIcon' || owner === 'SoundCue' || (owner === 'Link' && parent?.parentElement?.localName === 'Model')
    const href = el.textContent?.trim()
    if (!isAsset || !href || resourceKey(href, files) !== undefined) continue
    let url: URL
    try {
      url = new URL(href, documentUrl)
    } catch {
      continue
    }
    if (!/^https?:$/.test(url.protocol) || DIRECT_HOSTS.has(url.hostname)) continue
    if (url.origin !== originOf(documentUrl) && url.protocol !== 'http:') continue
    el.textContent = viaProxy(url.href)
    changed = true
  }
  return changed ? new XMLSerializer().serializeToString(dom) : null
}
