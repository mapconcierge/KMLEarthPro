// ExtendedData の表（プロパティの「拡張データ」タブ）: 読み出し・セルの書き換え・CSV。
// ExtendedData は、保存のために残している XML の断片なので、その断片を書き換える
import { extendedData, parseFragment, type DataField, type DataSource } from './feature-data'
import { featureAtPath, type FeaturePath } from './target'
import { childrenOf, type Feature, type KmlDocument } from './types'
import { writeXml, type Namespaces } from './xml-extra'

export interface DataColumn {
  /** 列の識別子。XML の形と名前から作る（見出しの文字が同じでも、別の項目は別の列） */
  id: string
  /** CSV の見出し（Data は name、SchemaData は Schema名/項目名。重なれば #2 を付ける） */
  header: string
  name: string
  label: string
  source: DataSource
  /** 1 つの地物の中で、同じ項目の何番目か（1 から） */
  nth: number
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
  /** 編集した表の列（項目を足すときの形は、ここから決める） */
  column: DataColumn
  value: string
}

/** 項目の同一性（XML の形・名前空間・名前）。見出しの文字からは推測しない */
const identity = (source: DataSource, name: string): unknown[] =>
  source.type === 'schema' ? ['s', source.url, source.name] : source.type === 'extension' ? ['x', source.uri, source.localName] : ['d', name]
const columnId = (source: DataSource, name: string, nth: number) => JSON.stringify([...identity(source, name), nth])

