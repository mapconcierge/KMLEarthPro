// <Schema>（ExtendedData の型の定義）は Document の直下にしか置けない。文書を統合・コピー・移動するときは、
// 新しい文書の根へ移し、id が重なれば付け替えて、SchemaData の schemaUrl="#id" も合わせて直す
import type { Feature, Geometry, KmlDocument } from './types'
import type { Keep, RawXml } from './xml-extra'

const ID = /^(<Schema\b[^>]*?\sid=")([^"]*)(")/
export const schemaId = (s: RawXml) => ID.exec(s.xml)?.[2]

/** 文書の根にある Schema */
export const schemasOf = (doc: Pick<KmlDocument, 'root'>): RawXml[] => doc.root.keep?.x?.filter((x) => x.n === 'Schema') ?? []

/** 地物の根の Keep から Schema を除く */
export function withoutSchemas<T extends Feature>(f: T): T {
  if (!f.keep?.x?.some((x) => x.n === 'Schema')) return f
  return { ...f, keep: { ...f.keep, x: f.keep.x.filter((x) => x.n !== 'Schema') } }
}

/** 地物に Schema を足す（新しい文書の根に使う） */
export function withSchemas<T extends Feature>(f: T, schemas: RawXml[]): T {
  const have = new Set(f.keep?.x?.map((x) => x.xml))
  const add = schemas.filter((s) => !have.has(s.xml))
  return add.length ? { ...f, keep: { ...f.keep, x: [...(f.keep?.x ?? []), ...add] } } : f
}

interface KeepMap {
  raw: (x: RawXml) => RawXml
  attr?: (name: string) => string
}

const mapKeep = (k: Keep, m: KeepMap): Keep => ({
  ...(k.a ? { a: m.attr ? Object.fromEntries(Object.entries(k.a).map(([n, v]) => [m.attr!(n), v])) : k.a } : {}),
  ...(k.x ? { x: k.x.map(m.raw) } : {}),
  ...(k.s ? { s: Object.fromEntries(Object.entries(k.s).map(([n, s]) => [n, mapKeep(s, m)])) } : {}),
})

const kept = <T extends { keep?: Keep }>(o: T, m: KeepMap): T => (o.keep ? { ...o, keep: mapKeep(o.keep, m) } : o)

const mapGeometry = (g: Geometry, m: KeepMap): Geometry => {
  const out = kept(g, m)
  return out.type === 'MultiGeometry' ? { ...out, geometries: out.geometries.map((c) => mapGeometry(c, m)) } : out
}

/** 地物（子孫も）の、残した内容を作り直す */
function mapFeatureKeeps<T extends Feature>(f: T, m: KeepMap): T {
  const walk = (x: Feature): Feature => {
    const out = { ...kept(x, m) } as Feature
    if (out.style) out.style = kept(out.style, m)
    if (out.kind === 'Placemark' && out.geometry) out.geometry = mapGeometry(out.geometry, m)
    if (out.kind === 'PhotoOverlay' && out.point) out.point = mapGeometry(out.point, m) as typeof out.point
    if (out.kind === 'Folder' || out.kind === 'Document') out.children = out.children.map(walk)
    return out
  }
  return walk(f) as T
}

/** 文書全体（地物・共有スタイル・<kml> 直下）の、残した内容を作り直す */
export function mapDocumentKeeps(doc: KmlDocument, m: KeepMap): KmlDocument {
  return {
    ...kept(doc, m),
    root: mapFeatureKeeps(doc.root, m),
    styles: Object.fromEntries(Object.entries(doc.styles).map(([id, s]) => [id, kept(s, m)])),
    styleMaps: Object.fromEntries(
      Object.entries(doc.styleMaps).map(([id, s]) => [id, { ...kept(s, m), pairs: Object.fromEntries(Object.entries(s.pairs).map(([k, v]) => [k, typeof v === 'string' ? v : kept(v, m)])) }]),
    ),
  }
}

/** 地物（子孫も）の、残した内容の中の schemaUrl="#id" を、rename（旧 id → 新 id）で直す */
export function renameSchemaRefs<T extends Feature>(f: T, rename: Map<string, string>): T {
  if (rename.size === 0) return f
  const fn = (xml: string) => xml.replace(/(\sschemaUrl=")#([^"]*)(")/g, (all, a: string, id: string, b: string) => (rename.has(id) ? `${a}#${rename.get(id)}${b}` : all))
  return mapFeatureKeeps(f, { raw: (x) => ({ ...x, xml: fn(x.xml) }) })
}

export const renameSchema = (s: RawXml, rename: Map<string, string>): RawXml => ({ ...s, xml: s.xml.replace(ID, (all, a: string, id: string, b: string) => (rename.has(id) ? `${a}${rename.get(id)}${b}` : all)) })

/** 地物（子孫も）が schemaUrl="#id" で参照する Schema の id */
export function referencedSchemaIds(f: Feature): Set<string> {
  return new Set([...JSON.stringify(f).matchAll(/schemaUrl=\\"#([^"\\]*)\\"/g)].map((m) => m[1]))
}
