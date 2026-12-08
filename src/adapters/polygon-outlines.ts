import type { FeatureCollection, Position } from 'geojson'
import { levelRuns } from './altitude-geojson'

type Props = Record<string, unknown>

/**
 * 面（Polygon）の輪郭線を、線（LineString）のフィーチャにする。Navara の面のマテリアルの輪郭線は、フィーチャごとに色・幅・表示を変えられないので、
 * KML の PolyStyle の outline（オン/オフ）と LineStyle（色・不透明度・幅）を、線のフィーチャとして描く（外周と内側の輪の、それぞれ 1 本）。
 * 同じ Placemark の kmlPath を持つので、クリックの選択・Region による表示切替は、面と同じに効く。名前（ラベル）は重ねないよう空にする。
 * - 地表に貼る面: 地表に貼る線
 * - 高度つきの面（elevated）: 頂点の高さに沿って浮かせた線（高さが一定の線の並びに分ける。levelRuns）
 * - 押し出した面（prism）: 上面の高さ（topHeight）の水平な線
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
      if (p.prism === true) line(ring.map((c) => [c[0], c[1]]), { elevated: true, lineHeight: p.topHeight })
      else if (p.elevated === true) {
        for (const r of levelRuns(ring.map((c) => [c[0], c[1], c[2] ?? 0] as [number, number, number]))) line(r.positions, { elevated: true, lineHeight: r.height })
      } else line(ring)
    }
  }
  return out
}
