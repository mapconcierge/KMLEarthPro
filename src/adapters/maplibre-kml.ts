import type { FeatureCollection, Feature as GjFeature, Geometry as GjGeometry } from 'geojson'
import type { FilterSpecification, Map as MlMap } from 'maplibre-gl'
import { resolveIconHref, resolveStyle, upgradeInsecureUrl } from '../kml/style'
import { prepareIcons } from './kml-icons'
import { waitIcon } from './icon-wait'
import { elevatedFeatures, isResolved } from './altitude-geojson'
import { isClamp } from '../kml/altitude-mode'
import { collectElevated, heightAboveGround, type ElevatedItem } from '../kml/elevated'
import { addMapLibreOverlays, removeMapLibreOverlays, setOverlayBeforeId } from './maplibre-overlay'
import { childrenOf, type Feature, type Geometry, type KmlDocument, type Style } from '../kml/types'

// 2D(MapLibre) の地表のレイヤーは高度を使わない（高度つきの部品は、重ねる層 maplibre-elevated.ts と fill-extrusion が描く）。アイコンは画像（取れなければ円）、hotSpot とラベル位置に対応。
const DEFAULT_LINE = '#ffffff'
const DEFAULT_FILL = '#ffffff'

function toGeoJsonGeometry(g: Geometry): GjGeometry {
  switch (g.type) {
    case 'Point':
    case 'Model':
      return { type: 'Point', coordinates: [g.coordinates[0], g.coordinates[1]] }
    case 'LineString':
      return { type: 'LineString', coordinates: g.coordinates.map((c) => [c[0], c[1]]) }
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: [g.outer, ...g.inner].map((r) => r.map((c) => [c[0], c[1]])),
      }
    case 'MultiGeometry':
      return { type: 'GeometryCollection', geometries: g.geometries.map(toGeoJsonGeometry) }
  }
}

/** #rrggbb の相対輝度（0..1）。ラベルの縁取り色を明暗で選ぶのに使う */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

export function featureProps(name: string | undefined, s: Style | undefined, resources: Record<string, string> | undefined, kmlPath: string, baseUrl?: string) {
  return {
    // 地図クリックでどの Placemark かを特定するための文書内の位置（FeaturePath を '/' で連結）
    kmlPath,
    iconHref: resolveIconHref(s?.icon?.href, resources, baseUrl) ?? '',
    iconScale: s?.icon?.scale ?? 1,
    // hotSpot は単位つきの生値で持ち、画像サイズが分かった後に prepareIcons が割合へ直す
    hotX: s?.icon?.hotSpot?.x ?? 0.5,
    hotY: s?.icon?.hotSpot?.y ?? 0.5,
    hotXu: s?.icon?.hotSpot?.xunits ?? '',
    hotYu: s?.icon?.hotSpot?.yunits ?? '',
    name: s?.label?.scale === 0 ? '' : (name ?? ''),
    lineColor: s?.line?.color?.hex ?? DEFAULT_LINE,
    lineOpacity: s?.line?.color?.opacity ?? 1,
    lineWidth: s?.line?.width ?? 1,
    fillColor: s?.poly?.color?.hex ?? DEFAULT_FILL,
    fillOpacity: s?.poly?.fill === false ? 0 : (s?.poly?.color?.opacity ?? 1),
    outline: s?.poly?.outline !== false,
    pointColor: s?.icon?.color?.hex ?? '#ffd400',
    pointOpacity: s?.icon?.color?.opacity ?? 1,
    // アイコン画像への乗算色（prepareIcons が着色する）
    iconColor: s?.icon?.color?.hex ?? '',
    iconOpacity: s?.icon?.color?.opacity ?? 1,
    // LabelStyle。scale=0 は KML ではラベル非表示
    labelColor: s?.label?.color?.hex ?? '#ffffff',
    labelOpacity: s?.label?.color?.opacity ?? 1,
    labelScale: s?.label?.scale ?? 1,
    labelHalo: luminance(s?.label?.color?.hex ?? '#ffffff') > 0.5 ? '#000000' : '#ffffff',
  }
}

/**
 * 文書モデルを GeoJSON へ。visibility=0 のフィーチャと、その配下は含めない。
 * altitude を true にすると、resolveAltitudes で高さを解決したジオメトリを、地表に貼らないフィーチャ
 * （Z は楕円体高。properties.elevated = true）として出す（Navara 用）。drop3d を true にすると、高度つきの部品を除く（MapLibre 用。重ねる層と fill-extrusion が描く）
 */
