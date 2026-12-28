// <Model> の描画の共通部分。ストア（文書・下書き・地形）から「描くモデルの一覧」を作り、エンジンごとの描画（ModelRenderer）に渡す
import { registerDebug } from '../debug'
import { loadModelAsset, type AssetContext } from '../kml/model-asset'
import { modelHeights, type ModelHeights } from '../kml/model-pose'
import { hasRegions, visiblePlacemarkKeys, type RegionView } from '../kml/region'
import { isFiltered, shownKeys } from '../store/shownFeatures'
import { useTimeStore } from '../store/timeStore'
import type { Feature, Geometry, KmlDocument, ModelGeom } from '../kml/types'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { useLayerStore } from '../store/layerStore'
import { exaggerate, useSettings } from '../store/settingsStore'
import { useModelDraft } from '../store/modelDraftStore'
import { geoidHeight, terrainHeight } from './geoid'

export interface ModelInstance extends ModelHeights {
  id: string
  url: string
  geom: ModelGeom
}

export interface ModelRenderer {
  /** 地形の起伏を、海面基準で拡大する（MapLibre） */
  mslTerrain?: boolean
  /** 描くモデルの一覧を、いまの状態にする（id が同じものは更新、無くなったものは削除） */
  sync: (list: ModelInstance[]) => void
  /** エンジンに合わせて、モデルの URL を作り直す（任意） */
  prepare?: (url: string) => Promise<string>
}

interface Spec {
  id: string
  geom: ModelGeom
  ctx: AssetContext
}

/**
 * 文書の中の、表示する <Model>。visibility=0 の地物と、その配下は除く。表示範囲（view）があれば、
 * 無効な Region（範囲外・LOD 対象外）の配下も除く。key は FeaturePath を '/' で連結
 */
export function documentModels(doc: KmlDocument, view?: RegionView | null, shown?: Set<string>): { key: string; geom: ModelGeom }[] {
  const active = shown ?? (view && hasRegions(doc) ? visiblePlacemarkKeys(doc, view) : undefined)
  const out: { key: string; geom: ModelGeom }[] = []
  const models = (g: Geometry): ModelGeom[] => (g.type === 'Model' ? [g] : g.type === 'MultiGeometry' ? g.geometries.flatMap(models) : [])
  const walk = (f: Feature, path: number[]) => {
    if (!f.visibility) return
    if (f.kind === 'Placemark') {
      if (active && !active.has(path.join('/'))) return
      if (f.geometry) models(f.geometry).forEach((geom, i) => out.push({ key: i ? `${path.join('/')}#${i}` : path.join('/'), geom }))
    } else if (f.kind === 'Folder' || f.kind === 'Document') f.children.forEach((c, i) => walk(c, [...path, i]))
  }
  walk(doc.root, [])
  return out
}

function specs(): Spec[] {
  const { entries, view } = useKmlStore.getState()
  const draft = useModelDraft.getState().draft
  const editing = draft?.target.kind === 'edit' ? `${draft.target.entryId}/${draft.target.path.join('/')}` : undefined
  const out: Spec[] = []
  for (const e of visibleEntries(entries)) {
    if (!e.doc) continue
    for (const { key, geom } of documentModels(e.doc, view, isFiltered(entries, e) ? shownKeys(entries, e, view) : undefined)) {
      if (`${e.id}/${key}` !== editing) out.push({ id: `${e.id}/${key}`, geom, ctx: { files: e.files, baseUrl: e.base?.url } })
    }
  }
  if (draft?.geom.link?.href) {
    const target = draft.target
    const e = target.kind === 'panel' ? undefined : entries.find((x) => x.id === target.entryId)
    out.push({ id: 'draft', geom: draft.geom, ctx: { files: { ...e?.files, ...draft.files }, baseUrl: e?.base?.url } })
  }
  return out
}

async function build({ id, geom, ctx }: Spec, { prepare, mslTerrain }: ModelRenderer): Promise<ModelInstance | null> {
  try {
    const terrainOn = useLayerStore.getState().terrain
    const [lng, lat] = geom.coordinates
    const [url, terrain, geoid] = await Promise.all([loadModelAsset(geom, ctx).then((u) => prepare?.(u) ?? u), terrainOn ? terrainHeight(lng, lat) : undefined, geoidHeight(lng, lat)])
    const ground = terrain === undefined ? undefined : exaggerate(terrain, mslTerrain ? geoid ?? 0 : 0)
    const heights = modelHeights(geom, terrainOn, ground, geoid ?? 0)
    if (id === 'draft') useModelDraft.getState().setDrawn(heights)
    return { id, url, geom, ...heights }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (id === 'draft') useModelDraft.getState().setError(message)
    else console.warn('[Model]', message)
    return null
  }
}

/** モデルの描画を始める。戻り値は、やめる関数 */
export function attachModels(renderer: ModelRenderer): () => void {
  let dirty = false
  let running = false
  let stopped = false
  // 作っている間に変化があれば、作り終えてから、もう一度だけ作り直す（ドラッグ中の変化をまとめる）
  const update = async () => {
    dirty = true
    if (running) return
    running = true
    while (dirty && !stopped) {
      dirty = false
      const list = (await Promise.all(specs().map((s) => build(s, renderer)))).filter((x): x is ModelInstance => !!x)
      if (stopped) break
      try {
        renderer.sync(list)
      } catch (err) {
        console.error('[Model] 描画に失敗:', err)
      }
      registerDebug('models', () => list)
    }
    running = false
  }
  const unsubscribe = [
    useKmlStore.subscribe((s, prev) => {
      // 表示範囲は、Region のある文書があるときだけ見る
      if (s.entries !== prev.entries || (s.view !== prev.view && s.entries.some((e) => e.doc && hasRegions(e.doc)))) void update()
    }),
    useTimeStore.subscribe((s, prev) => {
      if (s.range !== prev.range) void update()
    }),
    useLayerStore.subscribe((s, prev) => {
      if (s.terrain !== prev.terrain) void update()
    }),
    useSettings.subscribe((s, prev) => {
      if (s.exaggeration !== prev.exaggeration) void update()
    }),
    useModelDraft.subscribe((s, prev) => {
      if (s.draft !== prev.draft) void update()
    }),
  ]
  void update()
  return () => {
    stopped = true
    unsubscribe.forEach((f) => f())
  }
}
