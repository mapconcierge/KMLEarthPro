import { normalizeArchivePath } from './networkLink'
import { featureAtPath, type FeaturePath } from './target'
import { childrenOf, type Feature, type Folder, type KmlDocument } from './types'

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

/** path のフィーチャを削除する。ルート（path=[]）や、無い path は null */
export function removeFeatureAt(doc: KmlDocument, path: FeaturePath): KmlDocument | null {
  if (path.length === 0 || !featureAtPath(doc, path)) return null
  const index = path[path.length - 1]
  return withChildren(doc, path.slice(0, -1), (kids) => kids.filter((_, i) => i !== index))
}

/** path のフォルダ（ルートは []）の末尾に、新しい空のフォルダ（KML の Folder 要素）を加える。path がフォルダでなければ null */
export function addFolderAt(doc: KmlDocument, path: FeaturePath, name: string): KmlDocument | null {
  const folder: Folder = { kind: 'Folder', name: name.trim() || '新しいフォルダ', visibility: true, open: true, children: [] }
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
  const root: Folder =
    f.kind === 'Folder' || f.kind === 'Document'
      ? { ...f, kind: 'Document' }
      : { kind: 'Document', name: f.name, visibility: true, open: true, children: [f] }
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
  while (queue.length > 0) {
    const { text, dir } = queue.pop()!
    for (const m of text.matchAll(/<href>\s*([^<]*?)\s*<\/href>/g)) {
      const raw = decode(m[1]).split(/[?#]/)[0]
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
      if (/\.kml$/i.test(name) && !seenKml.has(name)) {
        seenKml.add(name)
        queue.push({ text: new TextDecoder().decode(files[name]), dir: name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '' })
      }
    }
  }
  return out
}

/** フォルダの中身（子孫）の件数。削除の確認に出す */
export function descendantCount(f: Feature): number {
  return childrenOf(f).reduce((n, c) => n + 1 + descendantCount(c), 0)
}