const numbered = (fields: DataField[]) => {
  const seen = new Map<string, number>()
  return fields.map((d) => {
    const base = JSON.stringify(identity(d.source, d.name))
    const nth = (seen.get(base) ?? 0) + 1
    seen.set(base, nth)
    return { id: columnId(d.source, d.name, nth), nth, field: d }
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
  const headers = new Set(['name'])
  const unique = (key: string) => {
    let header = key
    for (let i = 2; headers.has(header); i++) header = `${key}#${i}`
    headers.add(header)
    return header
  }
  const walk = (f: Feature, at: FeaturePath) => {
    const fields = numbered(extendedData(doc, f))
    const container = f.kind === 'Folder' || f.kind === 'Document'
    for (const { id, nth, field: d } of fields) {
      if (!columns.has(id)) columns.set(id, { id, nth, header: unique(d.key), name: d.name, label: d.displayName?.replace(/<[^>]*>/g, '') || d.name, source: d.source })
    }
    if (!container || fields.length) rows.push({ path: at, name: f.name ?? '', cells: new Map(fields.map((x) => [x.id, x.field])) })
    childrenOf(f).forEach((c, i) => walk(c, [...at, i]))
  }
  walk(top, path)
  return columns.size ? { columns: [...columns.values()], rows, multiple } : null
}

export const cellKey = (path: FeaturePath, id: string) => `${path.join('/')}|${id}`

/** 1 つの地物の ExtendedData の断片に、値を書く。項目が無い地物には、項目を足す */
function editFeature(doc: KmlDocument, f: Feature, edits: DataEdit[], ns: Namespaces): Feature {
  const raw = f.keep?.x?.find((x) => x.n === 'ExtendedData')
  const el = parseFragment(raw ?? { n: 'ExtendedData', xml: '<ExtendedData/>' }, doc.namespaces)
  if (!el) return f
  /** parent の子で、after に当たる最初の要素の前（無ければ末尾）に、要素を足す */
  const create = (parent: Element, tag: string, after: (c: Element) => boolean = () => false, uri = el.namespaceURI) =>
    parent.insertBefore(parent.ownerDocument.createElementNS(uri, tag), Array.from(parent.children).find(after) ?? null)
  // KML 2.2 の順序: Data → SchemaData → 別の名前空間の要素。SchemaData の中は SimpleData → 拡張（配列など）
  const isExtension = (c: Element) => c.namespaceURI !== el.namespaceURI
  // extendedData() と同じ順に、値を持つ要素を並べる
  const elements = Array.from(el.children).flatMap((c) =>
    c.localName === 'Data' ? [c] : c.localName === 'SchemaData' ? Array.from(c.children).filter((d) => d.localName === 'SimpleData') : c.namespaceURI !== el.namespaceURI ? [c] : [],
  )
  const targets = new Map(numbered(extendedData(doc, f)).map((x, i) => [x.id, elements[i]]))
  /** 列と同じ形の、空の項目を足す */
  const append = ({ source, name }: DataColumn): Element => {
    if (source.type === 'schema') {
      // 同じ schemaUrl のグループが複数あるときは、最後に足す（同じ項目の後に並び、何番目かが保たれる）
      const group = Array.from(el.children).filter((c) => c.localName === 'SchemaData' && c.getAttribute('schemaUrl') === source.url).at(-1) ?? create(el, 'SchemaData', isExtension)
      group.setAttribute('schemaUrl', source.url)
      const data = create(group, 'SimpleData', (c) => c.localName !== 'SimpleData')
      data.setAttribute('name', source.name)
      return data
    }
    if (source.type === 'extension') {
      const tag = source.prefix ? `${source.prefix}:${source.localName}` : source.localName
      return create(el, tag, undefined, source.uri)
    }
    const data = create(el, 'Data', (c) => c.localName === 'SchemaData' || isExtension(c))
    data.setAttribute('name', name)
    // Data には value が要る（XSD）。2 番目を足すために空で置くものにも付ける
    create(data, 'value')
    return data
  }
  // 同じ項目の 2 番目を足すときは、1 番目から順に足す
  for (const { column, value } of [...edits].sort((a, b) => a.column.nth - b.column.nth)) {
    let target = targets.get(column.id)
    if (!target) {
      if (!value) continue
      for (let nth = 1; nth <= column.nth; nth++) {
        const id = columnId(column.source, column.name, nth)
        if (!targets.has(id)) targets.set(id, append(column))
      }
      target = targets.get(column.id)!
    }
    if (column.source.type === 'data') target = Array.from(target.children).find((c) => c.localName === 'value') ?? create(target, 'value')
    // 中に要素を持つ値は、書き換えると構造が失われるので、そのままにする
    if (!target.children.length) target.textContent = value
  }
  const next = { n: 'ExtendedData', xml: writeXml(el, ns) }
  const rest = f.keep?.x?.filter((x) => x !== raw) ?? []
  return { ...f, keep: { ...f.keep, x: [...rest, next] } }
}

export function applyDataEdits(doc: KmlDocument, edits: DataEdit[]): KmlDocument {
  if (!edits.length) return doc
  const byPath = new Map<string, DataEdit[]>()
  for (const e of edits) byPath.set(e.path.join('/'), [...(byPath.get(e.path.join('/')) ?? []), e])
  // 書き出しで使う接頭辞を記録する（元の文書は変えない）
  const ns: Namespaces = { ...doc.namespaces }
  const rec = (f: Feature, path: string): Feature => {
    const own = byPath.get(path)
    let next = own ? editFeature(doc, f, own, ns) : f
    if (next.kind === 'Folder' || next.kind === 'Document') {
      next = { ...next, children: next.children.map((c, i) => rec(c, path ? `${path}/${i}` : `${i}`)) }
    }
    return next
  }
  const root = rec(doc.root, '') as KmlDocument['root']
  return { ...doc, root, ...(Object.keys(ns).length ? { namespaces: ns } : {}) }
}

/** 表計算ソフトが数式として実行する値は、先頭に ' を付ける（数は、そのまま） */
const safe = (v: string) => (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && Number.isNaN(Number(v))) ? `'${v}` : v)
const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** 表を CSV（RFC 4180。Excel 用の BOM 付き）にする。edits は、編集中の値 */
export function toCsv(table: DataTable, edits: ReadonlyMap<string, DataEdit>): string {
  const head = ['name', ...table.columns.map((c) => c.header)]
  const body = table.rows.map((r) => [r.name, ...table.columns.map((c) => edits.get(cellKey(r.path, c.id))?.value ?? r.cells.get(c.id)?.value ?? '')])
  return `\ufeff${[head, ...body].map((line) => line.map((v) => csvField(safe(v))).join(',')).join('\r\n')}\r\n`
}
