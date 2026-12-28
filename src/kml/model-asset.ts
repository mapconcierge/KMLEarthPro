// <Model> の Link が指すファイルを、3 エンジンが読める 1 つの URL（GLB か、副ファイルを埋め込んだ glTF）にする。
// .glb はそのまま、.gltf は参照を data: URI に、.dae（COLLADA）はブラウザ内で GLB に変換する（原本は変えない）
import { modelRefs } from './doc-edit'
import { glbJson, hasGltfLines, prepareCollada, stripGlbEdges, stripGltfEdges } from './model-lines'
import type { ModelGeom } from './types'
import { t } from '../i18n'

export interface AssetContext {
  /** KMZ の同梱ファイル（KML 基準のパス → 中身） */
  files?: Record<string, Uint8Array>
  /** 文書の URL（URL から読んだ KML の相対参照の基点） */
  baseUrl?: string
}

export const MAX_MODEL_BYTES = 50 * 1024 * 1024

const isUrl = (s: string) => /^(https?|data|blob):/i.test(s)
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** 相対パスをまとめる（`a/b/../c` → `a/c`）。外へ出るときは undefined */
export function joinPath(dir: string, rel: string): string | undefined {
  const out: string[] = []
  for (const p of (dir + rel).split('/')) {
    if (p === '' || p === '.') continue
    if (p !== '..') out.push(p)
    else if (out.pop() === undefined) return undefined
  }
  return out.join('/')
}
export const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '')

const lookup = (files: AssetContext['files'], path: string | undefined) => (path === undefined ? undefined : (files?.[path] ?? files?.[decode(path)]))

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(t('取得できません（HTTP {0}）: {1}', res.status, url.slice(0, 200)))
  return new Uint8Array(await res.arrayBuffer())
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ktx2: 'image/ktx2' }
const mimeOf = (name: string) => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'

function dataUri(bytes: Uint8Array, mime: string): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${mime};base64,${btoa(s)}`
}

const cache = new Map<string, Promise<string>>()
const withLines = new Set<string>()
/** loadModelAsset が返した URL のモデルに、線（面をもたない形状の線）があるか */
export const modelHasLines = (url: string) => withLines.has(url)

/** モデルの Link を読み込んで、描画に使う blob URL を返す。同じ内容は 1 回だけ作る */
export async function loadModelAsset(g: Pick<ModelGeom, 'link' | 'aliases'>, ctx: AssetContext): Promise<string> {
  const href = g.link?.href?.trim()
  if (!href) throw new Error(t('モデルのファイル（Link の href）がありません'))
  const local = isUrl(href) ? undefined : joinPath('', href)
  let main = lookup(ctx.files, local)
  let mainUrl: string | undefined
  if (!main) {
    if (!isUrl(href) && !ctx.baseUrl) throw new Error(t('モデルのファイルが見つかりません: {0}', href))
    mainUrl = new URL(href, ctx.baseUrl).href
    main = await fetchBytes(mainUrl)
  }
  if (main.length > MAX_MODEL_BYTES) throw new Error(t('モデルが大きすぎます（上限 {0} MB）', MAX_MODEL_BYTES / 1024 / 1024))

  /** モデルの中の参照名を、中身にする。ResourceMap の Alias（targetHref は KML 基準）を先に使う */
  const resolveRef = async (raw: string): Promise<Uint8Array | undefined> => {
    const alias = g.aliases.find((a) => a.sourceHref === raw || a.sourceHref === decode(raw))?.targetHref
    if (alias) {
      if (isUrl(alias)) return fetchBytes(alias)
      const f = lookup(ctx.files, joinPath('', alias))
      if (f) return f
      if (ctx.baseUrl) return fetchBytes(new URL(alias, ctx.baseUrl).href)
    }
    if (isUrl(raw)) return fetchBytes(raw)
    if (mainUrl) return fetchBytes(new URL(raw, mainUrl).href)
    return lookup(ctx.files, joinPath(dirOf(local!), raw))
  }

  const head = new TextDecoder().decode(main.subarray(0, 4096))
  const format = head.startsWith('glTF') ? 'glb' : /<COLLADA[\s>]/.test(head) ? 'dae' : head.trimStart().startsWith('{') ? 'gltf' : undefined
  if (!format) throw new Error(t('対応していない形式です（.glb・.gltf・.dae に対応）'))

  const refs = format === 'glb' ? [] : modelRefs(format === 'dae' ? 'm.dae' : 'm.gltf', new TextDecoder().decode(main)).map(unescapeXml)
  const side = new Map<string, Uint8Array>()
  for (const ref of new Set(refs)) {
    const bytes = await resolveRef(ref).catch(() => undefined)
    if (bytes) side.set(ref, bytes)
    // テクスチャの欠けた COLLADA は、色だけで描く。glTF は、バッファが欠けると読めないので、失敗にする
    else if (format === 'gltf') throw new Error(t('モデルが参照するファイルがありません: {0}', ref))
  }

  const parts = [main, ...[...side].flatMap(([name, bytes]) => [new TextEncoder().encode(name), bytes])]
  const all = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())
  const key = [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].join(',')
  let url = cache.get(key)
  if (!url) {
    url = build(format, main, side)
    cache.set(key, url)
    url.catch(() => cache.delete(key))
  }
  return url
}

async function build(format: 'glb' | 'gltf' | 'dae', main: Uint8Array, side: Map<string, Uint8Array>): Promise<string> {
  const blobUrl = (data: BlobPart, type: string) => URL.createObjectURL(new Blob([data], { type }))
  const glbUrl = (bytes: Uint8Array) => {
    const glb = stripGlbEdges(bytes)
    const url = blobUrl(glb as BlobPart, 'model/gltf-binary')
    const json = glbJson(glb)
    if (json && hasGltfLines(json)) withLines.add(url)
    return url
  }
  if (format === 'glb') return glbUrl(main)
  if (format === 'gltf') {
    const json = JSON.parse(new TextDecoder().decode(main)) as { buffers?: { uri?: string }[]; images?: { uri?: string }[]; meshes?: { primitives: { mode?: number }[] }[] }
    for (const [list, mime] of [[json.buffers, () => 'application/octet-stream'], [json.images, mimeOf]] as const) {
      for (const item of list ?? []) {
        const bytes = item.uri === undefined ? undefined : side.get(item.uri)
        if (bytes) item.uri = dataUri(bytes, mime(item.uri!))
      }
    }
    stripGltfEdges(json)
    const url = blobUrl(JSON.stringify(json), 'model/gltf+json')
    if (hasGltfLines(json)) withLines.add(url)
    return url
  }
  const { colladaToGlb } = await import('./collada-to-glb')
  const textures = new Map([...side].map(([name, bytes]) => [name, blobUrl(bytes as BlobPart, mimeOf(name))]))
  try {
    return glbUrl(new Uint8Array(await colladaToGlb(prepareCollada(new TextDecoder().decode(main)), textures)))
  } finally {
    textures.forEach((u) => URL.revokeObjectURL(u))
  }
}