export function kmlToGeoJson(doc: KmlDocument, resources?: Record<string, string>, opts: { altitude?: boolean; baseUrl?: string; drop3d?: boolean } = {}): FeatureCollection {
  const features: GjFeature[] = []
  const hasResolved = (g: Geometry): boolean => (g.type === 'MultiGeometry' ? g.geometries.some(hasResolved) : isResolved(g))
  // Model は、点のアイコンではなく 3D モデルとして別に描くので、ここには含めない
  type Leaf = Exclude<Geometry, { type: 'MultiGeometry' | 'Model' }>
  const leaves = (g: Geometry): Leaf[] => (g.type === 'MultiGeometry' ? g.geometries.flatMap(leaves) : g.type === 'Model' ? [] : [g])
  const hasModel = (g: Geometry): boolean => (g.type === 'MultiGeometry' ? g.geometries.some(hasModel) : g.type === 'Model')
  const walk = (f: Feature, path: number[]) => {
    if (!f.visibility) return
    if (f.kind === 'Placemark') {
      if (!f.geometry) return
      const p = featureProps(f.name, resolveStyle(doc, f), resources, path.join('/'), opts.baseUrl)
      if (hasModel(f.geometry)) {
        const rest = leaves(f.geometry)
        if (rest.length === 0) return
        for (const g of rest) {
          if ((opts.drop3d && !isClamp(g.altitudeMode))) continue
          if (opts.altitude && isResolved(g)) features.push(...elevatedFeatures(g, p))
          else features.push({ type: 'Feature', geometry: toGeoJsonGeometry(g), properties: p })
        }
        return
      }
      // MapLibre 用: 高度つきの部品（clamp 系以外）は、地表のレイヤーから外す（重ねる層・fill-extrusion が描く。maplibre-elevated.ts）
      if (opts.drop3d && leaves(f.geometry).some((g) => !isClamp(g.altitudeMode))) {
        for (const g of leaves(f.geometry)) if (isClamp(g.altitudeMode)) features.push({ type: 'Feature', geometry: toGeoJsonGeometry(g), properties: p })
        return
      }
      if (opts.altitude && hasResolved(f.geometry)) {
        // 地表に貼るものと貼らないものが混ざりうるので、MultiGeometry は部品ごとのフィーチャにする
        for (const g of leaves(f.geometry)) {
          if (isResolved(g)) features.push(...elevatedFeatures(g, p))
          else features.push({ type: 'Feature', geometry: toGeoJsonGeometry(g), properties: p })
        }
        return
      }
      features.push({ type: 'Feature', geometry: toGeoJsonGeometry(f.geometry), properties: p })
    } else if (f.kind === 'PhotoOverlay') {
      // 写真の位置（Point）に、アイコン・ラベルのマーカーを出す（地表。写真そのものは、クリックで開くビューアーで見る）
      if (!f.point) return
      features.push({ type: 'Feature', geometry: toGeoJsonGeometry(f.point), properties: featureProps(f.name, resolveStyle(doc, f), resources, path.join('/'), opts.baseUrl) })
    } else {
      childrenOf(f).forEach((c, i) => walk(c, [...path, i]))
    }
  }
  walk(doc.root, [])
  return { type: 'FeatureCollection', features }
}

const ids = (id: string) => ({
  src: `kml-${id}`,
  fill: `kml-${id}-fill`,
  line: `kml-${id}-line`,
  point: `kml-${id}-point`,
  icon: `kml-${id}-icon`,
  label: `kml-${id}-label`,
  ext: `kml-${id}-ext`,
  extrude: `kml-${id}-extrude`,
  hlFill: `kml-${id}-hl-fill`,
  hlLine: `kml-${id}-hl-line`,
  hlPoint: `kml-${id}-hl-point`,
})

/** アイコン URL → MapLibre の画像 ID。同じ URL は文書をまたいで 1 度だけ登録する */
const iconIds = new WeakMap<MlMap, Map<string, Promise<string | null>>>()

