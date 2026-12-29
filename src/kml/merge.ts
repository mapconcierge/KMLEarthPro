import { folderOf, PENDING_ID, type KmlEntry, type PanelFolder } from '../store/kmlStore'
import { alignNamespaces } from './namespaces'
import { renameSchema, renameSchemaRefs, schemaId, schemasOf, withoutSchemas, withSchemas } from './schema'
import type { Feature, Folder, KmlDocument, Style, StyleMap, Geometry, Tour } from './types'

// 「場所」パネルのフォルダ以下の KML レイヤーを、1 つの文書（KML / KMZ）にまとめる。
// フォルダ → KML の Folder、レイヤー → その文書の中身を持つ Folder（名前はレイヤー名）。
// 複数の文書を 1 つにするので、スタイル ID の衝突（#s1 など）と、KMZ の同梱ファイルのパスの衝突を、レイヤーごとの接頭辞で避ける。

export interface MergeLayer {
  kind: 'layer'
  name: string
  doc: KmlDocument
  /** KMZ の同梱ファイル（パス → 中身）。無ければ同梱なし */
  files?: Record<string, Uint8Array>
}
export interface MergeFolder {
  kind: 'folder'
  name: string
  children: (MergeFolder | MergeLayer)[]
}

const relativeHref = (href: string): boolean => !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href.trim())

const mapStyle = (st: Style, fn: (href: string) => string): Style =>
  st.icon?.href ? { ...st, icon: { ...st.icon, href: fn(st.icon.href) } } : st

/** 文書内のフィーチャを、再帰的に fn で作り直す（fn は、子を処理したあとのフィーチャを受ける） */
export function mapFeature(f: Feature, fn: (f: Feature) => Feature): Feature {
  const mapped = f.kind === 'Folder' || f.kind === 'Document' ? { ...f, children: f.children.map((c) => mapFeature(c, fn)) } : f
  return fn(mapped)
}

/** スタイル・StyleMap の ID と、`#id` の参照（styleUrl・StyleMap の pair）に接頭辞を付ける。外部 URL の参照は触らない */
export function prefixStyleIds(doc: KmlDocument, prefix: string): KmlDocument {
  const ref = (u: string) => (u.startsWith('#') ? `#${prefix}${u.slice(1)}` : u)
  const styles: Record<string, Style> = {}
  for (const [id, st] of Object.entries(doc.styles)) styles[prefix + id] = { ...st, id: prefix + id }
  const styleMaps: Record<string, StyleMap> = {}
  for (const [id, m] of Object.entries(doc.styleMaps)) {
    const pairs: StyleMap['pairs'] = {}
    for (const [k, v] of Object.entries(m.pairs)) pairs[k] = typeof v === 'string' ? ref(v) : v
    styleMaps[prefix + id] = { ...m, id: prefix + id, pairs }
  }
  const root = mapFeature(doc.root, (f) => {
    // フィーチャが持つ Style（id 付きのものは、doc.styles と同じ ID で保存されるので、同じ接頭辞を付ける）
    const g = f.style?.id ? { ...f, style: { ...f.style, id: prefix + f.style.id } } : f
    return g.styleUrl ? { ...g, styleUrl: ref(g.styleUrl) } : g
  }) as Folder
  return { ...doc, root, styles, styleMaps }
}

/** 文書内の href（スタイルのアイコン・GroundOverlay・ScreenOverlay・PhotoOverlay・NetworkLink の先）のうち、相対のものを fix で書き換える。絶対 URL・data:・/ 始まり・# 始まりは触らない */
export function mapRelativeHrefs(doc: KmlDocument, fix: (href: string) => string): KmlDocument {
  const only = (h: string) => (relativeHref(h) ? fix(h) : h)
  const styles: Record<string, Style> = {}
  for (const [id, st] of Object.entries(doc.styles)) styles[id] = mapStyle(st, only)
  const styleMaps: Record<string, StyleMap> = {}
  for (const [id, m] of Object.entries(doc.styleMaps)) {
    const pairs: StyleMap['pairs'] = {}
    for (const [k, v] of Object.entries(m.pairs)) pairs[k] = typeof v === 'string' ? v : mapStyle(v, only)
    styleMaps[id] = { ...m, pairs }
  }
  const root = mapFeature(doc.root, (f) => {
    const g = f.style ? { ...f, style: mapStyle(f.style, only) } : f
    if ((g.kind === 'GroundOverlay' || g.kind === 'ScreenOverlay' || g.kind === 'PhotoOverlay') && g.href) return { ...g, href: only(g.href) }
    if (g.kind === 'Placemark' && g.geometry) return { ...g, geometry: mapModelHrefs(g.geometry, only) }
    if (g.kind === 'Tour') return mapSoundHrefs(g, only)
    if (g.kind === 'NetworkLink' && g.link?.href) return { ...g, link: { ...g.link, href: only(g.link.href) } }
    return g
  }) as Folder
  return { ...doc, root, styles, styleMaps }
}

