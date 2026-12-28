import type ThreeView from '@navaramap/three'
import { Color, type FeatureEvaluator } from '@navaramap/three'
import type { DefaultDescriptions } from '@navaramap/three-default-plugin'
import type { Grid } from '../kml/grid'
import { ensureFont, FONT_FAMILY, removeKmlFromNavara, type NavaraKml } from './navara-kml'
import { GRID_LINE_COLOR, GRID_LINE_OPACITY, GRID_LINE_WIDTH, GRID_TEXT_COLOR } from './grid-layer'

type View = ThreeView<DefaultDescriptions>

/** グリッドを描く関数を作る（null は消す）。内容が変わるたびに、レイヤを作り直す */
export function navaraGrid(view: View): (grid: Grid | null) => void {
  let shown: NavaraKml | null = null
  let run = 0
  return (grid) => {
    const seq = ++run
    void ensureFont(view)
      .catch((e: unknown) => console.warn('[Navara] font load failed:', e))
      .then(() => {
        if (seq !== run) return
        if (shown) removeKmlFromNavara(view, shown)
        shown = null
        if (grid && (grid.lines.length || grid.labels.length)) {
          const source = view.addSource({
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features: [
                ...grid.lines.map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })),
                ...grid.labels.map((l) => ({ type: 'Feature' as const, properties: { text: l.text }, geometry: { type: 'Point' as const, coordinates: [l.lng, l.lat] } })),
              ],
            },
          })
          const layer = view.addLayer({
            type: 'vector',
            source,
            polyline: { clampToGround: true, transparent: true, width: GRID_LINE_WIDTH },
            point: { clampToGround: true, size: 0 },
            text: { font: FONT_FAMILY, clampToGround: true, depthTest: false, sizeInMeters: false, size: 16, declutter: false, center: { x: 0.5, y: 0.5 }, color: new Color().setStyle(GRID_TEXT_COLOR), outlineColor: new Color().setStyle('#000000'), outlineOpacity: 1, outlineWidth: 4 },
          } as never)
          const style = (e: FeatureEvaluator) =>
            e.evaluate(({ properties, meshGeomType }) => {
              const text = typeof properties?.text === 'string' ? properties.text : ''
              if (meshGeomType === 'polyline') return { color: new Color().setStyle(GRID_LINE_COLOR), opacity: GRID_LINE_OPACITY, width: GRID_LINE_WIDTH }
              if (meshGeomType === 'text') return { text, show: text !== '' }
              if (meshGeomType === 'point') return { show: false }
              return {}
            })
          layer.on('featureCreated', ({ evaluator }) => style(evaluator))
          shown = { parts: [{ source, layerId: layer.id, layer }], visibleKeys: null, overlays: [] }
        }
        view.forceUpdate()
      })
  }
}