function loadIcon(map: MlMap, href: string) {
  let m = iconIds.get(map)
  if (!m) iconIds.set(map, (m = new Map()))
  let p = m.get(href)
  if (!p) {
    // ID は await より前に採番する（並行読み込みで m.size が進み、ID が衝突するため）
    const id = `kml-icon-${m.size}`
    p = (async () => {
      try {
        // https のページでは http のアイコンは fetch が混在コンテンツで遮断されるため https へ直す
        const { data } = await map.loadImage(upgradeInsecureUrl(href, globalThis.location?.protocol))
        if (!map.hasImage(id)) map.addImage(id, data)
        return id
      } catch (e) {
        // CORS・404 などで取れない場合は円で代用する
        console.warn('[MapLibre] KML icon load failed:', href, e)
        return null
      }
    })()
    m.set(href, p)
  }
  return p
}

const LABEL_SIZE_PX = 12
const LABEL_GAP_PX = 4
/** アイコンの無い点のラベル（円の半径 6px + すき間）の ems */
const LABEL_OFFSET_EM_NO_ICON = 1.2


/**
 * 高度つきの Polygon を、fill-extrusion 用のフィーチャにする（base / height は、地面からの高さ。MapLibre は地形に沿って立てる）。
 * extrude=1: 地面から上面まで（base 0・height 上面の高さ）。extrude なし: 高度の位置の薄い板（base = 高さ・height = 高さ + 1 m）。
 * 上面の高さは、外周の頂点の最大（Navara と同じ近似）。fill=0（塗りなし）は描かない。terrainMsl は、地点の地表の標高（海抜。absolute の換算用）
 */
export function extrusionFeatures(items: ElevatedItem[], terrainMsl: (lng: number, lat: number) => number, resources?: Record<string, string>, baseUrl?: string): FeatureCollection {
  const features: GjFeature[] = []
  for (const it of items) {
    if (it.kind !== 'polygon') continue
    const p = featureProps(it.name, it.style, resources, it.key, baseUrl)
    if (p.fillOpacity <= 0) continue
    const outer = it.rings[0]
    const cx = outer.reduce((a, c) => a + c[0], 0) / outer.length
    const cy = outer.reduce((a, c) => a + c[1], 0) / outer.length
    const msl = it.mode === 'absolute' ? terrainMsl(cx, cy) : 0
    const top = Math.max(...outer.map((c) => heightAboveGround(it.mode, c[2] ?? 0, msl)), 0)
    const [base, height] = it.extrude ? [0, Math.max(top, 1)] : [top, top + 1]
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: it.rings.map((r) => r.map((c) => [c[0], c[1]])) },
      // fill-extrusion-opacity はデータ駆動にできないので、0.1 刻みに丸めて、不透明度ごとにレイヤーを分ける（opQ）
      properties: { kmlPath: it.key, fillColor: p.fillColor, opQ: Math.max(1, Math.round(p.fillOpacity * 10)), base, height },
    })
  }
  return { type: 'FeatureCollection', features }
}

const layerIdsByDoc = new Map<string, string[]>()

// 合成した GroundOverlay のレイヤーは、KML のベクターレイヤー（点・線・面）の最下の直前に敷く（画像が点・線・面の下になる）
setOverlayBeforeId(() => {
  const all = new Set([...layerIdsByDoc.values()].flat())
  return currentMap && currentMap.getStyle().layers.find((l) => all.has(l.id))?.id
})
let currentMap: MlMap | undefined
/** 文書を描いているレイヤ ID（クリック判定の対象） */
export const LABEL_PX = LABEL_SIZE_PX
export const kmlLayerIds = (id: string) => layerIdsByDoc.get(id) ?? []

/**
 * 文書を地図へ追加する（アイコン画像の読み込みを待つので非同期）。
 * style が未ロードなら呼び出し側が load 後に呼ぶこと。
 * 返らないアイコンは少し待って円で描く。あとから届いたら onLateIcon を呼ぶ（呼び出し側が描き直す）。
 *
 * アイコン付きの点は、hotSpot とラベル位置が同じもの（iconGroup）ごとにレイヤを分ける。
 * MapLibre の icon-offset / text-offset は配列のため、GeoJSON のプロパティに持たせて
 * データ駆動にできない（配列は文字列化される）ので、リテラルを持つレイヤをグループごとに作る。
 */