const unescapeXml = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const escapeXml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** ツアーの SoundCue の href（Playlist の断片の中）を fix で書き換える */
function mapSoundHrefs(tour: Tour, fix: (href: string) => string): Tour {
  if (!tour.items.some((i) => i.type === 'sound')) return tour
  // 断片は writeXml の出力なので、書き方は決まっている
  const rewrite = (xml: string) =>
    xml.replace(/<(gx:SoundCue|SoundCue)\b[^>]*?(?<!\/)>[\s\S]*?<\/\1>/g, (cue) => cue.replace(/(<href>)([^<]*)(<\/href>)/, (_, a, h, b) => `${a}${escapeXml(fix(unescapeXml(h).trim()))}${b}`))
  const items = tour.items.map((i) => (i.type === 'sound' ? { ...i, href: fix(i.href) } : i))
  return { ...tour, items, keep: { ...tour.keep, x: tour.keep?.x?.map((x) => (x.n === 'gx:Playlist' || x.n === 'Playlist' ? { ...x, xml: rewrite(x.xml) } : x)) } }
}

/** <Model> の Link と ResourceMap の targetHref（どちらも KML 基準）を fix で書き換える */
function mapModelHrefs(g: Geometry, fix: (href: string) => string): Geometry {
  if (g.type === 'MultiGeometry') return { ...g, geometries: g.geometries.map((c) => mapModelHrefs(c, fix)) }
  if (g.type !== 'Model') return g
  return {
    ...g,
    link: g.link?.href ? { ...g.link, href: fix(g.link.href) } : g.link,
    aliases: g.aliases.map((a) => (a.targetHref ? { ...a, targetHref: fix(a.targetHref) } : a)),
  }
}

/** 文書内の相対 href に、ディレクトリの接頭辞（`l0/` など）を付ける */
export function prefixRelativeHrefs(doc: KmlDocument, dir: string): KmlDocument {
  return mapRelativeHrefs(doc, (h) => dir + h.replace(/^\.\//, ''))
}

/**
 * 文書のルート（Document）を、名前つきの Folder にする。ルートが持つ Style は、id 付きなら doc.styles と同じもの
 * （Document の保存では出ない）。Folder にすると二重に出て ID が重なるので外す
 */
export function documentAsFolder(root: Folder, name: string): Folder {
  const { style, ...rest } = root
  return { ...rest, ...(style && !style.id ? { style } : {}), kind: 'Folder', name }
}

/** フォルダの木を、1 つの文書と、同梱ファイル（パスに `l0/` などを付けたもの）にまとめる。ルートの名前はフォルダ名 */
export function mergeLayers(root: MergeFolder): { doc: KmlDocument; files: Record<string, Uint8Array> } {
  const styles: Record<string, Style> = {}
  const styleMaps: Record<string, StyleMap> = {}
  const files: Record<string, Uint8Array> = {}
  const warnings: string[] = []
  const schemas: ReturnType<typeof schemasOf> = []
  let namespaces: KmlDocument['namespaces']
  let n = 0
  const visit = (node: MergeFolder | MergeLayer): Feature => {
    if (node.kind === 'folder') {
      return { kind: 'Folder', name: node.name, visibility: true, open: true, children: node.children.map(visit) }
    }
    const i = n++
    let doc = prefixStyleIds(alignNamespaces(node.doc, namespaces), `l${i}-`)
    const own = node.files && Object.keys(node.files).length > 0
    if (own) {
      doc = prefixRelativeHrefs(doc, `l${i}/`)
      for (const [path, data] of Object.entries(node.files!)) files[`l${i}/${path}`] = data
    }
    Object.assign(styles, doc.styles)
    Object.assign(styleMaps, doc.styleMaps)
    warnings.push(...doc.warnings)
    namespaces = { ...namespaces, ...doc.namespaces }
    // Schema は、まとめた文書の根へ移す（id はレイヤーごとの接頭辞つき）
    const defined = schemasOf(doc)
    const rename = new Map(defined.flatMap((s) => (schemaId(s) ? [[schemaId(s)!, `l${i}-${schemaId(s)}`] as const] : [])))
    schemas.push(...defined.map((s) => renameSchema(s, rename)))
    return documentAsFolder(renameSchemaRefs(withoutSchemas(doc.root), rename), node.name)
  }
  const top = visit(root) as Folder
  return { doc: { root: withSchemas({ ...top, kind: 'Document' }, schemas), styles, styleMaps, warnings, ...(namespaces ? { namespaces } : {}) }, files }
}

/**
 * パネルのフォルダ（PENDING_ID なら「保留」）以下のレイヤーから、まとめる木を作る。子フォルダ → レイヤーの順。
 * 派生エントリ（NetworkLink 先）・読み込み中・エラーのレイヤーは含めない
 */
export function buildMergeTree(folderId: string, name: string, entries: KmlEntry[], folders: PanelFolder[]): MergeFolder {
  const children: (MergeFolder | MergeLayer)[] = []
  for (const f of folders) if (f.parentId === folderId) children.push(buildMergeTree(f.id, f.name, entries, folders))
  for (const e of entries) {
    if (e.parent || e.status !== 'loaded' || !e.doc || folderOf(e) !== folderId) continue
    // ツアーの AnimatedUpdate を適用して表示している文書は、元の内容をまとめる（保存・コピーに変化を含めない）
    const o = e.original ?? e
    children.push({ kind: 'layer', name: o.name, doc: o.doc!, files: o.files })
  }
  return { kind: 'folder', name, children }
}

/** フォルダ以下のレイヤーの数（子フォルダの中も数える。派生は数えない） */
export function countLayers(folderId: string, entries: KmlEntry[], folders: PanelFolder[]): number {
  let n = entries.filter((e) => !e.parent && folderOf(e) === folderId).length
  for (const f of folders) if (f.parentId === folderId) n += countLayers(f.id, entries, folders)
  return n
}

export const PENDING_NAME = '保留'
export { PENDING_ID }
