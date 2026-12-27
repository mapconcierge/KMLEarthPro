// 保存のために残している要素（ExtendedData・Schema・TimeStamp・TimeSpan・Snippet・address）を、表示用に読む。
// 値は外部ファイル由来なので、表示の前に必ず sanitize.ts を通す
import { childrenOf, type Feature, type KmlDocument } from './types'
import type { Namespaces, RawXml } from './xml-extra'

export interface DataField {
  /** $[...] で引く名前（Data は name、SchemaData は Schema名/項目名） */
  key: string
  name: string
  displayName?: string
  value: string
  /** 元の XML の形（同じ項目を、ほかの地物に足すときに使う） */
  source: DataSource
  /** 値が中に要素を持つ（文字として書き換えると構造が失われるので、編集しない） */
  structured: boolean
}

export type DataSource =
  | { type: 'data' }
  | { type: 'schema'; url: string; name: string }
  | { type: 'extension'; uri: string; prefix: string | null; localName: string }

export interface FeatureTime {
  when?: string
  begin?: string
  end?: string
}

/** 断片を、名前空間を宣言した根で包んで読む。読めなければ undefined */
export function parseFragment(raw: RawXml, ns: Namespaces | undefined): Element | undefined {
  const decl = Object.entries(ns ?? {}).map(([p, uri]) => ` xmlns:${p}="${uri.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('')
  const dom = new DOMParser().parseFromString(`<r xmlns="http://www.opengis.net/kml/2.2"${decl}>${raw.xml}</r>`, 'application/xml')
  if (dom.getElementsByTagName('parsererror').length) return undefined
  return dom.documentElement.firstElementChild ?? undefined
}

const fragment = (f: Feature, names: string[], ns: Namespaces | undefined) => {
  const raw = f.keep?.x?.find((x) => names.includes(x.n))
  return raw && parseFragment(raw, ns)
}
const child = (el: Element | undefined, name: string) => (el ? Array.from(el.children).find((c) => c.localName === name) : undefined)
const textOf = (el: Element | undefined) => el?.textContent?.trim() || undefined

interface SchemaInfo {
  name: string
  fields: Record<string, string | undefined>
}

const schemaCache = new WeakMap<KmlDocument, Map<string, SchemaInfo>>()

/** 文書中の Schema（id → 名前と、項目の表示名）。文書は書き換えずに作り直すので、文書ごとに 1 回だけ読む */
function schemas(doc: KmlDocument): Map<string, SchemaInfo> {
  let found = schemaCache.get(doc)
  if (!found) schemaCache.set(doc, (found = readSchemas(doc)))
  return found
}

function readSchemas(doc: KmlDocument): Map<string, SchemaInfo> {
  const out = new Map<string, SchemaInfo>()
  const walk = (f: Feature) => {
    for (const raw of f.keep?.x ?? []) {
      if (raw.n !== 'Schema') continue
      const el = parseFragment(raw, doc.namespaces)
      const id = el?.getAttribute('id')
      if (!el || !id) continue
      const fields = Object.fromEntries(Array.from(el.children).filter((c) => c.localName === 'SimpleField').map((c) => [c.getAttribute('name') ?? '', textOf(child(c, 'displayName'))]))
      out.set(id, { name: el.getAttribute('name') ?? id, fields })
    }
    childrenOf(f).forEach(walk)
  }
  walk(doc.root)
  return out
}

/** 地物の ExtendedData の項目（Data・SchemaData・別の名前空間の要素）。文書の順 */
export function extendedData(doc: KmlDocument, f: Feature): DataField[] {
  const el = fragment(f, ['ExtendedData'], doc.namespaces)
  if (!el) return []
  const out: DataField[] = []
  for (const c of Array.from(el.children)) {
    if (c.localName === 'Data') {
      const name = c.getAttribute('name') ?? ''
      out.push({ key: name, name, displayName: textOf(child(c, 'displayName')), value: textOf(child(c, 'value')) ?? '', source: { type: 'data' }, structured: !!child(c, 'value')?.children.length })
    } else if (c.localName === 'SchemaData') {
      const url = c.getAttribute('schemaUrl') ?? ''
      const id = url.slice(url.indexOf('#') + 1)
      const schema = schemas(doc).get(id)
      for (const d of Array.from(c.children)) {
        if (d.localName !== 'SimpleData') continue
        const name = d.getAttribute('name') ?? ''
        out.push({ key: `${schema?.name ?? id}/${name}`, name, displayName: schema?.fields[name], value: textOf(d) ?? '', source: { type: 'schema', url, name }, structured: d.children.length > 0 })
      }
    } else if (c.namespaceURI !== el.namespaceURI) {
      // 別の名前空間の要素。接頭辞を使わず、要素の xmlns で宣言していることもある
      out.push({ key: c.prefix ? `${c.prefix}:${c.localName}` : c.localName, name: c.localName, value: textOf(c) ?? '', source: { type: 'extension', uri: c.namespaceURI ?? '', prefix: c.prefix, localName: c.localName }, structured: c.children.length > 0 })
    }
  }
  return out
}

/** 地物自身の TimeStamp・TimeSpan（gx: も） */
export function featureTime(doc: KmlDocument, f: Feature): FeatureTime | undefined {
  const stamp = fragment(f, ['TimeStamp', 'gx:TimeStamp'], doc.namespaces)
  if (stamp) {
    const when = textOf(child(stamp, 'when'))
    return when ? { when } : undefined
  }
  const span = fragment(f, ['TimeSpan', 'gx:TimeSpan'], doc.namespaces)
  const begin = textOf(child(span, 'begin'))
  const end = textOf(child(span, 'end'))
  return begin || end ? { begin, end } : undefined
}

/** 要素の文字（address・Snippet など） */
export const keptText = (doc: KmlDocument, f: Feature, ...names: string[]) => textOf(fragment(f, names, doc.namespaces))
