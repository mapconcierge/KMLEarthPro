import { overlayCorners, type FoundOverlay } from './overlay'
import type { CompositeItem } from './overlay-composite'
import { buildMips, MAX_ZOOM, maxZoomFor, OVERSAMPLE_ZOOM, overlayMapping, TILE_SIZE, type RGBA } from './overlay-tiles'
import { resolveIconHref } from './style'

// GroundOverlay を 1 つのラスターソースへ合成するときの、エンジンに依存しない部品（Navara と MapLibre が共有する）。
// 画像の読み込み・ミップ生成・タイルの PNG 化と、合成の 1 枚（CompositeItem）の組み立て。
// レイヤー・ソースの作成（Navara は Service Worker 経由、MapLibre は addProtocol）は、各エンジンのアダプターが行う。

/** 元画像の長辺の上限（px）。これを超えるとメモリを使いすぎるので、縮めて使う */
export const MAX_SOURCE_SIDE = 4096

/** 集合が変わってから作り直すまでの待ち（ms）。NetworkLink の読み込みで次々に変わるのを 1 回にまとめる */
export const REBUILD_DELAY_MS = 800
/**
 * MapLibre の作り直しの待ち（ms）。最後の追加から TRAILING、ただし変化が続いても最初の保留から MAX_WAIT を超えては待たない。
 * 階層 NetworkLink は、読み込みが数百 ms おきに波のように続くので、REBUILD_DELAY_MS（追加のたびにリセット）だと、
 * 連鎖が終わるまで何も更新されない。待ちを上限つきにすると、途中経過が出る（計測: 実画面の安定が 0.4〜0.6 秒早い。作り直しは約 2 倍）
 */
export const MAPLIBRE_REBUILD_TRAILING_MS = 300
export const MAPLIBRE_REBUILD_MAX_WAIT_MS = 800
/** 最初の 1 枚のときの待ち（ms）。何も描いていないので、待たずに作る（同じ tick の複数枚だけまとめる） */
export const FIRST_REBUILD_DELAY_MS = 30
/** 作り直したあと、古いレイヤーを残しておく時間（ms）。新しいタイルが届くまで、地図画像が消えないようにする */
export const OLD_LAYER_GRACE_MS = 1500

/** 合成に加える 1 枚（CompositeItem + そのソースが作るタイルの最大ズーム） */
export interface OverlayItem extends CompositeItem {
  /** 文書内の位置（FeaturePath を '/' で連結） */
  key?: string
  maxZoom: number
  /** 後始末済み（読み込み中に外されたら、読み終えても mips を持たない） */
  disposed?: boolean
}

/** 集合から外すとき、ミップを手放し、読み込み中のものが後から埋めないようにする */
export function disposeOverlayItem(item: OverlayItem): void {
  item.disposed = true
  item.mips.length = 0
}

let nextOrder = 0

/** 画像を RGBA で読む。外部（http(s)）の画像は CORS を許可していないと読めない（失敗したら例外）。大きすぎれば縮める */
export async function loadImage(url: string, tag: string): Promise<{ rgba: RGBA; width: number; height: number }> {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const bmp = await createImageBitmap(await res.blob())
  const k = Math.min(1, MAX_SOURCE_SIDE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * k))
  const h = Math.max(1, Math.round(bmp.height * k))
  if (k < 1) console.warn(`[${tag}] GroundOverlay の画像が大きいため ${bmp.width}×${bmp.height} → ${w}×${h} に縮めて使います`)
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h)
  const original = { width: bmp.width, height: bmp.height } // close() の後は 0 になる
  bmp.close()
  return { rgba: { data: data.data, width: w, height: h }, ...original }
}

/** RGBA のタイルを PNG にする */
export async function encodePng(px: Uint8ClampedArray): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
  canvas.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, TILE_SIZE, TILE_SIZE), 0, 0)
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
}

/**
 * 見える GroundOverlay 1 件から合成の 1 枚を作る（画像を読み、ミップを作る）。範囲が無い・画像を解決できない・読めないときは警告して null。
 * tag は警告の前置き（'Navara' / 'MapLibre'）
 */
export async function createOverlayItem(f: FoundOverlay, tag: string, resources?: Record<string, string>, baseUrl?: string): Promise<OverlayItem | null> {
  const name = f.overlay.name ?? f.path.join('/')
  const corners = overlayCorners(f.overlay)
  const mapping = corners && overlayMapping(corners)
  const url = resolveIconHref(f.overlay.href, resources, baseUrl)
  if (!corners || !mapping || !url) {
    console.warn(`[${tag}] GroundOverlay を描けません（${!url ? `画像 ${f.overlay.href ?? '(href なし)'} を解決できません` : '範囲がありません'}）:`, name)
    return null
  }
  let img: Awaited<ReturnType<typeof loadImage>>
  try {
    img = await loadImage(url, tag)
  } catch (err) {
    console.warn(`[${tag}] GroundOverlay の画像を読み込めません（CORS・404 など）: ${f.overlay.href}`, err)
    return null
  }
  return {
    corners,
    mapping,
    mips: buildMips(img.rgba),
    opacity: f.overlay.color?.opacity ?? 1,
    drawOrder: f.overlay.drawOrder ?? 0,
    order: nextOrder++,
    regions: f.regions,
    visible: true,
    maxZoom: maxZoomFor(corners, img.width, img.height) + OVERSAMPLE_ZOOM,
  }
}

/**
 * 画像を読まずに、合成の 1 枚を作る（遅延読み込み）。範囲・mapping・opacity・Region は KML だけで決まるので即作る。
 * 画像は、最初にそのタイルが要求されたとき ensureLoaded() が読む（同時の呼び出しは同じ Promise。失敗は 1 回だけ警告し、以後は描かない）。
 * 画像のサイズが分かるまで maxZoom は MAX_ZOOM（読み込み後に正確な値へ更新。ソースの maxzoom は次の作り直しで反映される）
 */
export function createLazyOverlayItem(f: FoundOverlay, tag: string, resources?: Record<string, string>, baseUrl?: string): OverlayItem | null {
  const name = f.overlay.name ?? f.path.join('/')
  const corners = overlayCorners(f.overlay)
  const mapping = corners && overlayMapping(corners)
  const url = resolveIconHref(f.overlay.href, resources, baseUrl)
  if (!corners || !mapping || !url) {
    console.warn(`[${tag}] GroundOverlay を描けません（${!url ? `画像 ${f.overlay.href ?? '(href なし)'} を解決できません` : '範囲がありません'}）:`, name)
    return null
  }
  let loading: Promise<boolean> | undefined
  const item: OverlayItem = {
    key: f.path.join('/'),
    corners,
    mapping,
    mips: [],
    opacity: f.overlay.color?.opacity ?? 1,
    drawOrder: f.overlay.drawOrder ?? 0,
    order: nextOrder++,
    regions: f.regions,
    visible: true,
    maxZoom: MAX_ZOOM,
    ensureLoaded: () =>
      (loading ??= (async () => {
        if (item.disposed) return false
        try {
          const img = await loadImage(url, tag)
          if (item.disposed) return false
          item.mips.push(...buildMips(img.rgba))
          item.maxZoom = maxZoomFor(corners, img.width, img.height) + OVERSAMPLE_ZOOM
          return true
        } catch (err) {
          console.warn(`[${tag}] GroundOverlay の画像を読み込めません（CORS・404 など）: ${f.overlay.href}`, err)
          return false
        }
      })()),
  }
  return item
}
