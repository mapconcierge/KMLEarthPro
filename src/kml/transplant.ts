import { referencedFiles } from './doc-edit'
import { mimeForResource } from './kmz'
import { mapFeature, mapRelativeHrefs, prefixRelativeHrefs } from './merge'
import { alignNamespaces } from './namespaces'
import { referencedSchemaIds, renameSchema, renameSchemaRefs, schemaId, schemasOf, withoutSchemas } from './schema'
import { serializeKml } from './serialize'
import { featureAtPath, type FeaturePath } from './target'
import type { Feature, Folder, KmlDocument, Style, StyleMap } from './types'
import type { Namespaces, RawXml } from './xml-extra'

// 別の KML レイヤーへ、地物（Placemark・フォルダなど）を移すときに、地物が参照するものを一緒に移す。
// ①`#id` の Style・StyleMap（移動先に同じ ID があれば、同内容なら再利用、違えば改名）
// ②KMZ の同梱ファイル（衝突しない接頭辞つきで移動先へ。画像は描画用の Blob URL も新しく作る）
// ③URL から読んだ KML の相対 href（絶対 URL に直す）

export interface TransplantSource {
  doc: KmlDocument
  files?: Record<string, Uint8Array>
  base?: { url?: string }
}
export interface TransplantTarget {
  doc: KmlDocument
  files?: Record<string, Uint8Array>
}
export interface Transplanted {
  /** 移動先へ挿入する地物（styleUrl・href は書き換え済み） */
  feature: Feature
  /** 移動先の doc.styles / styleMaps に足すもの（改名済み。同内容で再利用するものは含まない） */
  styles: Record<string, Style>
  styleMaps: Record<string, StyleMap>
  /** 移動先の files / resources に足すもの（接頭辞つきのパス） */
  files: Record<string, Uint8Array>
  resources: Record<string, string>
  /** 移動先の根に足す Schema と、名前空間 */
  schemas?: RawXml[]
  namespaces?: Namespaces
}

const refId = (u: string | undefined) => (u && u.startsWith('#') ? u.slice(1) : undefined)
const sameContent = (a: unknown, b: unknown) => JSON.stringify(a, (k, v) => (k === 'id' ? undefined : v)) === JSON.stringify(b, (k, v) => (k === 'id' ? undefined : v))

/** 地物の部分木が参照する `#id` の Style・StyleMap の ID（StyleMap の pair が指す Style まで） */
function neededStyleIds(doc: KmlDocument, feature: Feature): string[] {
  const need = new Set<string>()
  const add = (id: string | undefined) => {
    if (!id || need.has(id)) return
    if (doc.styleMaps[id]) {
      need.add(id)
      for (const v of Object.values(doc.styleMaps[id].pairs)) if (typeof v === 'string') add(refId(v))
    } else if (doc.styles[id]) need.add(id)
  }
  mapFeature(feature, (f) => {
    add(refId(f.styleUrl))
    return f
  })
  return [...need]
}

