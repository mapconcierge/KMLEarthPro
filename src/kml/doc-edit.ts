import { isClamp } from './altitude-mode'
import { geomToOverlayFields, opacityToColor, type OverlayGeom } from './image-overlay'
import { normalizeArchivePath } from './networkLink'
import type { FullVolume } from './photo-geometry'
import { cameraView, type PhotoGeo } from './photo-overlay'
import { closeRing } from './path'
import { schemasOf, withSchemas } from './schema'
import { featureAtPath, type FeaturePath } from './target'
import { childrenOf, type AltitudeMode, type Coord, type Feature, type Folder, type Geometry, type KmlDocument, type ModelGeom, type PhotoShape, type Style } from './types'
import { t } from '../i18n'

// 文書モデル（KmlDocument）の編集と一部の取り出し。どれも元の文書は変えず、経路上のフィーチャだけ作り直した新しい文書を返す（純関数）。

/** path のフィーチャの子を、fn で作り直した新しい文書。path が文書内に無いときは null */
function withChildren(doc: KmlDocument, path: FeaturePath, fn: (children: Feature[]) => Feature[]): KmlDocument | null {
  const rec = (f: Feature, depth: number): Feature | null => {
    if (depth === path.length) return f.kind === 'Folder' || f.kind === 'Document' ? { ...f, children: fn(f.children) } : null
    const kids = childrenOf(f)
    const next = kids[path[depth]]
    if (!next || (f.kind !== 'Folder' && f.kind !== 'Document')) return null
    const replaced = rec(next, depth + 1)
    return replaced && { ...f, children: f.children.map((c, i) => (i === path[depth] ? replaced : c)) }
  }
  const root = rec(doc.root, 0)
  return root && root.kind !== undefined ? { ...doc, root: root as Folder } : null
}

/** そのフォルダ（ルートは []）の index の位置（null は末尾）に、フィーチャを挿入する。フォルダでなければ null */
export function insertFeatureAt(doc: KmlDocument, folderPath: FeaturePath, index: number | null, feature: Feature): KmlDocument | null {
  return withChildren(doc, folderPath, (kids) => {
    const i = index === null ? kids.length : Math.max(0, Math.min(index, kids.length))
    return [...kids.slice(0, i), feature, ...kids.slice(i)]
  })
}

const samePath = (a: FeaturePath, b: FeaturePath) => a.length === b.length && a.every((v, i) => v === b[i])
const isPrefix = (prefix: FeaturePath, p: FeaturePath) => p.length >= prefix.length && prefix.every((v, i) => p[i] === v)

/** from のフィーチャを、toFolder のフォルダの中へ移せるか（移動元がルートでない・移動先がフォルダ・自分自身や子孫の中ではない） */
export function isDropAllowed(doc: KmlDocument, from: FeaturePath, toFolder: FeaturePath): boolean {
  if (from.length === 0 || !featureAtPath(doc, from)) return false
  const target = featureAtPath(doc, toFolder)
  if (!target || (target.kind !== 'Folder' && target.kind !== 'Document')) return false
  return !isPrefix(from, toFolder)
}

/**
 * 同じ文書の中で、from のフィーチャを toFolder のフォルダの index の位置（null は末尾）へ移す。
 * toFolder・index は、移動前の文書での位置。取り除くことで兄弟のインデックスがずれる分は、ここで補正する。許されない移動は null
 */
export function moveFeature(doc: KmlDocument, from: FeaturePath, toFolder: FeaturePath, index: number | null): KmlDocument | null {
  if (!isDropAllowed(doc, from, toFolder)) return null
  const feature = featureAtPath(doc, from)!
  const fromParent = from.slice(0, -1)
  const fromIndex = from[from.length - 1]
  const dest = [...toFolder]
  if (toFolder.length > fromParent.length && isPrefix(fromParent, toFolder) && toFolder[fromParent.length] > fromIndex) dest[fromParent.length]--
  const at = index !== null && samePath(fromParent, toFolder) && index > fromIndex ? index - 1 : index
  const without = removeFeatureAt(doc, from)
  return without && insertFeatureAt(without, dest, at, feature)
}

/** path のフィーチャを削除する。ルート（path=[]）や、無い path は null */
export function removeFeatureAt(doc: KmlDocument, path: FeaturePath): KmlDocument | null {
  if (path.length === 0 || !featureAtPath(doc, path)) return null
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.filter((_, i) => i !== index))
}

