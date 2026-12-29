// KML の <Update>（Change・Create・Delete）の適用。XML の上で適用して、呼ぶ側が parseKml で読み直すので、
// どの要素の変更にも同じ処理で対応できる。NetworkLinkControl の Update と、ツアーの gx:AnimatedUpdate が使う

import { GX, writeXml, type Namespaces } from './xml-extra'
import { t } from '../i18n'

const KML_NS = 'http://www.opengis.net/kml/2.2'

const children = (el: Element, name?: string) => Array.from(el.children).filter((c) => !name || c.localName === name)
const textOf = (el: Element, name: string) => children(el, name)[0]?.textContent?.trim() ?? ''

function parseXml(xml: string): Document | null {
  const dom = new DOMParser().parseFromString(xml, 'application/xml')
  return dom.getElementsByTagName('parsererror').length ? null : dom
}

/** <Update> の targetHref 以外の中身（Create・Delete・Change）を、XML の文字にする。使う接頭辞は ns に記録する */
export function changesOf(update: Element | undefined, ns: Namespaces): string {
  return update
    ? Array.from(update.children)
        .filter((c) => c.localName !== 'targetHref')
        .map((c) => writeXml(c, ns))
        .join('\n')
    : ''
}

export interface LinkControl {
  cookie?: string
  /** 秒 */
  minRefreshPeriod?: number
  /** dateTime の文字列 */
  expires?: string
  updates: { targetHref: string; changes: string }[]
  namespaces: Namespaces
}

/** 取得した文書の <NetworkLinkControl>（無ければ null） */
export function readLinkControl(kml: string): LinkControl | null {
  if (!kml.includes('NetworkLinkControl')) return null
  const root = parseXml(kml)?.documentElement
  const el = root && children(root, 'NetworkLinkControl')[0]
  if (!el) return null
  const namespaces: Namespaces = {}
  const period = Number(textOf(el, 'minRefreshPeriod') || NaN)
  return {
    cookie: textOf(el, 'cookie') || undefined,
    minRefreshPeriod: Number.isFinite(period) && period > 0 ? period : undefined,
    expires: textOf(el, 'expires') || undefined,
    updates: children(el, 'Update').map((u) => ({ targetHref: textOf(u, 'targetHref'), changes: changesOf(u, namespaces) })),
    namespaces,
  }
}

/** 同じ場所にどれか 1 つだけ置ける要素（差し替えるときは、ほかを外す） */
const EXCLUSIVE = [
  ['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Model'],
  ['LookAt', 'Camera'],
  ['TimeStamp', 'TimeSpan'],
  ['LatLonBox', 'LatLonQuad'],
  ['altitudeMode'],
]
/** 中身を合わせず、丸ごと置き換える要素 */
const WHOLE = new Set(['description', 'MultiGeometry'])

/** 子要素を対応させるキー。名前の同じ要素が複数ありうるものは、name・key でも区別する */
function keyOf(el: Element): string {
  if (el.localName === 'Data' || el.localName === 'SimpleData') return `${el.localName}:${el.getAttribute('name')}`
  if (el.localName === 'Pair') return `Pair:${textOf(el, 'key')}`
  if (el.localName === 'SchemaData') return `SchemaData:${el.getAttribute('schemaUrl')}`
  // gx:altitudeMode と altitudeMode は、同じ指定の場所
  return el.localName
}

/** change の子要素を、target に反映する。指定のない子要素は残す。複合の子要素は、中身を再帰的に反映する */
function merge(target: Element, change: Element): void {
  const doc = target.ownerDocument
  const groups = new Map<string, Element[]>()
  for (const c of children(change)) groups.set(keyOf(c), [...(groups.get(keyOf(c)) ?? []), c])
  for (const [key, group] of groups) {
    const found = children(target).filter((c) => keyOf(c) === key)
    const [first] = group
    if (group.length === 1 && found.length === 1 && first.children.length && found[0].children.length && !WHOLE.has(first.localName)) {
      for (const a of Array.from(first.attributes)) if (a.name !== 'targetId' && !a.name.startsWith('xmlns')) found[0].setAttribute(a.name, a.value)
      merge(found[0], first)
      continue
    }
    const added = group.map((g) => doc.importNode(g, true))
    const others = EXCLUSIVE.find((x) => x.includes(first.localName))
    const replaced = others ? children(target).filter((c) => others.includes(c.localName)) : found
    if (replaced.length) replaced[0].before(...added)
    else target.append(...added)
    for (const r of replaced) r.remove()
  }
}

