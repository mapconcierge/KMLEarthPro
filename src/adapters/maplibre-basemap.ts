import type { Map as MlMap } from 'maplibre-gl'

// MapLibre のベースマップ（OpenFreeMap の Liberty スタイル）の表示・非表示。
// スタイルの読み込み直後（アプリが地形の陰影や KML のレイヤーを足す前）にあるレイヤーを「ベースマップ」とみなして控え、
// まとめて切り替える。アプリが足したレイヤー（mapterhorn-hillshade・kml-*）は対象外なので、地形と KML は隠れない。

export type BaseLayers = Map<string, 'visible' | 'none'>

/** いまスタイルにあるレイヤーを、元の visibility つきで控える（スタイルに最初から非表示のものは、戻すときも非表示のまま） */
export function captureBaseLayers(map: Pick<MlMap, 'getStyle'>): BaseLayers {
  const out: BaseLayers = new Map()
  for (const l of map.getStyle().layers) out.set(l.id, l.layout?.visibility === 'none' ? 'none' : 'visible')
  return out
}

/** visible=false なら控えたレイヤーをすべて隠し、true なら元の visibility に戻す。無くなったレイヤーは飛ばす */
export function setBasemapVisible(map: Pick<MlMap, 'getLayer' | 'setLayoutProperty'>, layers: BaseLayers, visible: boolean): void {
  for (const [id, original] of layers) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? original : 'none')
  }
}