/** Placemark の編集内容（名前・説明・Point の位置・インライン Style） */
export interface PlacemarkPatch {
  name: string
  description: string
  /** Point の位置。指定すると、Point の座標を置き換える（高度・モードは保つ） */
  position?: { lng: number; lat: number }
  /** インライン Style。undefined なら変えない、null なら取り除く */
  style?: Style | null
  /** LineString の座標、または Polygon の外周（閉じていなくてもよい）を置き換える（パス・ポリゴンの編集）。ほかは無視 */
  coordinates?: Coord[]
  /** 高度モード（5 種）。Point・LineString・Polygon に反映する */
  altitudeMode?: AltitudeMode
  /** 全頂点（Polygon は、内側の輪も）をこの高度（m）にする。省略なら、各頂点の高度を保つ */
  altitude?: number
  /** 地面に接続（extrude） */
  extrude?: boolean
  /** 地表に沿わせる（tessellate。LineString・Polygon） */
  tessellate?: boolean
}

/** ジオメトリの高度まわり（モード・extrude・tessellate・全頂点の高度）を、patch どおりに直す。KML の制約（extrude は clamp 系以外・tessellate は clamp 系のみ）に合わせる */
function withAltitudePatch(g: Geometry | undefined, patch: PlacemarkPatch): Geometry | undefined {
  if (!g || g.type === 'MultiGeometry') return g
  if (patch.altitudeMode === undefined && patch.altitude === undefined && patch.extrude === undefined && patch.tessellate === undefined) return g
  const altitudeMode = patch.altitudeMode ?? g.altitudeMode
  const setZ = (c: Coord): Coord => (patch.altitude === undefined ? c : [c[0], c[1], patch.altitude])
  if (g.type === 'Model') return { ...g, altitudeMode, coordinates: setZ(g.coordinates) }
  const extrude = isClamp(altitudeMode) ? false : (patch.extrude ?? g.extrude)
  if (g.type === 'Point') return { ...g, altitudeMode, extrude, coordinates: setZ(g.coordinates) }
  const tessellate = isClamp(altitudeMode) ? (patch.tessellate ?? g.tessellate) : false
  if (g.type === 'LineString') return { ...g, altitudeMode, extrude, tessellate, coordinates: g.coordinates.map(setZ) }
  return { ...g, altitudeMode, extrude, tessellate, outer: g.outer.map(setZ), inner: g.inner.map((r) => r.map(setZ)) }
}

/** path の Placemark を編集する（空の名前は変えない・空の説明は取り除く）。Placemark でなければ null */
export function updatePlacemarkAt(doc: KmlDocument, path: FeaturePath, patch: PlacemarkPatch): KmlDocument | null {
  const f = featureAtPath(doc, path)
  if (!f || f.kind !== 'Placemark' || path.length === 0) return null
  let geometry = f.geometry
  if (patch.position && geometry?.type === 'Point') {
    geometry = { ...geometry, coordinates: [patch.position.lng, patch.position.lat, geometry.coordinates[2] ?? 0] }
  }
  if (patch.coordinates && geometry?.type === 'LineString') geometry = { ...geometry, coordinates: patch.coordinates }
  // ポリゴンは、外周を置き換える（閉じた輪にする。内側の輪は、そのまま）
  if (patch.coordinates && geometry?.type === 'Polygon') geometry = { ...geometry, outer: closeRing(patch.coordinates) }
  geometry = withAltitudePatch(geometry, patch)
  const next: Feature = {
    ...f,
    name: patch.name.trim() || f.name,
    description: patch.description.trim() ? patch.description : undefined,
    geometry,
    // スタイルを作り直しても、扱わない指定（BalloonStyle の色など）は残す
    ...(patch.style === undefined ? {} : { style: patch.style ? { ...patch.style, ...(f.style?.keep ? { keep: f.style.keep } : {}) } : undefined }),
  }
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.map((c, i) => (i === index ? next : c)))
}

/** GroundOverlay の編集内容（名前・説明・範囲・不透明度・画像の href） */
export interface OverlayPatch {
  name: string
  description: string
  geom: OverlayGeom
  /** 不透明度（0..1） */
  opacity: number
  /** 画像の href を置き換える（省略なら、そのまま） */
  href?: string
}

