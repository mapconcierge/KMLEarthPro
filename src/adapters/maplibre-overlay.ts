import { addProtocol, type Map as MlMap } from 'maplibre-gl'
import { groundOverlays } from '../kml/overlay'
import { compositeTileAsync } from '../kml/overlay-composite'
import { createLazyOverlayItem, disposeOverlayItem, encodePng, FIRST_REBUILD_DELAY_MS, MAPLIBRE_REBUILD_MAX_WAIT_MS, MAPLIBRE_REBUILD_TRAILING_MS, OLD_LAYER_GRACE_MS, type OverlayItem } from '../kml/overlay-compositor'
import { MAX_ZOOM, TILE_SIZE } from '../kml/overlay-tiles'

// MapLibre で GroundOverlay（地図画像）を描く。画像ごとに source + layer を足すと、階層タイルの KML（数百枚）でレイヤーが爆発し、
// 地形（terrain）への貼り付けがレイヤー数 × 画面内のタイル数で重くなる（傾けた視点で数秒/フレームまで落ちるのを計測した）。
// そこで、Navara と同じく**全 GroundOverlay を 1 つのラスターソース・レイヤーに合成**する（src/kml/overlay-composite.ts）。
// タイルは addProtocol のカスタムプロトコルで、MapLibre が要求したときに、その場で描いて返す。
// MapLibre はタイルを画面の誤差（距離・傾き）で選ぶので、手前は細かく・遠方は粗くが自動で成り立つ。
// Region は表示範囲でなく、タイルのズームで判定する。集合が変わったら、世代つきの新しいソース・レイヤーに作り直す。

const PROTOCOL = 'kmlov'

interface Generation {
  id: string
}

/** Map ごとに 1 つ。全 GroundOverlay を 1 つのソース・レイヤーにまとめて持つ */
interface Compositor {
  map: MlMap
  items: Set<OverlayItem>
  current?: Generation
  retiring?: Generation
  retireTimer?: ReturnType<typeof setTimeout>
  timer?: ReturnType<typeof setTimeout>
  /** 保留中の変更が最初に起きた時刻（作り直しで解除） */
  pendingSince?: number
  /** 世代の ID → タイルの要求を受ける持ち主 */
}

const compositors = new WeakMap<MlMap, Compositor>()
/** 世代の ID → Compositor（addProtocol のハンドラーが、URL から持ち主を引く） */
const owners = new Map<string, Compositor>()
let registered = false
let genCounter = 0

/** 何も重ならないタイル。1 枚の透明 PNG を使い回す（バッファは転送されうるので、毎回コピーを返す） */
let emptyPng: ArrayBuffer | undefined
async function emptyTile(): Promise<ArrayBuffer> {
  emptyPng ??= await encodePng(new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4))
  return emptyPng.slice(0)
}

function ensureProtocol(): void {
  if (registered) return
  registered = true
  addProtocol(PROTOCOL, async (params) => {
    const m = /^kmlov:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url)
    const c = m && owners.get(m[1])
    const px = c && m ? await compositeTileAsync(c.items, +m[2], +m[3], +m[4]) : null
    return { data: px ? await encodePng(px) : await emptyTile() }
  })
}

function compositorOf(map: MlMap): Compositor {
  let c = compositors.get(map)
  if (!c) compositors.set(map, (c = { map, items: new Set() }))
  return c
}

function retire(c: Compositor, g: Generation): void {
  if (c.map.getLayer(g.id)) c.map.removeLayer(g.id) // レイヤー → ソースの順
  if (c.map.getSource(g.id)) c.map.removeSource(g.id)
  owners.delete(g.id)
}

function flushRetiring(c: Compositor): void {
  clearTimeout(c.retireTimer)
  if (c.retiring) retire(c, c.retiring)
  c.retiring = undefined
}

