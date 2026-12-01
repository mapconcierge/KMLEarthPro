import type ThreeView from '@navaramap/three'
import type { Source } from '@navaramap/three'
import type { DefaultDescriptions } from '@navaramap/three-default-plugin'
import { groundOverlays, overlayCorners } from '../kml/overlay'
import { buildMips, MAX_ZOOM, maxZoomFor, OVERSAMPLE_ZOOM, overlayMapping, renderTile, tileTouches, TILE_SIZE, type RGBA } from '../kml/overlay-tiles'
import { resolveIconHref } from '../kml/style'
import type { KmlDocument } from '../kml/types'
import { ensureAppServiceWorker, overlayTileUrl, registerOverlayOwner } from '../sw/appServiceWorker'

// Navara で GroundOverlay（地図画像）を描く。Navara には 1 枚画像を貼る手段が無いので、画像を XYZ タイルに切り出して
// raster-tile のソースとして渡す。タイルは Service Worker が要求を横取りし（src/sw/tile-relay.js）、ここ（ページ）が
// その場で描いて返す。raster レイヤーは Navara 標準の「地表に貼る」仕組みなので、地形・楕円体のどちらにも沿う。
// 色は、Navara の描画全体の特性でくすむ（他のレイヤーと同じ）。altitude / altitudeMode は無視して地表に貼る。

type View = ThreeView<DefaultDescriptions>

/** 元画像の長辺の上限（px）。これを超えるとメモリを使いすぎるので、縮めて使う */
export const MAX_SOURCE_SIDE = 4096

export interface NavaraOverlay {
  /** 文書内の位置（FeaturePath を '/' で連結。visiblePlacemarkKeys の集合と照合する） */
  key: string
  source: Source
  layerId: string
  /** 設定の置き換え（Region・visibility による show の切替）に使う */
  layer: { update(config: never): void }
  config: { type: 'raster'; source: Source; raster: { opacity: number; show: boolean } }
  /** 持ち主の解除と、画像の解放 */
  dispose(): void
}

/** 画像を RGBA で読む。外部（http(s)）の画像は CORS を許可していないと読めない（失敗したら例外）。大きすぎれば縮める */
async function loadImage(url: string): Promise<{ rgba: RGBA; width: number; height: number }> {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const bmp = await createImageBitmap(await res.blob())
  const k = Math.min(1, MAX_SOURCE_SIDE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * k))
  const h = Math.max(1, Math.round(bmp.height * k))
  if (k < 1) console.warn(`[Navara] GroundOverlay の画像が大きいため ${bmp.width}×${bmp.height} → ${w}×${h} に縮めて使います`)
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h)
  const original = { width: bmp.width, height: bmp.height } // close() の後は 0 になる
  bmp.close()
  return { rgba: { data: data.data, width: w, height: h }, ...original }
}

/** RGBA のタイルを PNG にする */
async function encodePng(px: Uint8ClampedArray): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
  canvas.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, TILE_SIZE, TILE_SIZE), 0, 0)
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
}

/**
 * 文書の GroundOverlay（見えるもの）を、raster-tile のソース + raster レイヤーとして足す。drawOrder の昇順（同じなら文書内の順）。
 * 呼び出し側（addKmlToNavara）は、描画順が追加順なので、ベクターより前に呼ぶ。
 * Service Worker が使えない環境では、描かずに警告して空を返す。範囲の無いもの・画像を引けないものも、描かずに警告する
 */
export async function addGroundOverlaysToNavara(view: View, doc: KmlDocument, resources?: Record<string, string>, baseUrl?: string): Promise<NavaraOverlay[]> {
  const found = groundOverlays(doc)
    .filter((f) => f.visible)
    .map((f, order) => ({ f, order }))
    .sort((a, b) => (a.f.overlay.drawOrder ?? 0) - (b.f.overlay.drawOrder ?? 0) || a.order - b.order)
  if (found.length === 0) return []
  if (!(await ensureAppServiceWorker())) {
    console.warn(
      `[Navara] GroundOverlay ${found.length} 件を描けません（Service Worker が使えない環境です。HTTPS か localhost で、ブラウザが Service Worker を許可している必要があります。MapLibre・CesiumJS では描きます）`,
    )
    return []
  }
  const out: NavaraOverlay[] = []
  for (const { f } of found) {
    const name = f.overlay.name ?? f.path.join('/')
    const corners = overlayCorners(f.overlay)
    const mapping = corners && overlayMapping(corners)
    const url = resolveIconHref(f.overlay.href, resources, baseUrl)
    if (!corners || !mapping || !url) {
      console.warn(`[Navara] GroundOverlay を描けません（${!url ? `画像 ${f.overlay.href ?? '(href なし)'} を解決できません` : '範囲がありません'}）:`, name)
      continue
    }
    let img: Awaited<ReturnType<typeof loadImage>>
    try {
      img = await loadImage(url)
    } catch (err) {
      console.warn(`[Navara] GroundOverlay の画像を読み込めません（CORS・404 など）: ${f.overlay.href}`, err)
      continue
    }
    const mips = buildMips(img.rgba)
    const id = crypto.randomUUID()
    const dispose = registerOverlayOwner(id, async ({ z, x, y }) => {
      // 範囲と重ならないタイルは、描かずに「持ち主ではない」を返す（SW が透明な PNG にする）
      if (!tileTouches(z, x, y, corners)) return null
      return encodePng(renderTile(mips, mapping, corners, z, x, y))
    })
    const opacity = f.overlay.color?.opacity ?? 1
    const source = view.addSource({ type: 'raster-tile', url: overlayTileUrl(id), maxZoom: Math.min(MAX_ZOOM, maxZoomFor(corners, img.width, img.height) + OVERSAMPLE_ZOOM) } as never)
    const config = { type: 'raster' as const, source, raster: { opacity, show: true } }
    const layer = view.addLayer(config as never)
    out.push({
      key: f.path.join('/'),
      source,
      layerId: layer.id,
      layer: layer as unknown as NavaraOverlay['layer'],
      config,
      dispose: () => {
        dispose()
        mips.length = 0
      },
    })
  }
  return out
}

/** Region・visibility による表示切替。keys は visiblePlacemarkKeys の結果（見える kmlPath の集合）。null なら全部見せる */
export function setNavaraOverlayVisibleKeys(overlays: NavaraOverlay[], keys: Set<string> | null): void {
  for (const o of overlays) {
    const show = keys === null || keys.has(o.key)
    if (o.config.raster.show === show) continue
    o.config.raster.show = show
    o.layer.update({ ...o.config, raster: { ...o.config.raster } } as never)
  }
}

/** レイヤー → ソースの順に消し（レイヤーが参照している間はソースを消せない）、持ち主を解除する */
export function removeNavaraOverlays(view: View, overlays: NavaraOverlay[]): void {
  for (const o of overlays) {
    view.deleteLayerById(o.layerId)
    o.source.delete()
    o.dispose()
  }
}