/** path の GroundOverlay を編集する（空の名前は変えない・空の説明は取り除く）。GroundOverlay でなければ null */
export function updateOverlayAt(doc: KmlDocument, path: FeaturePath, patch: OverlayPatch): KmlDocument | null {
  const f = featureAtPath(doc, path)
  if (!f || f.kind !== 'GroundOverlay' || path.length === 0) return null
  const next: Feature = {
    ...f,
    name: patch.name.trim() || f.name,
    description: patch.description.trim() ? patch.description : undefined,
    ...(patch.href !== undefined ? { href: patch.href } : {}),
    color: opacityToColor(patch.opacity, f.color),
    ...geomToOverlayFields(patch.geom),
  }
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.map((c, i) => (i === index ? next : c)))
}

/** PhotoOverlay の編集内容 */
export interface PhotoPatch {
  name: string
  description: string
  shape: PhotoShape
  point: { lng: number; lat: number }
  volume: FullVolume
  rotation: number
  /** 視点を置き換える（省略なら、文書の視点をそのまま保つ） */
  camera?: PhotoGeo['camera']
  /** 写真の href を置き換える（省略なら、そのまま。置き換えると、ImagePyramid は取り除く） */
  href?: string
}

/** path の PhotoOverlay を編集する（空の名前は変えない・空の説明は取り除く。Point の高さ・スタイル・色などは保つ）。PhotoOverlay でなければ null */
export function updatePhotoAt(doc: KmlDocument, path: FeaturePath, patch: PhotoPatch): KmlDocument | null {
  const f = featureAtPath(doc, path)
  if (!f || f.kind !== 'PhotoOverlay' || path.length === 0) return null
  const next: Feature = {
    ...f,
    name: patch.name.trim() || f.name,
    description: patch.description.trim() ? patch.description : undefined,
    shape: patch.shape === 'rectangle' && f.shape === undefined ? undefined : patch.shape,
    rotation: patch.rotation ? patch.rotation : undefined,
    viewVolume: { ...patch.volume },
    point: f.point
      ? { ...f.point, coordinates: [patch.point.lng, patch.point.lat, f.point.coordinates[2] ?? 0] }
      : { type: 'Point', coordinates: [patch.point.lng, patch.point.lat, 0], altitudeMode: 'clampToGround', extrude: false },
    ...(patch.camera ? { view: cameraView(patch.camera) } : {}),
    ...(patch.href !== undefined ? { href: patch.href, imagePyramid: undefined } : {}),
  }
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.map((c, i) => (i === index ? next : c)))
}

/** path の <Model> の Placemark を、下書きの内容に置き換える（空の名前は変えない・空の説明は取り除く）。対象でなければ null */
export function updateModelAt(doc: KmlDocument, path: FeaturePath, patch: { name: string; description: string; geom: ModelGeom }): KmlDocument | null {
  const f = featureAtPath(doc, path)
  if (!f || f.kind !== 'Placemark' || f.geometry?.type !== 'Model' || path.length === 0) return null
  const next: Feature = { ...f, name: patch.name.trim() || f.name, description: patch.description.trim() ? patch.description : undefined, geometry: patch.geom }
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.map((c, i) => (i === index ? next : c)))
}

/** path のフォルダ（ルートは []）の末尾に、新しい空のフォルダ（KML の Folder 要素）を加える。path がフォルダでなければ null */
export function addFolderAt(doc: KmlDocument, path: FeaturePath, name: string): KmlDocument | null {
  const folder: Folder = { kind: 'Folder', name: name.trim() || t('新しいフォルダ'), visibility: true, open: true, children: [] }
  return withChildren(doc, path, (kids) => [...kids, folder])
}

/** path のフィーチャの名前と説明を変える（空の説明は取り除く。空の名前は変えない）。無い path は null */
export function renameFeatureAt(doc: KmlDocument, path: FeaturePath, props: { name: string; description: string }): KmlDocument | null {
  const target = featureAtPath(doc, path)
  if (!target) return null
  const name = props.name.trim() || target.name
  const description = props.description.trim() ? props.description : undefined
  const edited = { ...target, name, description } as Feature
  if (path.length === 0) return { ...doc, root: edited as Folder }
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.map((c, i) => (i === index ? edited : c)))
}