/** 現在の集合から、新しいソース・レイヤーを作る。古いものは、新しいタイルが届くまで少し残してから消す。beforeId は、画像を敷くレイヤーの位置（KML のベクターの下） */
function rebuild(c: Compositor, beforeId: () => string | undefined): void {
  c.pendingSince = undefined
  flushRetiring(c)
  const old = c.current
  c.current = undefined
  const items = [...c.items]
  if (items.length > 0) {
    const id = `kml-overlays-${++genCounter}`
    owners.set(id, c)
    c.map.addSource(id, {
      type: 'raster',
      tiles: [`${PROTOCOL}://${id}/{z}/{x}/{y}`],
      tileSize: TILE_SIZE,
      minzoom: 0,
      maxzoom: Math.min(MAX_ZOOM, Math.max(...items.map((i) => i.maxZoom))),
    })
    const before = beforeId()
    c.map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0 } }, before && c.map.getLayer(before) ? before : undefined)
    c.current = { id }
  }
  if (old) {
    c.retiring = old
    c.retireTimer = setTimeout(() => flushRetiring(c), OLD_LAYER_GRACE_MS)
  }
}

let beforeIdOf: () => string | undefined = () => undefined
/** 画像のレイヤーを敷く位置（KML のベクターレイヤーの最下）を返す関数を、アダプターが設定する */
export function setOverlayBeforeId(fn: () => string | undefined): void {
  beforeIdOf = fn
}

function schedule(c: Compositor): void {
  clearTimeout(c.timer)
  // まだ何も描いていないとき（最初の 1 枚）は待たずに作る
  if (!c.current) {
    c.pendingSince = undefined
    c.timer = setTimeout(() => rebuild(c, beforeIdOf), FIRST_REBUILD_DELAY_MS)
    return
  }
  // すでに描いているときは、変化をまとめるために待つ。ただし、変化が続いても、最初の保留から MAX_WAIT を超えては待たない
  const now = Date.now()
  c.pendingSince ??= now
  const wait = Math.max(0, Math.min(MAPLIBRE_REBUILD_TRAILING_MS, c.pendingSince + MAPLIBRE_REBUILD_MAX_WAIT_MS - now))
  c.timer = setTimeout(() => rebuild(c, beforeIdOf), wait)
}

/** 文書ごとの取っ手（後始末用）。画像の読み込み中に文書が消えたら、読み込み後に捨てる */
const handlesByDoc = new Map<string, { items: OverlayItem[]; removed: boolean }>()

/** 文書の見える GroundOverlay を、Map の共有の合成レイヤーへ加える（画像は読み込めたものから順に加わる） */
export async function addMapLibreOverlays(map: MlMap, docId: string, doc: Parameters<typeof groundOverlays>[0], resources?: Record<string, string>, baseUrl?: string): Promise<void> {
  const found = groundOverlays(doc).filter((f) => f.visible)
  if (found.length === 0) return
  ensureProtocol()
  const c = compositorOf(map)
  const entry = { items: [] as OverlayItem[], removed: false }
  handlesByDoc.set(docId, entry)
  for (const f of found) {
    const item = createLazyOverlayItem(f, 'MapLibre', resources, baseUrl)
    if (!item) continue
    if (entry.removed) {
      disposeOverlayItem(item)
      continue
    }
    entry.items.push(item)
    c.items.add(item)
    schedule(c)
  }
}

/** 時間の範囲外の GroundOverlay を隠す。keys は表示する地物の位置（null は全部） */
export function setMapLibreOverlayKeys(map: MlMap, docId: string, keys: Set<string> | null): void {
  const c = compositors.get(map)
  let changed = false
  for (const item of handlesByDoc.get(docId)?.items ?? []) {
    const hidden = !!keys && !keys.has(item.key ?? '')
    if (!!item.hidden !== hidden) changed = true
    item.hidden = hidden
  }
  if (c && changed) schedule(c)
}

/** 文書の GroundOverlay を集合から外す（作り直しを予約する） */
export function removeMapLibreOverlays(map: MlMap, docId: string): void {
  const entry = handlesByDoc.get(docId)
  if (!entry) return
  entry.removed = true
  handlesByDoc.delete(docId)
  const c = compositors.get(map)
  if (!c) return
  let changed = false
  for (const item of entry.items) {
    disposeOverlayItem(item)
    if (c.items.delete(item)) changed = true
  }
  if (changed) schedule(c)
}