export async function addKmlToMap(
  map: MlMap,
  id: string,
  doc: KmlDocument,
  resources?: Record<string, string>,
  baseUrl?: string,
  onLateIcon?: () => void,
): Promise<FeatureCollection> {
  const fc = kmlToGeoJson(doc, resources, { baseUrl, drop3d: true })
  const groups = await prepareIcons(fc, onLateIcon)
  // MapLibre 側の画像も読み込む。取れなければ円で代用する
  const iconIdByHref = new Map(
    await Promise.all(
      [...new Set(fc.features.map((f) => (f.properties as { iconHref: string }).iconHref).filter(Boolean))].map(
        async (h) => [h, await waitIcon(loadIcon(map, h), (iconId) => iconId && onLateIcon?.())] as const,
      ),
    ),
  )
  for (const f of fc.features) {
    const p = f.properties as { iconHref: string; iconId?: string; iconGroup?: string }
    if (!p.iconHref) continue
    const iconId = iconIdByHref.get(p.iconHref)
    if (iconId) p.iconId = iconId
    else delete p.iconGroup
  }

  currentMap = map
  const n = ids(id)
  const added: string[] = []
  const add = (layer: Parameters<MlMap['addLayer']>[0]) => {
    map.addLayer(layer)
    added.push(layer.id)
  }
  // GroundOverlay は、全文書で 1 つの合成レイヤーへ（maplibre-overlay.ts）。画像の読み込みは待たない
  void addMapLibreOverlays(map, id, doc, resources, baseUrl)
  // 高度つきの Polygon（fill-extrusion）。地表のレイヤーとは別のソース
  const elevated = collectElevated(doc)
  const terrainMsl = (lng: number, lat: number) => {
    try {
      return map.queryTerrainElevation([lng, lat]) ?? 0
    } catch {
      return 0
    }
  }
  const ext = extrusionFeatures(elevated, terrainMsl, resources, baseUrl)
  if (ext.features.length > 0) {
    map.addSource(n.ext, { type: 'geojson', data: ext })
    for (const q of [...new Set(ext.features.map((f) => (f.properties as { opQ: number }).opQ))].sort()) {
      add({
        id: `${n.extrude}-${q}`,
        type: 'fill-extrusion',
        source: n.ext,
        filter: ['==', ['get', 'opQ'], q],
        paint: { 'fill-extrusion-color': ['get', 'fillColor'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': q / 10, 'fill-extrusion-vertical-gradient': false },
      })
    }
  }
  // 地物が 1 つも無い文書（階層タイルの GroundOverlay だけの KML など）は、ベクターのソースとレイヤーを作らない
  // （1 文書で十数枚のレイヤーが増え、数百文書で描画が重くなる）
  if (fc.features.length === 0) {
    layerIdsByDoc.set(id, added)
    return fc
  }
  map.addSource(n.src, { type: 'geojson', data: fc })
  const isPoint: FilterSpecification = ['==', ['geometry-type'], 'Point']
  const noIcon: FilterSpecification = ['!', ['has', 'iconGroup']]
  add({
    id: n.fill,
    type: 'fill',
    source: n.src,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': ['get', 'fillColor'], 'fill-opacity': ['get', 'fillOpacity'] },
  })
  add({
    id: n.line,
    type: 'line',
    source: n.src,
    // 面の輪郭線は、PolyStyle の outline が 0 のときは描かない
    filter: ['any', ['==', ['geometry-type'], 'LineString'], ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'outline'], false]]],
    paint: {
      'line-color': ['get', 'lineColor'],
      'line-opacity': ['get', 'lineOpacity'],
      'line-width': ['get', 'lineWidth'],
    },
  })
  add({
    id: n.point,
    type: 'circle',
    source: n.src,
    filter: ['all', isPoint, noIcon],
    paint: {
      'circle-radius': 6,
      'circle-color': ['get', 'pointColor'],
      'circle-opacity': ['get', 'pointOpacity'],
      'circle-stroke-color': '#000000',
      'circle-stroke-width': 1,
    },
  })
  const labelPaint = {
    'text-color': ['get', 'labelColor'] as never,
    'text-opacity': ['get', 'labelOpacity'] as never,
    'text-halo-color': ['get', 'labelHalo'] as never,
    'text-halo-width': 1.5,
  }
  const labelLayout = (emBelow: number) => ({
    'text-field': ['get', 'name'] as never,
    'text-font': ['Noto Sans Regular'],
    // LabelStyle の scale。オフセットは em なので、scale≠1 のときアイコンとの間隔も比例して変わる
    'text-size': ['*', LABEL_SIZE_PX, ['get', 'labelScale']] as never,
    'text-offset': [0, emBelow] as [number, number],
    'text-anchor': 'top' as const,
  })
  // アイコンの無い点のラベル
  add({
    id: n.label,
    type: 'symbol',
    source: n.src,
    filter: ['all', isPoint, noIcon],
    layout: labelLayout(LABEL_OFFSET_EM_NO_ICON),
    paint: labelPaint,
  })
  // アイコン付きの点: グループごとに icon-offset と、アイコン下端の直下に置くラベル
  let i = 0
  for (const g of groups.values()) {
    const filter: FilterSpecification = ['all', isPoint, ['==', ['get', 'iconGroup'], g.key]]
    add({
      id: `${n.icon}-${i}`,
      type: 'symbol',
      source: n.src,
      filter,
      layout: {
        'icon-image': ['get', 'iconId'],
        'icon-size': ['get', 'iconSizeRatio'],
        'icon-offset': [g.offsetX, g.offsetY],
        'icon-allow-overlap': true,
      },
    })
    add({
      id: `${n.label}-${i}`,
      type: 'symbol',
      source: n.src,
      filter,
      layout: labelLayout((g.belowPx + LABEL_GAP_PX) / LABEL_SIZE_PX),
      paint: labelPaint,
    })
    i += 1
  }
  // 選択の強調（最前面）。対象は setKmlHighlight が filter で指定する
  const none: FilterSpecification = ['==', ['get', 'kmlPath'], '\u0000']
  const HL = '#00e5ff'
  add({ id: n.hlFill, type: 'fill', source: n.src, filter: ['all', ['==', ['geometry-type'], 'Polygon'], none], paint: { 'fill-color': HL, 'fill-opacity': 0.3 } })
  add({
    id: n.hlLine,
    type: 'line',
    source: n.src,
    filter: ['all', ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']], none],
    paint: { 'line-color': HL, 'line-width': 5, 'line-opacity': 0.9 },
  })
  add({
    id: n.hlPoint,
    type: 'circle',
    source: n.src,
    filter: ['all', isPoint, none],
    paint: { 'circle-radius': 16, 'circle-color': HL, 'circle-opacity': 0.25, 'circle-stroke-color': HL, 'circle-stroke-width': 3 },
  })
  layerIdsByDoc.set(id, added)
  return fc
}