const CONTAINERS = ['Document', 'Folder', 'MultiGeometry']

export interface UpdateResult {
  /** 適用後の KML。何も適用できなければ、元のまま */
  kml: string
  /** 適用できた項目の数 */
  applied: number
  /** 適用できなかった項目 */
  issues: string[]
}

/** changes（<Update> の targetHref 以外の中身）を、kml に適用する */
export function applyUpdate(kml: string, changes: string, namespaces: Namespaces = {}): UpdateResult {
  const issues: string[] = []
  let applied = 0
  const dom = parseXml(kml)
  const declarations = Object.entries({ gx: GX, ...namespaces }).map(([p, uri]) => ` xmlns:${p}="${uri.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('')
  const update = parseXml(`<Update xmlns="${KML_NS}"${declarations}>${changes}</Update>`)
  if (!dom || !update) return { kml, applied, issues: [t('<Update> を XML として読めません')] }

  const ids = new Map<string, Element[]>()
  const index = (el: Element) => {
    for (const e of [el, ...Array.from(el.getElementsByTagName('*'))]) {
      const id = e.getAttribute('id')
      if (id) ids.set(id, [...(ids.get(id) ?? []), e])
    }
  }
  index(dom.documentElement)
  const connected = (id: string) => (ids.get(id) ?? []).filter((e) => dom.documentElement.contains(e))

  /** obj の targetId の指す、同じ種類の要素。見つからなければ issues に書いて null */
  const targetOf = (obj: Element, op: string): Element | null => {
    const id = obj.getAttribute('targetId')
    const found = id ? connected(id) : []
    const reason = !id ? t('targetId がありません') : found.length === 0 ? t('targetId="{0}" が見つかりません', id) : found.length > 1 ? t('targetId="{0}" が重複しています', id) : found[0].localName !== obj.localName ? t('targetId="{0}" の要素の種類が違います', id) : ''
    if (!reason) return found[0]
    issues.push(`${op} <${obj.localName}>: ${reason}`)
    return null
  }

  for (const op of children(update.documentElement)) {
    for (const obj of children(op)) {
      if (op.localName === 'Change') {
        const target = targetOf(obj, 'Change')
        if (!target) continue
        merge(target, obj)
        // Change で足した要素も、同じ Update の続きで targetId に指せるようにする
        for (const e of Array.from(target.getElementsByTagName('*'))) {
          const id = e.getAttribute('id')
          if (id && !ids.get(id)?.includes(e)) ids.set(id, [...(ids.get(id) ?? []), e])
        }
        applied++
      } else if (op.localName === 'Create') {
        if (!CONTAINERS.includes(obj.localName)) {
          issues.push(`Create <${obj.localName}>: ${t('追加先にできない要素です')}`)
          continue
        }
        const target = targetOf(obj, 'Create')
        if (!target) continue
        for (const c of children(obj)) {
          const id = c.getAttribute('id')
          if (id && connected(id).length) {
            issues.push(`Create <${c.localName}>: ${t('id="{0}" の要素は、すでにあります', id)}`)
            continue
          }
          const added = dom.importNode(c, true)
          target.append(added)
          index(added)
          applied++
        }
      } else if (op.localName === 'Delete') {
        const target = targetOf(obj, 'Delete')
        if (!target) continue
        if (target.parentElement === dom.documentElement) {
          issues.push(`Delete <${obj.localName}>: ${t('文書の根は削除できません')}`)
          continue
        }
        target.remove()
        applied++
      }
    }
  }
  return { kml: applied ? new XMLSerializer().serializeToString(dom) : kml, applied, issues }
}
