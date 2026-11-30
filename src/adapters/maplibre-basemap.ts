import type { Map as MlMap } from 'maplibre-gl'

// MapLibre のベースマップ（OpenFreeMap の Liberty スタイル）の表示・非表示。
// スタイルの読み込み直後（アプリが地形の陰影や KML のレイヤーを足す前）にあるレイヤーを「ベースマップ」とみなして控え、
// まとめて切り替える。アプリが足したレイヤー（mapterhorn-hillshade・kml-*）は対象外なので、地形と KML は隠れない。
// 建物（building・building-3d。ソースレイヤーが building のもの）は、「建物」のチェックでも切り替える
// （ベースマップが非表示のときは、建物も非表示）。

export interface BaseLayer {
  /** スタイルに最初からあった visibility（最初から非表示のものは、戻すときも非表示のまま） */
  original: 'visible' | 'none'
  /** 建物のレイヤー（ソースレイヤーが building） */
  building: boolean
}
export type BaseLayers = Map<string, BaseLayer>

/** いまスタイルにあるレイヤーを、元の visibility と、建物かどうかつきで控える */
export function captureBaseLayers(map: Pick<MlMap, 'getStyle'>): BaseLayers {
  const out: BaseLayers = new Map()
  for (const l of map.getStyle().layers) {
    out.set(l.id, {
      original: l.layout?.visibility === 'none' ? 'none' : 'visible',
      building: (l as { 'source-layer'?: string })['source-layer'] === 'building',
    })
  }
  return out
}

/**
 * 控えたレイヤーの表示を切り替える。basemap=false ならすべて隠す。basemap=true のときは、元の visibility に戻す
 * （ただし建物のレイヤーは、buildings=false なら隠す）。無くなったレイヤーは飛ばす
 */
export function setBasemapVisible(
  map: Pick<MlMap, 'getLayer' | 'setLayoutProperty'>,
  layers: BaseLayers,
  basemap: boolean,
  buildings = true,
): void {
  for (const [id, l] of layers) {
    if (!map.getLayer(id)) continue
    const show = basemap && (buildings || !l.building)
    map.setLayoutProperty(id, 'visibility', show ? l.original : 'none')
  }
}
