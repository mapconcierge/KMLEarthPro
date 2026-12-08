import type { FeatureCollection } from 'geojson'

/**
 * 面（Polygon）の輪郭線を、線（LineString）のフィーチャにする。Navara の面のマテリアルの輪郭線は、フィーチャごとに色・幅・表示を変えられないので、
 * KML の PolyStyle の outline（オン/オフ）と LineStyle（色・不透明度・幅）を、線のフィーチャとして描く（外周と内側の輪の、それぞれ 1 本）。
 * 同じ Placemark の kmlPath を持つので、クリックの選択・Region による表示切替は、面と同じに効く。名前（ラベル）は重ねないよう空にする。
 * 地表に貼る面だけ（高度つき・押し出した面は、従来どおり輪郭線なし）
 */
export function polygonOutlines(fc: FeatureCollection): FeatureCollection['features'] {
  const out: FeatureCollection['features'] = []
  for (const f of fc.features) {
    const p = (f.properties ?? {}) as Record<string, unknown>
    if (f.geometry?.type !== 'Polygon' || p.outline === false || p.prism === true || p.elevated === true) continue
    for (const ring of f.geometry.coordinates) {
      out.push({ type: 'Feature', properties: { ...p, name: '', iconHref: '', iconGroup: undefined, fillOpacity: 0, outlineOf: true }, geometry: { type: 'LineString', coordinates: ring } })
    }
  }
  return out
}
