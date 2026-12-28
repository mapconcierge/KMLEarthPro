import type { CustomDataSource, Entity, Viewer } from 'cesium'
import type { Grid } from '../kml/grid'
import { GRID_LINE_COLOR, GRID_LINE_OPACITY, GRID_LINE_WIDTH, GRID_TEXT_COLOR } from './grid-layer'

const gridEntities = new WeakSet<Entity>()

/** グリッドの線・ラベルか（クリックの判定や選択の対象にしない） */
export const isCesiumGridEntity = (entity: Entity) => gridEntities.has(entity)

/** グリッドを描く関数を作る（null は消す） */
export function cesiumGrid(Cesium: typeof import('cesium'), viewer: Viewer): (grid: Grid | null) => void {
  let source: CustomDataSource | null = null
  return (grid) => {
    if (viewer.isDestroyed()) return
    if (!source) {
      if (!grid) return
      source = new Cesium.CustomDataSource('grid')
      void viewer.dataSources.add(source)
    }
    const entities = source.entities
    entities.suspendEvents()
    entities.removeAll()
    const material = Cesium.Color.fromCssColorString(GRID_LINE_COLOR).withAlpha(GRID_LINE_OPACITY)
    for (const line of grid?.lines ?? []) {
      // 緯線は、大円ではなく、緯度を保つ線（RHUMB）でつなぐ
      gridEntities.add(entities.add({ polyline: { positions: Cesium.Cartesian3.fromDegreesArray(line.flat()), clampToGround: true, arcType: Cesium.ArcType.RHUMB, width: GRID_LINE_WIDTH, material } }))
    }
    for (const l of grid?.labels ?? []) {
      gridEntities.add(entities.add({
        position: Cesium.Cartesian3.fromDegrees(l.lng, l.lat),
        label: {
          text: l.text,
          font: '12px sans-serif',
          fillColor: Cesium.Color.fromCssColorString(GRID_TEXT_COLOR),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          // 地形に少し埋まっても読めるようにする（地球の裏側は、隠れる距離にする）
          disableDepthTestDistance: 50_000,
        },
      }))
    }
    entities.resumeEvents()
    viewer.scene.requestRender()
  }
}