/** 選択中の Placemark（kmlPath の一覧）を強調する。空なら強調を消す */
export function setKmlHighlight(map: MlMap, id: string, keys: string[]): void {
  const n = ids(id)
  const sel: FilterSpecification = keys.length ? ['match', ['get', 'kmlPath'], keys, true, false] : ['==', ['get', 'kmlPath'], '\u0000']
  const geom = (g: FilterSpecification) => ['all', g, sel] as FilterSpecification
  if (!map.getLayer(n.hlFill)) return
  map.setFilter(n.hlFill, geom(['==', ['geometry-type'], 'Polygon']))
  map.setFilter(n.hlLine, geom(['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']]))
  map.setFilter(n.hlPoint, geom(['==', ['geometry-type'], 'Point']))
}

/** 表示する Placemark（kmlPath の集合）だけを地図のソースへ入れ直す。Region による表示切替用 */
export function setKmlVisibleKeys(map: MlMap, id: string, full: FeatureCollection, keys: Set<string>): void {
  // 高度つきの Polygon（fill-extrusion。別のソース）は、レイヤーの filter で絞る
  const extrude = `${ids(id).extrude}-`
  for (const layer of layerIdsByDoc.get(id) ?? []) {
    if (!layer.startsWith(extrude) || !map.getLayer(layer)) continue
    map.setFilter(layer, ['all', ['==', ['get', 'opQ'], Number(layer.slice(extrude.length))], ['in', ['get', 'kmlPath'], ['literal', [...keys]]]])
  }
  const src = map.getSource(ids(id).src) as { setData?: (d: FeatureCollection) => void } | undefined
  src?.setData?.({
    type: 'FeatureCollection',
    features: full.features.filter((f) => keys.has(String((f.properties as { kmlPath?: string }).kmlPath))),
  })
}

export function removeKmlFromMap(map: MlMap, id: string): void {
  const n = ids(id)
  for (const l of [...(layerIdsByDoc.get(id) ?? [])].reverse()) if (map.getLayer(l)) map.removeLayer(l)
  layerIdsByDoc.delete(id)
  if (map.getSource(n.src)) map.removeSource(n.src)
  if (map.getSource(n.ext)) map.removeSource(n.ext)
  removeMapLibreOverlays(map, id)
}