/** source の from の地物を、target に入れられる形にする（Blob URL を作るので、副作用あり） */
export function transplantFeature(given: TransplantSource, from: FeaturePath, target: TransplantTarget): Transplanted | null {
  // 移動先と接頭辞が重なる名前空間は、先に付け替える
  const source = { ...given, doc: alignNamespaces(given.doc, target.doc.namespaces) }
  const original = featureAtPath(source.doc, from)
  if (!original || from.length === 0) return null

  // ① スタイル: 必要な ID を決め、衝突は改名
  const need = neededStyleIds(source.doc, original)
  const taken = new Set([...Object.keys(target.doc.styles), ...Object.keys(target.doc.styleMaps)])
  const rename = new Map<string, string>()
  const fresh = (id: string) => {
    for (let k = 1; ; k++) {
      const c = `m${k}-${id}`
      if (!taken.has(c)) {
        taken.add(c)
        return c
      }
    }
  }
  const styles: Record<string, Style> = {}
  const styleMaps: Record<string, StyleMap> = {}
  const mapRef = (u: string) => (u.startsWith('#') && rename.has(u.slice(1)) ? `#${rename.get(u.slice(1))}` : u)
  // Style を先に（StyleMap の pair が指すので）
  for (const id of need.filter((i) => source.doc.styles[i])) {
    const st = source.doc.styles[id]
    const existing = target.doc.styles[id]
    if (existing && sameContent(existing, st)) continue // 同内容は再利用
    if (existing) {
      rename.set(id, fresh(id))
    }
    const newId = rename.get(id) ?? id
    styles[newId] = { ...st, id: newId }
    taken.add(newId)
  }
  for (const id of need.filter((i) => source.doc.styleMaps[i])) {
    const m = source.doc.styleMaps[id]
    const pairs: StyleMap['pairs'] = {}
    for (const [k, v] of Object.entries(m.pairs)) pairs[k] = typeof v === 'string' ? mapRef(v) : v
    const existing = target.doc.styleMaps[id]
    if (existing && sameContent(existing, { ...m, pairs })) continue
    if (existing) rename.set(id, fresh(id))
    const newId = rename.get(id) ?? id
    styleMaps[newId] = { ...m, id: newId, pairs }
    taken.add(newId)
  }
  let feature = mapFeature(original, (f) => {
    const g = f.style?.id && rename.has(f.style.id) ? { ...f, style: { ...f.style, id: rename.get(f.style.id) } } : f
    return g.styleUrl ? { ...g, styleUrl: mapRef(g.styleUrl) } : g
  })

  // Schema: 参照するもの（フォルダが持つものも）を移動先の根へ。同じ id で中身が違えば、付け替える
  const schemaUses = referencedSchemaIds(original)
  const targetSchemas = new Map(schemasOf(target.doc).map((s) => [schemaId(s), s.xml]))
  const needed = [...schemasOf(source.doc).filter((s) => schemaUses.has(schemaId(s) ?? '')), ...(original.keep?.x?.filter((x) => x.n === 'Schema') ?? [])]
  const schemaRename = new Map<string, string>()
  // 付け替える先は、移動先の id だけでなく、持ち込む id・割り当て済みの id とも重ねない
  const occupied = new Set([...targetSchemas.keys(), ...needed.map(schemaId)])
  for (const s of needed) {
    const id = schemaId(s)
    if (!id || !targetSchemas.has(id) || targetSchemas.get(id) === s.xml) continue
    let k = 1
    while (occupied.has(`m${k}-${id}`)) k++
    occupied.add(`m${k}-${id}`)
    schemaRename.set(id, `m${k}-${id}`)
  }
  const schemas = needed.map((s) => renameSchema(s, schemaRename)).filter((s) => targetSchemas.get(schemaId(s)) !== s.xml)
  feature = renameSchemaRefs(withoutSchemas(feature), schemaRename)

  // 地物と、足すスタイルを 1 つの文書にして、参照（同梱ファイル・href）を調べ、書き換える
  const wrap = (): KmlDocument => ({
    root: { kind: 'Document', visibility: true, open: true, children: [feature] } as Folder,
    styles,
    styleMaps,
    warnings: [],
  })
  let mini = wrap()
  const files: Record<string, Uint8Array> = {}
  const resources: Record<string, string> = {}
  const hasFiles = !!source.files && Object.keys(source.files).length > 0
  if (hasFiles) {
    // ② 同梱ファイル: 参照されるもの（入れ子の KML まで）を、接頭辞つきで
    const used = referencedFiles(serializeKml(mini), source.files!)
    if (Object.keys(used).length > 0) {
      const existing = Object.keys(target.files ?? {})
      let k = 1
      while (existing.some((n) => n.startsWith(`m${k}/`))) k++
      const dir = `m${k}/`
      mini = prefixRelativeHrefs(mini, dir)
      for (const [name, data] of Object.entries(used)) {
        files[dir + name] = data
        const mime = mimeForResource(name, data)
        if (mime) resources[dir + name] = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }))
      }
    }
  } else if (source.base?.url) {
    // ③ URL から読んだ KML: 相対 href を絶対 URL に
    const baseUrl = source.base.url
    mini = mapRelativeHrefs(mini, (h) => {
      try {
        return new URL(h, baseUrl).href
      } catch {
        return h
      }
    })
  }
  feature = mini.root.children[0]
  return { feature, styles: mini.styles, styleMaps: mini.styleMaps, files, resources, ...(schemas.length ? { schemas } : {}), ...(source.doc.namespaces ? { namespaces: source.doc.namespaces } : {}) }
}

