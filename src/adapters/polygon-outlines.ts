import type { FeatureCollection, Position } from 'geojson'
import { levelRuns, square, WALL_WIDTH_M } from './altitude-geojson'

/** 壁の縦線（細い角柱）を作る頂点数の上限（これを超える面は、縦線を省く） */
const MAX_VERTICAL_EDGES = 300

type Props = Record<string, unknown>

/**
 * 面（Polygon）の輪郭線を、線（LineString）のフィーチャにする。Navara の面のマテリアルの輪郭線は、フィーチャごとに色・幅・表示を変えられないので、
 * KML の PolyStyle の outline（オン/オフ）と LineStyle（色・不透明度・幅）を、線のフィーチャとして描く（外周と内側の輪の、それぞれ 1 本）。
 * 同じ Placemark の kmlPath を持つので、クリックの選択・Region による表示切替は、面と同じに効く。名前（ラベル）は重ねないよう空にする。
 * - 地表に貼る面: 地表に貼る線
 * - 高度つきの面（elevated）: 頂点の高さに沿って浮かせた線（高さが一定の線の並びに分ける。levelRuns）
 * - 押し出した面（prism）: 上面（topHeight）と底面（baseHeight）の水平な線と、各頂点の壁の縦線。
 *   Navara の線は垂直にできないので、縦線は細い角柱（thin。幅は面の大きさの 0.2%、最小 WALL_WIDTH_M）で、輪郭線の色・不透明度で塗る
 * 点の落とし線・線の壁の細い角柱（thin）には、輪郭線を付けない
 */
export function polygonOutlines(fc: FeatureCollection): FeatureCollection['features'] {
  const out: FeatureCollection['features'] = []
  for (const f of fc.features) {
    const p = (f.properties ?? {}) as Props
    if (f.geometry?.type !== 'Polygon' || p.outline === false || p.thin === true) continue
    const base: Props = { ...p, name: '', iconHref: '', iconGroup: undefined, fillOpacity: 0, outlineOf: true }
    delete base.prism
    delete base.baseHeight
    delete base.topHeight
    const line = (coordinates: Position[], extra: Props = {}) =>
      out.push({ type: 'Feature', properties: { ...base, ...extra }, geometry: { type: 'LineString', coordinates } })
    for (const ring of f.geometry.coordinates) {
      if (p.prism === true) {
        const flat = ring.map((c) => [c[0], c[1]])
        line(flat, { elevated: true, lineHeight: p.topHeight })
        if (typeof p.baseHeight === 'number' && p.baseHeight < (p.topHeight as number)) line(flat, { elevated: true, lineHeight: p.baseHeight })
        // 壁の縦線（閉じた輪の最後の点は、最初と同じなので省く）
        const pts = flat.slice(0, -1)
        if (pts.length <= MAX_VERTICAL_EDGES) {
          const lngs = pts.map((c) => c[0])
          const lats = pts.map((c) => c[1])
          const mPerDegLat = 111_320
          const extentM = Math.hypot((Math.max(...lngs) - Math.min(...lngs)) * mPerDegLat * Math.cos((lats[0] * Math.PI) / 180), (Math.max(...lats) - Math.min(...lats)) * mPerDegLat)
          const width = Math.max(WALL_WIDTH_M, extentM * 0.002)
          for (const [lng, lat] of pts) {
            out.push({
              type: 'Feature',
              properties: { ...base, thin: true, prism: true, elevated: true, fillColor: p.lineColor, fillOpacity: p.lineOpacity ?? 1, baseHeight: p.baseHeight, topHeight: p.topHeight },
              geometry: { type: 'Polygon', coordinates: [square(lng, lat, width)] },
            })
          }
        }
      }
      else if (p.elevated === true) {
        for (const r of levelRuns(ring.map((c) => [c[0], c[1], c[2] ?? 0] as [number, number, number]))) line(r.positions, { elevated: true, lineHeight: r.height })
      } else line(ring)
    }
  }
  return out
}
