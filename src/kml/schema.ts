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

const mapKeep = (k: Keep, fn: (xml: string) => string): Keep => ({
  ...k,
  ...(k.x ? { x: k.x.map((x) => ({ ...x, xml: fn(x.xml) })) } : {}),
  ...(k.s ? { s: Object.fromEntries(Object.entries(k.s).map(([n, s]) => [n, mapKeep(s, fn)])) } : {}),
})

const mapGeometry = (g: Geometry, fn: (xml: string) => string): Geometry => ({
  ...g,
  ...(g.keep ? { keep: mapKeep(g.keep, fn) } : {}),
  ...(g.type === 'MultiGeometry' ? { geometries: g.geometries.map((c) => mapGeometry(c, fn)) } : {}),
})

/** 地物（子孫も）の、残した内容の中の schemaUrl="#id" を、rename（旧 id → 新 id）で直す */
export function renameSchemaRefs<T extends Feature>(f: T, rename: Map<string, string>): T {
  if (rename.size === 0) return f
  const fn = (xml: string) => xml.replace(/(\sschemaUrl=")#([^"]*)(")/g, (all, a: string, id: string, b: string) => (rename.has(id) ? `${a}#${rename.get(id)}${b}` : all))
  const walk = (x: Feature): Feature => {
    const out = { ...x, ...(x.keep ? { keep: mapKeep(x.keep, fn) } : {}) } as Feature
    if (out.kind === 'Placemark' && out.geometry) out.geometry = mapGeometry(out.geometry, fn)
    if (out.kind === 'Folder' || out.kind === 'Document') out.children = out.children.map(walk)
    return out
  }
  return walk(f) as T
}

export const renameSchema = (s: RawXml, rename: Map<string, string>): RawXml => ({ ...s, xml: s.xml.replace(ID, (all, a: string, id: string, b: string) => (rename.has(id) ? `${a}${rename.get(id)}${b}` : all)) })

/** 地物（子孫も）が schemaUrl="#id" で参照する Schema の id */
export function referencedSchemaIds(f: Feature): Set<string> {
  return new Set([...JSON.stringify(f).matchAll(/schemaUrl=\\"#([^"\\]*)\\"/g)].map((m) => m[1]))
}
