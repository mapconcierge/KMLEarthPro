// 吹き出しの HTML を作る。BalloonStyle の text があればその $[...] を置き換え、無ければ名前・説明（説明が無ければ
// ExtendedData の表）・時刻を並べる。返す HTML は浄化済み
import { extendedData, featureTime, keptText, type DataField, type FeatureTime } from './feature-data'
import { expandBalloonText, sanitizeHtml } from './sanitize'
import { resolveStyle } from './style'
import type { Feature, KmlDocument } from './types'
import { t } from '../i18n'

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export const timeText = (time: FeatureTime) => time.when ?? t('{0} 〜 {1}', time.begin, time.end).trim()

const dataTable = (fields: DataField[]) =>
  fields.length ? `<table><tbody>${fields.map((d) => `<tr><th>${d.displayName ?? escapeHtml(d.name)}</th><td>${d.value}</td></tr>`).join('')}</tbody></table>` : ''

/** $[名前] で引く値 */
function variables(doc: KmlDocument, f: Feature, fields: DataField[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const d of fields) {
    out[d.key] = d.value
    out[`${d.key}/displayName`] = d.displayName ?? escapeHtml(d.name)
  }
  return Object.assign(out, {
    name: escapeHtml(f.name ?? ''),
    description: f.description ?? '',
    id: escapeHtml(f.id ?? ''),
    address: escapeHtml(keptText(doc, f, 'address') ?? ''),
    Snippet: keptText(doc, f, 'Snippet', 'snippet') ?? '',
  })
}

export interface Balloon {
  html: string
  /** タグの無い本文は、改行を保って表示する */
  plain: boolean
}

export function balloonContent(doc: KmlDocument, f: Feature): Balloon | null {
  const name = f.name ?? ''
  const desc = f.description ?? ''
  const template = resolveStyle(doc, f)?.balloon?.text
  const fields = extendedData(doc, f)
  const time = featureTime(doc, f)
  // フォルダなどは、説明・BalloonStyle・データがある時だけ出す（ツリーで選んだだけでは出さない）
  if (f.kind !== 'Placemark' && !desc && !template && !fields.length && !time) return null
  if (!name && !desc && !template && !fields.length && !time) return null
  const html = template
    ? expandBalloonText(template, variables(doc, f, fields))
    : `${name ? `<h3>${escapeHtml(name)}</h3>` : ''}${desc || dataTable(fields)}${time ? t('<p class="kml-time">時刻: {0}</p>', escapeHtml(timeText(time))) : ''}`
  return { html: sanitizeHtml(html), plain: !/<[a-z][\s\S]*>/i.test(template ?? desc) }
}
