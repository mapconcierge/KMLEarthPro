import type { FeatureCollection, Feature as GjFeature, Geometry as GjGeometry } from 'geojson'
import type { FilterSpecification, Map as MlMap } from 'maplibre-gl'
import { resolveIconHref, resolveStyle, upgradeInsecureUrl } from '../kml/style'
import { prepareIcons } from './kml-icons'
import { elevatedFeatures, isResolved } from './altitude-geojson'
import { overlayCorners, groundOverlays } from '../kml/overlay'
import { childrenOf, type Feature, type Geometry, type KmlDocument, type Style } from '../kml/types'

// 2D(MapLibre) では高度を無視する。アイコンは画像（取れなければ円）、hotSpot とラベル位置に対応。
const DEFAULT_LINE = '#ffffff'
const DEFAULT_FILL = '#ffffff'

function toGeoJsonGeometry(g: Geometry): GjGeometry {
  switch (g.type) {
    case 'Point':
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

function props(name: string | undefined, s: Style | undefined, resources: Record<string, string> | undefined, kmlPath: string, baseUrl?: string) {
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
 * （Z は楕円体高。properties.elevated = true）として出す（Navara 用。MapLibre は高度を使わない）
 */
export function kmlToGeoJson(doc: KmlDocument, resources?: Record<string, string>, opts: { altitude?: boolean; baseUrl?: string } = {}): FeatureCollection {
  const features: GjFeature[] = []
  const hasResolved = (g: Geometry): boolean => (g.type === 'MultiGeometry' ? g.geometries.some(hasResolved) : isResolved(g))
  const leaves = (g: Geometry): Geometry[] => (g.type === 'MultiGeometry' ? g.geometries.flatMap(leaves) : [g])
  const walk = (f: Feature, path: number[]) => {
    if (!f.visibility) return
    if (f.kind === 'Placemark') {
      if (!f.geometry) return
      const p = props(f.name, resolveStyle(doc, f), resources, path.join('/'), opts.baseUrl)
      if (opts.altitude && hasResolved(f.geometry)) {
        // 地表に貼るものと貼らないものが混ざりうるので、MultiGeometry は部品ごとのフィーチャにする
        for (const g of leaves(f.geometry)) {
          if (isResolved(g)) features.push(...elevatedFeatures(g, p))
          else features.push({ type: 'Feature', geometry: toGeoJsonGeometry(g), properties: p })
        }
        return
      }
      features.push({ type: 'Feature', geometry: toGeoJsonGeometry(f.geometry), properties: p })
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
 * GroundOverlay を image ソース + raster レイヤーとして追加する。呼び出し側がその文書のベクターより先に呼ぶので、
 * 画像は同じ文書の点・線・面の下に敷かれる。drawOrder の昇順（同じなら文書内の順）で積む。
 * 範囲の無いもの・画像を解決できないものは描かない（警告する）。画像の読み込み失敗（CORS・404 など）も警告する。
 * 色は不透明度だけ使い、alt / altitudeMode は無視して地表に貼る
 */
function addGroundOverlays(
  map: MlMap,
  id: string,
  doc: KmlDocument,
  resources: Record<string, string> | undefined,
  baseUrl: string | undefined,
  add: (layer: Parameters<MlMap['addLayer']>[0]) => void,
): void {
  const found = groundOverlays(doc)
    .map((f, order) => ({ f, order }))
    .sort((a, b) => (a.f.overlay.drawOrder ?? 0) - (b.f.overlay.drawOrder ?? 0) || a.order - b.order)
  if (found.length === 0) return
  const entry = { layers: new Map<string, string>(), sources: [] as string[], onError: (_e: unknown) => {} }
  entry.onError = (e: unknown) => {
    const ev = e as { sourceId?: string; error?: unknown }
    if (ev.sourceId && entry.sources.includes(ev.sourceId)) console.warn('[MapLibre] GroundOverlay の画像を読み込めません:', ev.sourceId, ev.error)
  }
  map.on('error', entry.onError)
  overlaysByDoc.set(id, entry)
  for (const { f } of found) {
    const key = f.path.join('/')
    const corners = overlayCorners(f.overlay)
    const url = resolveIconHref(f.overlay.href, resources, baseUrl)
    if (!corners || !url) {
      console.warn(`[MapLibre] GroundOverlay を描けません（${!corners ? '範囲がありません' : `画像 ${f.overlay.href ?? '(href なし)'} を解決できません`}）:`, f.overlay.name ?? key)
      continue
    }
    const src = `kml-${id}-ov-${key}`
    map.addSource(src, { type: 'image', url: upgradeInsecureUrl(url, globalThis.location?.protocol), coordinates: corners })
    entry.sources.push(src)
    add({
      id: src,
      type: 'raster',
      source: src,
      layout: { visibility: f.visible ? 'visible' : 'none' },
      paint: { 'raster-opacity': f.overlay.color?.opacity ?? 1, 'raster-fade-duration': 0 },
    })
    entry.layers.set(key, src)
  }
}

/** Region / visibility による GroundOverlay の表示切替。keys は visiblePlacemarkKeys の結果（見える kmlPath の集合） */
export function setOverlayVisibleKeys(map: MlMap, id: string, keys: Set<string>): void {
  for (const [key, layer] of overlaysByDoc.get(id)?.layers ?? []) {
    if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', keys.has(key) ? 'visible' : 'none')
  }
}

const layerIdsByDoc = new Map<string, string[]>()
/** 文書ごとの GroundOverlay: kmlPath → レイヤー ID、と image ソース ID、読み込み失敗の警告用リスナー */
const overlaysByDoc = new Map<string, { layers: Map<string, string>; sources: string[]; onError: (e: unknown) => void }>()

/** 文書を描いているレイヤ ID（クリック判定の対象） */
export const kmlLayerIds = (id: string) => layerIdsByDoc.get(id) ?? []

/**
 * 文書を地図へ追加する（アイコン画像の読み込みを待つので非同期）。
 * style が未ロードなら呼び出し側が load 後に呼ぶこと。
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
): Promise<FeatureCollection> {
  const fc = kmlToGeoJson(doc, resources, { baseUrl })
  const groups = await prepareIcons(fc)
  // MapLibre 側の画像も読み込む。取れなければ円で代用する
  const iconIdByHref = new Map(
    await Promise.all(
      [...new Set(fc.features.map((f) => (f.properties as { iconHref: string }).iconHref).filter(Boolean))].map(
        async (h) => [h, await loadIcon(map, h)] as const,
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

  const n = ids(id)
  const added: string[] = []
  const add = (layer: Parameters<MlMap['addLayer']>[0]) => {
    map.addLayer(layer)
    added.push(layer.id)
  }
  addGroundOverlays(map, id, doc, resources, baseUrl, add)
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
    filter: ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']],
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
  const ov = overlaysByDoc.get(id)
  if (ov) {
    map.off('error', ov.onError)
    for (const src of ov.sources) if (map.getSource(src)) map.removeSource(src)
    overlaysByDoc.delete(id)
  }
}
