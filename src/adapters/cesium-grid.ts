// CesiumJS のグリッド。線は、地表の画像（ImageryLayer のタイル）として描く。
// 地表に貼る polyline（clampToGround）は、裏で非同期に組み立てるので、カメラを動かして作り直すたびに表示が遅れる・消える。
// 画像のタイルは、組み立てが要らず、地形にそのまま沿い、クリックの対象にもならない

import type { Entity, ImageryLayer, ImageryProvider, Viewer } from 'cesium'
import type { Grid } from '../kml/grid'
import { GRID_LINE_COLOR, GRID_LINE_OPACITY, GRID_LINE_WIDTH, GRID_TEXT_COLOR } from './grid-layer'

const gridEntities = new WeakSet<Entity>()

/** グリッドのラベルか（クリックの判定や選択の対象にしない） */
export const isCesiumGridEntity = (entity: Entity) => gridEntities.has(entity)

const TILE_SIZE = 256
/** タイルの画像は縮小して表示されるので、ほかのエンジンの線より太く描く */
const LINE_PX = GRID_LINE_WIDTH * 1.7
/** 差し替え前の線を、新しい線が描けるまで残す時間の上限（ms） */
const SWAP_TIMEOUT_MS = 1000

/** 経度・緯度の線を、緯度経度（plate carrée）のタイルに描く */
function lineProvider(Cesium: typeof import('cesium'), lines: Grid['lines']): ImageryProvider {
  const tilingScheme = new Cesium.GeographicTilingScheme()
  const boxes = lines.map((line) => {
    const lngs = line.map((p) => p[0])
    const lats = line.map((p) => p[1])
    return { line, west: Math.min(...lngs), east: Math.max(...lngs), south: Math.min(...lats), north: Math.max(...lats) }
  })
  const blank = document.createElement('canvas')
  blank.width = blank.height = 1
  const draw = (x: number, y: number, level: number): HTMLCanvasElement => {
    const r = tilingScheme.tileXYToRectangle(x, y, level)
    const [west, south, east, north] = [r.west, r.south, r.east, r.north].map(Cesium.Math.toDegrees)
    const kx = TILE_SIZE / (east - west)
    const ky = TILE_SIZE / (north - south)
    // タイルの端の線が切れないように、線の太さぶん外まで拾う
    const mx = LINE_PX / kx
    const my = LINE_PX / ky
    let canvas: HTMLCanvasElement | null = null
    let ctx: CanvasRenderingContext2D | null = null
    for (const b of boxes) {
      if (b.south > north + my || b.north < south - my) continue
      // 日付変更線をまたぐ範囲の線は、経度が ±180° を超える
      for (const shift of [-360, 0, 360]) {
        if (b.west + shift > east + mx || b.east + shift < west - mx) continue
        if (!ctx) {
          canvas = document.createElement('canvas')
          canvas.width = canvas.height = TILE_SIZE
          ctx = canvas.getContext('2d')!
          ctx.strokeStyle = GRID_LINE_COLOR
          ctx.lineWidth = LINE_PX
          ctx.beginPath()
        }
        b.line.forEach(([lng, lat], i) => ctx![i ? 'lineTo' : 'moveTo']((lng + shift - west) * kx, (north - lat) * ky))
      }
    }
    ctx?.stroke()
    return canvas ?? blank
  }
  return {
    tileWidth: TILE_SIZE,
    tileHeight: TILE_SIZE,
    minimumLevel: 0,
    maximumLevel: 20,
    tilingScheme,
    rectangle: tilingScheme.rectangle,
    hasAlphaChannel: true,
    errorEvent: new Cesium.Event(),
    credit: undefined,
    proxy: undefined,
    tileDiscardPolicy: undefined,
    getTileCredits: () => [],
    pickFeatures: () => undefined,
    requestImage: (x: number, y: number, level: number) => Promise.resolve(draw(x, y, level)),
  } as unknown as ImageryProvider
}

/** グリッドを描く関数を作る（null は消す） */
export function cesiumGrid(Cesium: typeof import('cesium'), viewer: Viewer): (grid: Grid | null) => void {
  const labels: Entity[] = []
  let layer: ImageryLayer | null = null
  let shownLines = ''
  /** 差し替えの途中。その間に来た内容は、最後のものだけを、あとで描く */
  let swapping = false
  let queued: Grid | null | undefined

  // ベースマップを切り替えても、線は上に保つ
  viewer.imageryLayers.layerAdded.addEventListener((added: ImageryLayer) => {
    if (layer && added !== layer) viewer.imageryLayers.raiseToTop(layer)
  })

  const drawLabels = (grid: Grid | null) => {
    const list = grid?.labels ?? []
    list.forEach((l, i) => {
      if (!labels[i]) {
        const entity = viewer.entities.add({
          label: {
            font: '12px sans-serif',
            fillColor: Cesium.Color.fromCssColorString(GRID_TEXT_COLOR),
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            // 地形に少し埋まっても読めるようにする（地球の裏側は、隠れる距離にする）
            disableDepthTestDistance: 50_000,
          },
        })
        gridEntities.add(entity)
        labels.push(entity)
      }
      const entity = labels[i]
      entity.position = new Cesium.ConstantPositionProperty(Cesium.Cartesian3.fromDegrees(l.lng, l.lat))
      entity.label!.text = new Cesium.ConstantProperty(l.text)
      entity.show = true
    })
    for (let i = list.length; i < labels.length; i++) labels[i].show = false
  }

  /** 新しい線が描けたら、前の線を外す */
  const retire = (old: ImageryLayer) => {
    swapping = true
    let frames = 0
    const done = () => {
      if (!swapping) return
      swapping = false
      clearTimeout(timer)
      off()
      if (viewer.isDestroyed()) return
      viewer.imageryLayers.remove(old, true)
      viewer.scene.requestRender()
      if (queued !== undefined) {
        const next = queued
        queued = undefined
        apply(next)
      }
    }
    const off = viewer.scene.postRender.addEventListener(() => {
      // タイルを要求してから読み終えるまで、数フレームかかる
      if (++frames > 3 && viewer.scene.globe.tilesLoaded) done()
    })
    const timer = setTimeout(done, SWAP_TIMEOUT_MS)
  }

  const apply = (grid: Grid | null) => {
    drawLabels(grid)
    const key = grid?.lines.length ? JSON.stringify(grid.lines) : ''
    if (key !== shownLines) {
      shownLines = key
      const old = layer
      layer = null
      if (grid && key) {
        const next = new Cesium.ImageryLayer(lineProvider(Cesium, grid.lines), { alpha: GRID_LINE_OPACITY })
        viewer.imageryLayers.add(next)
        layer = next
        if (old) retire(old)
      } else if (old) viewer.imageryLayers.remove(old, true)
    }
    viewer.scene.requestRender()
  }

  return (grid) => {
    if (viewer.isDestroyed()) return
    if (swapping) queued = grid
    else apply(grid)
  }
}