/**
 * path のフィーチャだけを、1 つの文書にする（「場所を保存」用）。フォルダはその中身を持つ Document に、
 * Placemark などはそれ 1 つを含む Document にする。共有のスタイル（styles・styleMaps）は、そのまま持たせる
 */
export function extractFeature(doc: KmlDocument, path: FeaturePath): KmlDocument | null {
  const f = featureAtPath(doc, path)
  if (!f) return null
  if (path.length === 0) return { ...doc, warnings: [] }
  const root: Folder = withSchemas(
    f.kind === 'Folder' || f.kind === 'Document'
      ? { ...f, kind: 'Document' }
      : { kind: 'Document', name: f.name, visibility: true, open: true, children: [f] },
    schemasOf(doc),
  )
  return { ...doc, root, warnings: [] }
}

/**
 * KML が参照している同梱ファイルだけに絞る。メインの KML の本文にパスが現れるもの（description の img など）に加え、
 * href（アイコン・Link・Icon）が指すファイルを、入れ子の KML（SuperOverlay の z/x/y.kml など）の中まで、たどって集める
 * （入れ子の KML の相対 href は、その KML のあるディレクトリが基準）
 */
export function referencedFiles(kml: string, files: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (const [name, data] of Object.entries(files)) {
    const encoded = name.split('/').map(encodeURIComponent).join('/')
    if (kml.includes(name) || kml.includes(encoded) || kml.includes(encodeURI(name))) out[name] = data
  }
  const decode = (t: string) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  const queue: { text: string; dir: string }[] = [{ text: kml, dir: '' }]
  for (const [name, data] of Object.entries(out)) if (/\.kml$/i.test(name)) queue.push({ text: new TextDecoder().decode(data), dir: name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '' })
  const seenKml = new Set(Object.keys(out).filter((n) => /\.kml$/i.test(n)))
  // 3D モデル（.dae・.gltf）が中で参照するファイル（テクスチャ・バッファ）。基準は、そのモデルのあるディレクトリ
  const seenModel = new Set<string>()
  const addModel = (name: string) => {
    if (!/\.(dae|gltf)$/i.test(name) || seenModel.has(name)) return
    seenModel.add(name)
    const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : ''
    queue.push({ text: modelRefs(name, new TextDecoder().decode(files[name])).map((r) => `<href>${r}</href>`).join(''), dir })
  }
  Object.keys(out).forEach(addModel)
  while (queue.length > 0) {
    const { text, dir } = queue.pop()!
    for (const m of text.matchAll(/<(href|targetHref)>\s*([^<]*?)\s*<\/\1>/g)) {
      const raw = decode(m[2]).split(/[?#]/)[0]
      if (!raw || /^([a-z][a-z0-9+.-]*:|\/)/i.test(raw)) continue
      const path = normalizeArchivePath(dir + raw)
      if (path === undefined) continue
      let name: string | undefined
      if (files[path]) name = path
      else {
        try {
          const dec = decodeURIComponent(path)
          if (files[dec]) name = dec
        } catch {
          /* 不正なエンコードは無視 */
        }
      }
      if (!name) continue
      out[name] = files[name]
      addModel(name)
      if (/\.kml$/i.test(name) && !seenKml.has(name)) {
        seenKml.add(name)
        queue.push({ text: new TextDecoder().decode(files[name]), dir: name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '' })
      }
    }
  }
  return out
}

/** .gltf の buffers・images の uri と、.dae の <init_from> の参照名（XML の実体参照のまま返す） */
export function modelRefs(name: string, text: string): string[] {
  if (/\.dae$/i.test(name)) return [...text.matchAll(/<init_from>\s*(?:<ref>\s*)?([^<]+?)\s*<\//g)].map((m) => m[1].replace(/^file:\/\//, ''))
  try {
    const json = JSON.parse(text) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] }
    return [...(json.buffers ?? []), ...(json.images ?? [])].flatMap((x) => (x.uri && !x.uri.startsWith('data:') ? [x.uri.replace(/&/g, '&amp;').replace(/</g, '&lt;')] : []))
  } catch {
    return []
  }
}

/** フォルダの中身（子孫）の件数。削除の確認に出す */
export function descendantCount(f: Feature): number {
  return childrenOf(f).reduce((n, c) => n + 1 + descendantCount(c), 0)
}
