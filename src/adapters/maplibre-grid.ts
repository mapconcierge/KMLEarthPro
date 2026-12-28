import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Grid } from '../kml/grid'
import { GRID_LINE_COLOR, GRID_LINE_OPACITY, GRID_LINE_WIDTH, GRID_TEXT_COLOR } from './grid-layer'

const LINES = 'app-grid-lines'
const LABELS = 'app-grid-labels'

/** グリッドを描く（null は消す）。スタイルの読み込み後に呼ぶ */
export function setMapLibreGrid(map: MapLibreMap, grid: Grid | null): void {
  const lines = { type: 'FeatureCollection' as const, features: (grid?.lines ?? []).map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })) }
  const labels = { type: 'FeatureCollection' as const, features: (grid?.labels ?? []).map((l) => ({ type: 'Feature' as const, properties: { text: l.text }, geometry: { type: 'Point' as const, coordinates: [l.lng, l.lat] } })) }
  if (map.getSource(LINES)) {
    ;(map.getSource(LINES) as GeoJSONSource).setData(lines)
    ;(map.getSource(LABELS) as GeoJSONSource).setData(labels)
    return
  }
  if (!grid) return
  map.addSource(LINES, { type: 'geojson', data: lines })
  map.addSource(LABELS, { type: 'geojson', data: labels })
  map.addLayer({ id: LINES, type: 'line', source: LINES, paint: { 'line-color': GRID_LINE_COLOR, 'line-opacity': GRID_LINE_OPACITY, 'line-width': GRID_LINE_WIDTH } })
  map.addLayer({
    id: LABELS,
    type: 'symbol',
    source: LABELS,
    layout: { 'text-field': ['get', 'text'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
    paint: { 'text-color': GRID_TEXT_COLOR, 'text-halo-color': '#000000', 'text-halo-width': 1.5 },
  })
}
