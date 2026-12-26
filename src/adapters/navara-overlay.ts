import type ThreeView from '@navaramap/three'
import type { Source } from '@navaramap/three'
import type { DefaultDescriptions } from '@navaramap/three-default-plugin'
import { groundOverlays } from '../kml/overlay'
import { compositeTileAsync } from '../kml/overlay-composite'
import { createLazyOverlayItem, disposeOverlayItem, encodePng, OLD_LAYER_GRACE_MS, REBUILD_DELAY_MS, type OverlayItem } from '../kml/overlay-compositor'
import { MAX_ZOOM } from '../kml/overlay-tiles'
import type { KmlDocument } from '../kml/types'
import { ensureAppServiceWorker, overlayTileUrl, registerOverlayOwner } from '../sw/appServiceWorker'

// Navara で GroundOverlay（地図画像）を描く。Navara には 1 枚画像を貼る手段が無いので、画像を XYZ タイルに切り出して
// raster-tile のソースとして渡す。タイルは Service Worker が要求を横取りし（src/sw/tile-relay.js）、ここ（ページ）が
// その場で描いて返す。raster レイヤーは Navara 標準の「地表に貼る」仕組みなので、地形・楕円体のどちらにも沿う。
// 色は、Navara の描画全体の特性でくすむ（他のレイヤーと同じ）。altitude / altitudeMode は無視して地表に貼る。
//
// Navara は地形に貼る raster レイヤーをシーン全体で 4 枚（基図を含め 5 枚）までしか持てず、`show:false` のレイヤーも数に入る
// （Navara 0.3.1 の実測）。階層タイルの KML は数百枚の GroundOverlay を持つので、**全オーバーレイを 1 つのソース・レイヤーに合成**する
// （src/kml/overlay-composite.ts）。オーバーレイの集合が変わるたびに、URL を変えた新しいソース・レイヤーに作り直す（タイルは URL でキャッシュされる）。
// Region は表示範囲でなく、タイルのズームで判定する（視点が動いても、タイルの内容が変わらないようにするため）。

type View = ThreeView<DefaultDescriptions>

type Item = OverlayItem

/** 呼び出し側が持つ 1 枚のオーバーレイの取っ手（後始末用） */
export interface NavaraOverlay {
  /** 文書内の位置（FeaturePath を '/' で連結） */
  key: string
  /** 時間の範囲外なら隠す */
  setHidden(hidden: boolean): void
  /** 持ち主の解除と、画像の解放 */
  dispose(): void
}

interface Generation {
  layerId: string
  source: Source
  unregister: () => void
}

/** View ごとに 1 つ。全 GroundOverlay を 1 つのソース・レイヤーにまとめて持つ */
interface Compositor {
  view: View
  items: Set<Item>
  current?: Generation
  retiring?: Generation
  retireTimer?: ReturnType<typeof setTimeout>
  timer?: ReturnType<typeof setTimeout>
}

const compositors = new WeakMap<View, Compositor>()

function retire(c: Compositor, g: Generation): void {
  c.view.deleteLayerById(g.layerId) // レイヤーが参照している間はソースを消せないので、レイヤー → ソースの順
  g.source.delete()
  g.unregister()
}

function flushRetiring(c: Compositor): void {
  clearTimeout(c.retireTimer)
  if (c.retiring) retire(c, c.retiring)
  c.retiring = undefined
}

/** 現在の集合から、新しいソース・レイヤーを作る。古いものは、新しいタイルが届くまで少し残してから消す */
function rebuild(c: Compositor): void {
  flushRetiring(c) // 残してあるものがあれば先に消す（レイヤーの枚数を増やさない）
  const old = c.current
  c.current = undefined
  const items = [...c.items]
  if (items.length > 0) {
    const id = crypto.randomUUID()
    const unregister = registerOverlayOwner(id, async ({ z, x, y }) => {
      const px = await compositeTileAsync(c.items, z, x, y)
      return px ? encodePng(px) : null
    })
    const source = addTileSource(c.view, id, Math.max(...items.map((i) => i.maxZoom)))
    const layer = c.view.addLayer({ type: 'raster', source, raster: { opacity: 1, show: true } } as never)
    c.current = { layerId: layer.id, source, unregister }
  }
  if (old) {
    c.retiring = old
    c.retireTimer = setTimeout(() => flushRetiring(c), OLD_LAYER_GRACE_MS)
  }
}

function addTileSource(view: View, id: string, maxZoom: number): Source {
  return view.addSource({ type: 'raster-tile', url: overlayTileUrl(id), maxZoom: Math.min(MAX_ZOOM, maxZoom) } as never)
}

function schedule(c: Compositor): void {
  clearTimeout(c.timer)
  // 最初の 1 枚も待つ（Navara は、地形・ビューの準備ができる前に作ると、タイルが描かれないことがあったため。待たない版は E2E が不安定だった）
  c.timer = setTimeout(() => {
    c.timer = undefined
    rebuild(c)
  }, REBUILD_DELAY_MS)
}

function compositorOf(view: View): Compositor {
  let c = compositors.get(view)
  if (!c) compositors.set(view, (c = { view, items: new Set() }))
  return c
}

/**
 * 文書の GroundOverlay（見えるもの）を、View の共有の合成レイヤーへ加える（画像を読んでミップを作り、集合が変わったら作り直しを予約する）。
 * Service Worker が使えない環境では、描かずに警告して空を返す。範囲の無いもの・画像を引けないものも、描かずに警告する
 */
export async function addGroundOverlaysToNavara(view: View, doc: KmlDocument, resources?: Record<string, string>, baseUrl?: string): Promise<NavaraOverlay[]> {
  const found = groundOverlays(doc).filter((f) => f.visible)
  if (found.length === 0) return []
  if (!(await ensureAppServiceWorker())) {
    console.warn(
      `[Navara] GroundOverlay ${found.length} 件を描けません（Service Worker が使えない環境です。HTTPS か localhost で、ブラウザが Service Worker を許可している必要があります。MapLibre・CesiumJS では描きます）`,
    )
    return []
  }
  const c = compositorOf(view)
  const out: NavaraOverlay[] = []
  for (const f of found) {
    const item = createLazyOverlayItem(f, 'Navara', resources, baseUrl)
    if (!item) continue
    c.items.add(item)
    schedule(c)
    out.push({
      key: f.path.join('/'),
      setHidden: (hidden) => {
        if (!!item.hidden === hidden) return
        item.hidden = hidden
        // 再生中は変化が続くので、待ちを延ばさない（延ばすと、止まるまで描き直されない）
        if (c.timer === undefined) schedule(c)
      },
      dispose: () => {
        disposeOverlayItem(item)
        if (!c.items.delete(item)) return
        schedule(c)
      },
    })
  }
  return out
}

/** 取っ手の後始末（集合から外し、作り直しを予約する。最後の 1 枚なら、レイヤーも消える） */
export function removeNavaraOverlays(_view: View, overlays: NavaraOverlay[]): void {
  for (const o of overlays) o.dispose()
}
