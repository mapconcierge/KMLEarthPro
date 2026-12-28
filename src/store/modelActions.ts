// 3D モデルの追加・編集の操作（ファイルの取り込み、下書きの開始と確定）
import { modelRefs } from '../kml/doc-edit'
import { featureAtPath, type FeaturePath } from '../kml/target'
import { dirOf, joinPath, MAX_MODEL_BYTES } from '../kml/model-asset'
import type { ModelAlias, ModelGeom, Placemark } from '../kml/types'
import { useKmlStore } from './kmlStore'
import { useModelDraft, type ModelDraft, type ModelTarget } from './modelDraftStore'
import { t } from '../i18n'

export const DEFAULT_MODEL_NAME = '無題 - 3Dモデル'
export const MODEL_ACCEPT = '.glb,.gltf,.dae,.bin,.png,.jpg,.jpeg,.webp,.gif,.ktx2,.tga'

export const defaultModelGeom = (at: { lng: number; lat: number }): ModelGeom => ({
  type: 'Model',
  coordinates: [at.lng, at.lat, 0],
  altitudeMode: 'relativeToGround',
  heading: 0,
  tilt: 0,
  roll: 0,
  scale: { x: 1, y: 1, z: 1 },
  aliases: [],
})

const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
const baseName = (s: string) => s.split(/[/\\]/).pop()!.normalize('NFC')

export interface ModelFiles {
  href: string
  files: Record<string, Uint8Array>
  aliases: ModelAlias[]
  /** 選んだファイルの中に無かった参照 */
  missing: string[]
  /** モデルのファイル名（拡張子なし） */
  stem: string
}

/**
 * 選んだファイル（モデル 1 つと、テクスチャ・バッファ）を、KMZ に入れる配置にする。ブラウザの選択ではフォルダが分からないので、
 * モデルが参照している相対パスの位置に、同じ名前のファイルを置く。絶対パスの参照は、ResourceMap の Alias で対応づける
 */
export function arrangeModelFiles(picked: { name: string; bytes: Uint8Array }[], existing: Record<string, Uint8Array> = {}): ModelFiles {
  const main = ['glb', 'gltf', 'dae'].map((ext) => picked.find((f) => f.name.toLowerCase().endsWith(`.${ext}`))).find((f) => !!f)
  if (!main) throw new Error(t('モデルのファイル（.glb・.gltf・.dae）が選ばれていません'))
  if (picked.reduce((n, f) => n + f.bytes.length, 0) > MAX_MODEL_BYTES) throw new Error(t('ファイルが大きすぎます（合計の上限 {0} MB）', MAX_MODEL_BYTES / 1024 / 1024))

  const stem = baseName(main.name).replace(/\.[^.]+$/, '')
  let root = `models/${stem}/`
  for (let n = 2; Object.keys(existing).some((p) => p.startsWith(root)); n++) root = `models/${stem}-${n}/`

  const isText = !main.name.toLowerCase().endsWith('.glb')
  const refs = isText ? [...new Set(modelRefs(main.name, new TextDecoder().decode(main.bytes)).map(unescapeXml))].filter((r) => !/^(https?|data):/i.test(r)) : []
  const relative = refs.filter((r) => !/^([a-z]:|\/|file:)/i.test(r))
  // `../` で上へ出る参照があれば、モデルを 1 段ずつ深い場所に置く
  const up = Math.max(0, ...relative.map((r) => r.replace(/^\.\//, '').match(/^(\.\.\/)*/)![0].length / 3))
  const href = `${root}${'m/'.repeat(up)}${baseName(main.name)}`

  const files: Record<string, Uint8Array> = { [href]: main.bytes }
  const aliases: ModelAlias[] = []
  const missing: string[] = []
  for (const ref of refs) {
    const file = picked.find((f) => baseName(f.name) === baseName(decode(ref)))
    if (!file) {
      missing.push(ref)
      continue
    }
    const path = relative.includes(ref) ? joinPath(dirOf(href), decode(ref)) : undefined
    if (path) files[path] = file.bytes
    else {
      const target = `${root}${baseName(file.name)}`
      files[target] = file.bytes
      aliases.push({ sourceHref: ref, targetHref: target })
    }
  }
  return { href, files, aliases, missing, stem }
}

/** ダイアログで選んだファイルを、下書きに入れる。戻り値は注意書き（無ければ ''） */
export async function chooseModelFiles(list: File[]): Promise<string> {
  const draft = useModelDraft.getState().draft
  if (!draft) return ''
  const target = draft.target
  const entry = target.kind === 'panel' ? undefined : useKmlStore.getState().entries.find((e) => e.id === target.entryId)
  const picked = await Promise.all(list.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
  const got = arrangeModelFiles(picked, entry?.files)
  const cur = useModelDraft.getState().draft
  if (!cur) return ''
  useModelDraft.getState().patch({
    files: got.files,
    geom: { ...cur.geom, link: { href: got.href }, aliases: got.aliases },
    ...(cur.name === t(DEFAULT_MODEL_NAME) || cur.name === '' ? { name: got.stem } : {}),
  })
  return got.missing.length ? t('参照しているファイルが選ばれていません: {0}（モデルと一緒に選んでください）', got.missing.join(', ')) : ''
}

export function startModelDraftAt(target: ModelTarget, at: { lng: number; lat: number }): void {
  useModelDraft.getState().start(target, defaultModelGeom(at))
}

/** 既存の <Model> の Placemark の下書き（編集）を作る。対象でなければ null */
export function modelOf(entryId: string, path: FeaturePath): { placemark: Placemark; geom: ModelGeom } | null {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && !entry.parent ? featureAtPath(entry.doc, path) : undefined
  return f?.kind === 'Placemark' && f.geometry?.type === 'Model' ? { placemark: f, geom: f.geometry } : null
}

export const canCommitModel = (d: ModelDraft): boolean => !!d.geom.link?.href
