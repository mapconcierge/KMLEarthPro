// ExtendedData の表（プロパティの「拡張データ」タブ）: 読み出し・セルの書き換え・CSV。
// ExtendedData は、保存のために残している XML の断片なので、その断片を書き換える
import { extendedData, parseFragment, type DataField } from './feature-data'
import { featureAtPath, type FeaturePath } from './target'
import { childrenOf, type Feature, type KmlDocument } from './types'
import { writeXml } from './xml-extra'

export interface DataColumn {
  /** 列の識別子（Data は name、SchemaData は Schema名/項目名。同じ名前が 2 つ以上あれば、2 つ目から #2） */
  id: string
  name: string
  label: string
}

export interface DataRow {
  path: FeaturePath
  name: string
  cells: Map<string, DataField>
}

export interface DataTable {
  columns: DataColumn[]
  rows: DataRow[]
  /** フォルダ・文書の表（中の地物を 1 行ずつ） */
  multiple: boolean
}

export interface DataEdit {
  path: FeaturePath
  /** 列の識別子（DataColumn.id） */
  id: string
  value: string
}

const numbered = (fields: DataField[]): [string, DataField][] => {
  const seen = new Map<string, number>()
  return fields.map((d) => {
    const n = (seen.get(d.key) ?? 0) + 1
    seen.set(d.key, n)
    return [n > 1 ? `${d.key}#${n}` : d.key, d]
  })
}

/**
 * path の地物の表。フォルダ・文書は、中の地物（フォルダ以外の全部と、データを持つフォルダ）を 1 行ずつ。
 * ExtendedData が 1 つも無ければ null
 */
export function dataTable(doc: KmlDocument, path: FeaturePath): DataTable | null {
  const top = featureAtPath(doc, path)
  if (!top) return null
  const multiple = top.kind === 'Folder' || top.kind === 'Document'
  const columns = new Map<string, DataColumn>()
  const rows: DataRow[] = []
  const walk = (f: Feature, at: FeaturePath) => {
    const fields = numbered(extendedData(doc, f))
    const container = f.kind === 'Folder' || f.kind === 'Document'
    for (const [id, d] of fields) {
      if (!columns.has(id)) columns.set(id, { id, name: d.name, label: d.displayName?.replace(/<[^>]*>/g, '') || d.name })
    }
    if (!container || fields.length) rows.push({ path: at, name: f.name ?? '', cells: new Map(fields) })
    childrenOf(f).forEach((c, i) => walk(c, [...at, i]))
  }
  walk(top, path)
  return columns.size ? { columns: [...columns.values()], rows, multiple } : null
}

export const cellKey = (path: FeaturePath, id: string) => `${path.join('/')}|${id}`

/** 1 つの地物の ExtendedData の断片に、値を書く。項目が無い地物には、項目を足す */
function editFeature(doc: KmlDocument, f: Feature, edits: DataEdit[], schemaUrls: Map<string, string>): Feature {
  const raw = f.keep?.x?.find((x) => x.n === 'ExtendedData')
  const el = parseFragment(raw ?? { n: 'ExtendedData', xml: '<ExtendedData/>' }, doc.namespaces)
  if (!el) return f
  const fields = numbered(extendedData(doc, f))
  const create = (parent: Element, tag: string) => parent.appendChild(parent.ownerDocument.createElementNS(el.namespaceURI, tag))
  // extendedData() と同じ順に、値を持つ要素を並べる
  const targets = Array.from(el.children).flatMap((c) =>
    c.localName === 'Data' ? [c] : c.localName === 'SchemaData' ? Array.from(c.children).filter((d) => d.localName === 'SimpleData') : c.namespaceURI !== el.namespaceURI ? [c] : [],
  )
  for (const e of edits) {
    const at = fields.findIndex(([id]) => id === e.id)
    let target = targets[at]
    if (target?.localName === 'Data' && target.namespaceURI === el.namespaceURI) {
      target = Array.from(target.children).find((c) => c.localName === 'value') ?? create(target, 'value')
    }
    if (!target) {
      if (!e.value) continue
      const url = schemaUrls.get(e.id)
      if (url) {
        const group = Array.from(el.children).find((c) => c.localName === 'SchemaData' && c.getAttribute('schemaUrl') === url) ?? create(el, 'SchemaData')
        group.setAttribute('schemaUrl', url)
        target = create(group, 'SimpleData')
        target.setAttribute('name', e.id.slice(e.id.indexOf('/') + 1))
      } else {
        const data = create(el, 'Data')
        data.setAttribute('name', e.id)
        target = create(data, 'value')
      }
    }
    // 中に要素を持つ値は、書き換えると構造が失われるので、そのままにする
    if (!target.children.length) target.textContent = e.value
  }
  const next = { n: 'ExtendedData', xml: writeXml(el, doc.namespaces ?? {}) }
  const rest = f.keep?.x?.filter((x) => x !== raw) ?? []
  return { ...f, keep: { ...f.keep, x: [...rest, next] } }
}

/** SchemaData の列の id → schemaUrl（項目を持たない地物に足すときに使う） */
function schemaColumns(doc: KmlDocument): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (f: Feature) => {
    const raw = f.keep?.x?.find((x) => x.n === 'ExtendedData')
    const el = raw && parseFragment(raw, doc.namespaces)
    if (el) {
      const urls = Array.from(el.children).filter((c) => c.localName === 'SchemaData').flatMap((c) => Array.from(c.children).filter((d) => d.localName === 'SimpleData').map(() => c.getAttribute('schemaUrl') ?? ''))
      numbered(extendedData(doc, f).filter((d) => d.key.includes('/'))).forEach(([id], i) => urls[i] && out.set(id, urls[i]))
    }
    childrenOf(f).forEach(walk)
  }
  walk(doc.root)
  return out
}

export function applyDataEdits(doc: KmlDocument, edits: DataEdit[]): KmlDocument {
  if (!edits.length) return doc
  const byPath = new Map<string, DataEdit[]>()
  for (const e of edits) byPath.set(e.path.join('/'), [...(byPath.get(e.path.join('/')) ?? []), e])
  const schemaUrls = schemaColumns(doc)
  const rec = (f: Feature, path: string): Feature => {
    const own = byPath.get(path)
    let next = own ? editFeature(doc, f, own, schemaUrls) : f
    if (next.kind === 'Folder' || next.kind === 'Document') {
      next = { ...next, children: next.children.map((c, i) => rec(c, path ? `${path}/${i}` : `${i}`)) }
    }
    return next
  }
  return { ...doc, root: rec(doc.root, '') as KmlDocument['root'] }
}

/** 表計算ソフトが数式として実行する値は、先頭に ' を付ける（数は、そのまま） */
const safe = (v: string) => (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && Number.isNaN(Number(v))) ? `'${v}` : v)
const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** 表を CSV（RFC 4180。Excel 用の BOM 付き）にする。edits は、編集中の値 */
export function toCsv(table: DataTable, edits: ReadonlyMap<string, DataEdit>): string {
  const head = ['name', ...table.columns.map((c) => c.id)]
  const body = table.rows.map((r) => [r.name, ...table.columns.map((c) => edits.get(cellKey(r.path, c.id))?.value ?? r.cells.get(c.id)?.value ?? '')])
  return `\ufeff${[head, ...body].map((line) => line.map((v) => csvField(safe(v))).join(',')).join('\r\n')}\r\n`
}
