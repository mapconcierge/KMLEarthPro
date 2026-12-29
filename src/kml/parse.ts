import { GX_NS, parseAltitudeMode } from './altitude-mode'
import { parseKmlColor } from './color'
import { capture, qname, writeXml, type Namespaces, type Rule, type Spec } from './xml-extra'
import { changesOf } from './update'
import type {
  AbstractView,
  AltitudeMode,
  Coord,
  Feature,
  Folder,
  Geometry,
  GroundOverlay,
  HotSpot,
  KmlDocument,
  Link,
  Lod,
  NetworkLink,
  Placemark,
  Region,
  PhotoOverlay,
  ScreenOverlay,
  Units,
  Vec2,

  Style,
  StyleMap,
  TourItem,
} from './types'
import { t } from '../i18n'

// ---- XML ヘルパ（名前空間は無視し localName で照合する。KML 2.0/2.1/2.2/2.3 と gx: 混在に対応） ----

function children(el: Element, name?: string): Element[] {
  return Array.from(el.children).filter((c) => !name || c.localName === name)
}
function child(el: Element, name: string): Element | undefined {
  return children(el, name)[0]
}
function text(el: Element, name: string): string | undefined {
  const t = child(el, name)?.textContent?.trim()
  return t === '' ? undefined : t
}
function num(el: Element, name: string, fallback = 0): number {
  const v = Number(text(el, name))
  return text(el, name) !== undefined && Number.isFinite(v) ? v : fallback
}
function bool(el: Element, name: string, fallback: boolean): boolean {
  const t = text(el, name)
  if (t === undefined) return fallback
  return t === '1' || t.toLowerCase() === 'true'
}
function altMode(el: Element): AltitudeMode {
  // gx:altitudeMode（海底系）があれば、それを優先する（kml:altitudeMode と併記されても、gx 側が実際の指定）
  const gx = children(el, 'altitudeMode').find((c) => c.namespaceURI === GX_NS)
  const t = gx?.textContent?.trim() || text(el, 'altitudeMode')
  return parseAltitudeMode(t)
}

/** "lon,lat[,alt]" の空白区切り列。不正なタプルは捨て、件数を warnings へ */
export function parseCoordinates(raw: string | undefined, warnings: string[]): Coord[] {
  if (!raw) return []
  const out: Coord[] = []
  for (const tuple of raw.trim().split(/\s+/)) {
    if (!tuple) continue
    const [lon, lat, alt] = tuple.split(',').map(Number)
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      Math.abs(lon) > 180 ||
      Math.abs(lat) > 90
    ) {
      warnings.push(t('不正な座標を無視: "{0}"', tuple))
      continue
    }
    out.push([lon, lat, Number.isFinite(alt) ? alt : 0])
  }
  return out
}

function ringCoords(el: Element | undefined, warnings: string[]): Coord[] {
  const lr = el && child(el, 'LinearRing')
  return lr ? parseCoordinates(text(lr, 'coordinates'), warnings) : []
}

// ---- 読む子要素の表（ここに無いものは、断片のまま残す。xml-extra.ts） ----

const leaf: Rule = {}
const leaves = (names: string): Spec => Object.fromEntries(names.split(' ').map((n) => [n, leaf]))
const ALT = 'altitudeMode gx:altitudeMode'
const colorRule: Rule = { when: (e) => !!parseKmlColor(e.textContent?.trim()) }
const LINK_SPEC = leaves('href refreshMode refreshInterval viewRefreshMode viewRefreshTime viewBoundScale viewFormat httpQuery')
const ringValid = (e: Element) => ringCoords(e, []).length >= 3
const RING: Rule = { spec: { LinearRing: { spec: leaves('coordinates') } } }
const GEOMETRY_SPECS: Record<string, Spec> = {
  Point: leaves(`extrude ${ALT} coordinates`),
  LineString: leaves(`extrude tessellate ${ALT} coordinates`),
  Polygon: { ...leaves(`extrude tessellate ${ALT}`), outerBoundaryIs: RING, innerBoundaryIs: { ...RING, many: true, when: ringValid } },
  Model: {
    ...leaves(ALT),
    Location: { spec: leaves('longitude latitude altitude') },
    Orientation: { spec: leaves('heading tilt roll') },
    Scale: { spec: leaves('x y z') },
    Link: { spec: LINK_SPEC },
    ResourceMap: { spec: { Alias: { many: true } } },
  },
}
const STYLE_SPEC: Spec = {
  IconStyle: { spec: { color: colorRule, scale: leaf, Icon: { spec: leaves('href') }, hotSpot: leaf } },
  LabelStyle: { spec: { color: colorRule, scale: leaf } },
  LineStyle: { spec: { color: colorRule, width: leaf } },
  PolyStyle: { spec: { color: colorRule, ...leaves('fill outline') } },
  BalloonStyle: { spec: leaves('text') },
  ListStyle: { spec: leaves('listItemType') },
}

function parseGeometry(el: Element, warnings: string[], ns: Namespaces): Geometry | undefined {
  const g = readGeometry(el, warnings, ns)
  if (!g || g.type === 'MultiGeometry') return g
  const keep = capture(el, GEOMETRY_SPECS[g.type], ns)
  return keep ? { ...g, keep } : g
}

function readGeometry(el: Element, warnings: string[], ns: Namespaces): Geometry | undefined {
  switch (el.localName) {
    case 'Point': {
      const c = parseCoordinates(text(el, 'coordinates'), warnings)[0]
      if (!c) return undefined
      return {
        type: 'Point',
        coordinates: c,
        altitudeMode: altMode(el),
        extrude: bool(el, 'extrude', false),
      }
    }
    case 'LineString': {
      const coordinates = parseCoordinates(text(el, 'coordinates'), warnings)
      if (coordinates.length < 2) return undefined
      return {
        type: 'LineString',
        coordinates,
        altitudeMode: altMode(el),
        extrude: bool(el, 'extrude', false),
        tessellate: bool(el, 'tessellate', false),
      }
    }
    case 'Polygon': {
      const outer = ringCoords(child(el, 'outerBoundaryIs'), warnings)
      if (outer.length < 3) return undefined
      const inner = children(el, 'innerBoundaryIs')
        .map((e) => ringCoords(e, warnings))
        .filter((r) => r.length >= 3)
      return {
        type: 'Polygon',
        outer,
        inner,
        altitudeMode: altMode(el),
        extrude: bool(el, 'extrude', false),
        tessellate: bool(el, 'tessellate', false),
      }
    }
    case 'Model': {
      const loc = child(el, 'Location')
      const ori = child(el, 'Orientation')
      const sc = child(el, 'Scale')
      const lon = loc ? num(loc, 'longitude') : 0
      const lat = loc ? num(loc, 'latitude') : 0
      if (Math.abs(lon) > 180 || Math.abs(lat) > 90) {
        warnings.push(t('不正な座標の Model を無視: "{0},{1}"', lon, lat))
        return undefined
      }
      const map = child(el, 'ResourceMap')
      return {
        type: 'Model',
        coordinates: [lon, lat, loc ? num(loc, 'altitude') : 0],
        altitudeMode: altMode(el),
        heading: ori ? num(ori, 'heading') : 0,
        tilt: ori ? num(ori, 'tilt') : 0,
        roll: ori ? num(ori, 'roll') : 0,
        scale: { x: sc ? num(sc, 'x', 1) : 1, y: sc ? num(sc, 'y', 1) : 1, z: sc ? num(sc, 'z', 1) : 1 },
        link: parseLink(child(el, 'Link')),
        aliases: map ? children(map, 'Alias').map((a) => ({ targetHref: text(a, 'targetHref'), sourceHref: text(a, 'sourceHref') })) : [],
      }
    }
    case 'MultiGeometry': {
      const geometries: Geometry[] = []
      const read = new Set<Element>()
      for (const c of children(el)) {
        const g = parseGeometry(c, warnings, ns)
        if (!g) continue
        geometries.push(g)
        read.add(c)
      }
      // 読めない子（gx:Track など）は、断片で残す
      const keep = capture(el, Object.fromEntries(Array.from(read, (c) => [qname(c, ns), { many: true, when: (e: Element) => read.has(e) }])), ns)
      return geometries.length ? { type: 'MultiGeometry', geometries, ...(keep ? { keep } : {}) } : undefined
    }
    default:
      return undefined
  }
}

const UNITS = ['fraction', 'pixels', 'insetPixels'] as const
/** <hotSpot x= y= xunits= yunits=/>。属性が無い/不正な場合は KML の既定（0.5, 0.5 fraction = 中心）になる */
function parseHotSpot(el: Element | undefined): HotSpot | undefined {
  if (!el) return undefined
  const n = (a: string, d: number) => {
    const v = el.getAttribute(a)
    return v !== null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d
  }
  const u = (a: string) => {
    const v = el.getAttribute(a)
    return (UNITS as readonly string[]).includes(v ?? '') ? (v as HotSpot['xunits']) : 'fraction'
  }
  return { x: n('x', 0.5), y: n('y', 0.5), xunits: u('xunits'), yunits: u('yunits') }
}

function parseStyle(el: Element, ns: Namespaces): Style {
  const style: Style = { id: el.getAttribute('id') ?? undefined }
  const keep = capture(el, STYLE_SPEC, ns, ['id'])
  if (keep) style.keep = keep
  const icon = child(el, 'IconStyle')
  if (icon) {
    style.icon = {
      href: text(child(icon, 'Icon') ?? icon, 'href'),
      scale: text(icon, 'scale') ? num(icon, 'scale', 1) : undefined,
      color: parseKmlColor(text(icon, 'color')),
      hotSpot: parseHotSpot(child(icon, 'hotSpot')),
    }
  }
  const label = child(el, 'LabelStyle')
  if (label) {
    style.label = {
      scale: text(label, 'scale') ? num(label, 'scale', 1) : undefined,
      color: parseKmlColor(text(label, 'color')),
    }
  }
  const line = child(el, 'LineStyle')
  if (line) {
    style.line = {
      color: parseKmlColor(text(line, 'color')),
      width: text(line, 'width') ? num(line, 'width', 1) : undefined,
    }
  }
  const poly = child(el, 'PolyStyle')
  if (poly) {
    style.poly = {
      color: parseKmlColor(text(poly, 'color')),
      fill: bool(poly, 'fill', true),
      outline: bool(poly, 'outline', true),
    }
  }
  const balloon = child(el, 'BalloonStyle')
  if (balloon) style.balloon = { text: text(balloon, 'text') }
  const list = child(el, 'ListStyle')
  if (list) style.list = { listItemType: text(list, 'listItemType') }
  return style
}

export function parseView(el: Element | undefined): AbstractView | undefined {
  if (!el) return undefined
  const base = {
    longitude: num(el, 'longitude'),
    latitude: num(el, 'latitude'),
    altitude: num(el, 'altitude'),
    heading: num(el, 'heading'),
    tilt: num(el, 'tilt'),
    altitudeMode: altMode(el),
  }
  if (el.localName === 'LookAt') return { kind: 'LookAt', ...base, range: num(el, 'range', 1000) }
  if (el.localName === 'Camera') return { kind: 'Camera', ...base, roll: num(el, 'roll') }
  return undefined
}

function optNum(el: Element, name: string): number | undefined {
  const t = text(el, name)
  const v = Number(t)
  return t !== undefined && Number.isFinite(v) ? v : undefined
}
function oneOf<T extends string>(v: string | undefined, allowed: readonly T[]): T | undefined {
  return (allowed as readonly string[]).includes(v ?? '') ? (v as T) : undefined
}

function parseRegion(el: Element | undefined): Region | undefined {
  const box = el && child(el, 'LatLonAltBox')
  if (!el || !box) return undefined
  const lodEl = child(el, 'Lod')
  const lod: Lod | undefined = lodEl && {
    minLodPixels: num(lodEl, 'minLodPixels', 0),
    maxLodPixels: num(lodEl, 'maxLodPixels', -1),
    minFadeExtent: num(lodEl, 'minFadeExtent', 0),
    maxFadeExtent: num(lodEl, 'maxFadeExtent', 0),
  }
  return {
    box: {
      north: num(box, 'north'),
      south: num(box, 'south'),
      east: num(box, 'east'),
      west: num(box, 'west'),
      minAltitude: optNum(box, 'minAltitude'),
      maxAltitude: optNum(box, 'maxAltitude'),
      altitudeMode: altMode(box),
    },
    lod,
  }
}

/** <Link>（KML 2.2 で非推奨になった <Url> も同じ形として読む） */
function parseLink(el: Element | undefined): Link | undefined {
  if (!el) return undefined
  return {
    href: text(el, 'href'),
    refreshMode: oneOf(text(el, 'refreshMode'), ['onChange', 'onInterval', 'onExpire'] as const),
    refreshInterval: optNum(el, 'refreshInterval'),
    viewRefreshMode: oneOf(text(el, 'viewRefreshMode'), ['never', 'onStop', 'onRequest', 'onRegion'] as const),
    viewRefreshTime: optNum(el, 'viewRefreshTime'),
    viewBoundScale: optNum(el, 'viewBoundScale'),
    viewFormat: text(el, 'viewFormat'),
    httpQuery: text(el, 'httpQuery'),
  }
}

/** <GroundOverlay>。LatLonBox の欠けた値・不正な gx:LatLonQuad は、無かったものとして警告を残す */
function parseGroundOverlay(el: Element, base: Omit<GroundOverlay, 'kind'>, warnings: string[]): GroundOverlay {
  const boxEl = child(el, 'LatLonBox')
  let box: GroundOverlay['box']
  if (boxEl) {
    const v = ['north', 'south', 'east', 'west'].map((n) => optNum(boxEl, n))
    if (v.every((x) => x !== undefined)) {
      const [north, south, east, west] = v as number[]
      box = { north, south, east, west, rotation: optNum(boxEl, 'rotation') }
    } else warnings.push(t('LatLonBox に north / south / east / west の欠けがあるため無視'))
  }
  let quad: GroundOverlay['quad']
  const quadEl = child(el, 'LatLonQuad')
  if (quadEl) {
    const cs = parseCoordinates(text(quadEl, 'coordinates'), warnings)
    if (cs.length === 4) quad = cs as GroundOverlay['quad']
    else warnings.push(t('gx:LatLonQuad の座標が 4 点でない（{0} 点）ため無視', cs.length))
  }
  const icon = child(el, 'Icon')
  const altText = text(el, 'altitudeMode')
  return {
    kind: 'GroundOverlay',
    ...base,
    href: icon && text(icon, 'href'),
    color: parseKmlColor(text(el, 'color')),
    drawOrder: optNum(el, 'drawOrder'),
    altitude: optNum(el, 'altitude'),
    altitudeMode: altText ? altMode(el) : undefined,
    box,
    quad,
  }
}

/** vec2Type の要素（overlayXY など）。属性が無ければ undefined のまま（既定値は使う側）。不正な数値・単位は無いものとして扱う */
function parseVec2(el: Element | undefined): Vec2 | undefined {
  if (!el) return undefined
  const n = (a: string) => {
    const t = el.getAttribute(a)
    const v = t === null || t.trim() === '' ? NaN : Number(t)
    return Number.isFinite(v) ? v : undefined
  }
  const u = (a: string): Units | undefined => oneOf(el.getAttribute(a) ?? undefined, ['fraction', 'pixels', 'insetPixels'] as const)
  return { x: n('x'), y: n('y'), xunits: u('xunits'), yunits: u('yunits') }
}

/** <ScreenOverlay>（画面に固定の画像） */
function parseScreenOverlay(el: Element, base: Omit<ScreenOverlay, 'kind'>): ScreenOverlay {
  const icon = child(el, 'Icon')
  return {
    kind: 'ScreenOverlay',
    ...base,
    href: icon && text(icon, 'href'),
    color: parseKmlColor(text(el, 'color')),
    drawOrder: optNum(el, 'drawOrder'),
    overlayXY: parseVec2(child(el, 'overlayXY')),
    screenXY: parseVec2(child(el, 'screenXY')),
    rotationXY: parseVec2(child(el, 'rotationXY')),
    size: parseVec2(child(el, 'size')),
    rotation: optNum(el, 'rotation'),
  }
}

/** <PhotoOverlay>（位置 Point・視点 Camera・視体積 ViewVolume・形状 shape を持つ写真）。省略された値は undefined のまま持つ */
function parsePhotoOverlay(el: Element, base: Omit<PhotoOverlay, 'kind'>, warnings: string[], ns: Namespaces): PhotoOverlay {
  const icon = child(el, 'Icon')
  const vv = child(el, 'ViewVolume')
  const ip = child(el, 'ImagePyramid')
  const pointEl = child(el, 'Point')
  const geom = pointEl ? parseGeometry(pointEl, warnings, ns) : undefined
  return {
    kind: 'PhotoOverlay',
    ...base,
    href: icon && text(icon, 'href'),
    color: parseKmlColor(text(el, 'color')),
    drawOrder: optNum(el, 'drawOrder'),
    rotation: optNum(el, 'rotation'),
    viewVolume: vv && {
      leftFov: optNum(vv, 'leftFov'),
      rightFov: optNum(vv, 'rightFov'),
      bottomFov: optNum(vv, 'bottomFov'),
      topFov: optNum(vv, 'topFov'),
      near: optNum(vv, 'near'),
    },
    imagePyramid: ip && {
      tileSize: optNum(ip, 'tileSize'),
      maxWidth: optNum(ip, 'maxWidth'),
      maxHeight: optNum(ip, 'maxHeight'),
      gridOrigin: oneOf(text(ip, 'gridOrigin'), ['lowerLeft', 'upperLeft'] as const),
    },
    point: geom?.type === 'Point' ? geom : undefined,
    shape: oneOf(text(el, 'shape'), ['rectangle', 'cylinder', 'sphere'] as const),
  }
}

const FEATURE_NAMES = ['Placemark', 'Folder', 'Document', 'NetworkLink', 'GroundOverlay', 'ScreenOverlay', 'PhotoOverlay', 'Tour']
const GEOMETRY_NAMES = ['Point', 'LineString', 'Polygon', 'Model', 'MultiGeometry']

const VIEW_LEAVES = leaves(`longitude latitude altitude heading tilt ${ALT}`)
const hasAll = (e: Element, names: string[]) => names.every((n) => optNum(e, n) !== undefined)
const oneOfRule = (...values: string[]): Rule => ({ when: (e) => values.includes(e.textContent?.trim() ?? '') })
const OVERLAY_SPEC: Spec = { color: colorRule, drawOrder: leaf, Icon: { spec: leaves('href') } }

/** 地物の種類ごとの、読む子要素。views は読む視点の要素、geometry は読めた形状の要素 */
function featureSpec(name: string, view: Element | undefined, geometry: Element | undefined, ns: Namespaces): Spec {
  const spec: Spec = {
    ...leaves('name description visibility open styleUrl'),
    Style: {},
    Region: {
      when: (e) => !!child(e, 'LatLonAltBox'),
      spec: {
        LatLonAltBox: { spec: leaves(`north south east west minAltitude maxAltitude ${ALT}`) },
        Lod: { spec: leaves('minLodPixels maxLodPixels minFadeExtent maxFadeExtent') },
      },
    },
  }
  if (view) spec[view.localName] = { spec: view.localName === 'LookAt' ? { ...VIEW_LEAVES, range: leaf } : { ...VIEW_LEAVES, roll: leaf } }
  if (name === 'Placemark' && geometry) spec[qname(geometry, ns)] = {}
  if (name === 'NetworkLink') Object.assign(spec, { refreshVisibility: leaf, flyToView: leaf, Link: { spec: LINK_SPEC }, Url: { spec: LINK_SPEC, key: () => 'Link' } })
  if (name === 'GroundOverlay') {
    Object.assign(spec, OVERLAY_SPEC, leaves(`altitude ${ALT}`), {
      LatLonBox: { when: (e: Element) => hasAll(e, ['north', 'south', 'east', 'west']), spec: leaves('north south east west rotation') },
      'gx:LatLonQuad': { when: (e: Element) => parseCoordinates(text(e, 'coordinates'), []).length === 4, spec: leaves('coordinates') },
    })
  }
  if (name === 'ScreenOverlay') Object.assign(spec, OVERLAY_SPEC, leaves('overlayXY screenXY rotationXY size rotation'))
  if (name === 'PhotoOverlay') {
    Object.assign(spec, OVERLAY_SPEC, {
      rotation: leaf,
      ViewVolume: { spec: leaves('leftFov rightFov bottomFov topFov near') },
      ImagePyramid: { spec: leaves('tileSize maxWidth maxHeight gridOrigin') },
      Point: { when: (e: Element) => !!parseGeometry(e, [], ns) },
      shape: oneOfRule('rectangle', 'cylinder', 'sphere'),
    })
  }
  return spec
}

/** 説明は、CDATA でなく XHTML の要素で書かれていることもある。そのときは中身の XML を文字列にする（textContent ではタグが消える） */
function descriptionOf(el: Element, ns: Namespaces): string | undefined {
  const d = child(el, 'description')
  if (!d?.children.length) return text(el, 'description')
  return Array.from(d.childNodes)
    .map((c) => (c.nodeType === 1 ? writeXml(c as Element, ns) : (c.nodeValue ?? '')))
    .join('')
    .trim()
}

function parseFeature(el: Element, doc: KmlDocument): Feature | undefined {
  const name = el.localName
  if (!FEATURE_NAMES.includes(name)) return undefined
  const ns = (doc.namespaces ??= {})
  // Tour は gx 拡張（または KML 2.3 の本体）のものだけ
  if (name === 'Tour' && !['Tour', 'gx:Tour'].includes(qname(el, ns))) return undefined
  const container = name === 'Folder' || name === 'Document'
  const viewEl = child(el, 'LookAt') ?? child(el, 'Camera')
  const base = {
    id: el.getAttribute('id') ?? undefined,
    name: text(el, 'name'),
    description: descriptionOf(el, ns),
    visibility: bool(el, 'visibility', true),
    open: bool(el, 'open', false),
    styleUrl: text(el, 'styleUrl'),
    view: parseView(viewEl),
    region: parseRegion(child(el, 'Region')),
  }
  const inline = child(el, 'Style')
  // コンテナの id つきの Style は、共有スタイル（doc.styles）として保存する。地物の側にも持つと、二重に出る
  const style = inline && !(container && inline.getAttribute('id')) ? parseStyle(inline, ns) : undefined
  const geomEl = name === 'Placemark' ? children(el).find((c) => GEOMETRY_NAMES.includes(c.localName)) : undefined
  const geometry = geomEl ? parseGeometry(geomEl, doc.warnings, ns) : undefined
  const feature = readFeature(el, name, { ...base, style }, geometry, doc, ns)
  if (container) return feature // コンテナの残りは collect が集める
  const spec = featureSpec(name, viewEl, geometry ? geomEl : undefined, ns)
  const keep = capture(el, spec, ns, ['id'])
  return keep ? { ...feature, keep } : feature
}

/** gx:Playlist の中の、再生する項目 */
export function parsePlaylist(playlist: Element | undefined, warnings: string[], ns: Namespaces = {}): TourItem[] {
  const items: TourItem[] = []
  const skipped = new Set<string>()
  for (const c of playlist ? children(playlist) : []) {
    const duration = Math.max(num(c, 'duration', 0), 0)
    if (c.localName === 'FlyTo') items.push({ type: 'flyTo', duration, mode: text(c, 'flyToMode') === 'smooth' ? 'smooth' : 'bounce', view: parseView(child(c, 'LookAt') ?? child(c, 'Camera')) })
    else if (c.localName === 'Wait') items.push({ type: 'wait', duration })
    else if (c.localName === 'TourControl') {
      if ((text(c, 'playMode') ?? 'pause') === 'pause') items.push({ type: 'pause' })
    } else if (c.localName === 'SoundCue') {
      const href = text(c, 'href')
      if (href) items.push({ type: 'sound', href, delayedStart: Math.max(num(c, 'delayedStart', 0), 0) })
    } else if (c.localName === 'AnimatedUpdate') {
      const update = child(c, 'Update')
      if (update) items.push({ type: 'update', targetHref: text(update, 'targetHref') ?? '', changes: changesOf(update, ns), delayedStart: Math.max(num(c, 'delayedStart', 0), 0), duration })
    } else skipped.add(c.nodeName)
  }
  for (const n of skipped) warnings.push(t('ツアーの <{0}> は再生しません（保存では残します）', n))
  return items
}

type Base = Omit<Placemark, 'kind' | 'geometry'>

function readFeature(el: Element, name: string, base: Base, geometry: Geometry | undefined, doc: KmlDocument, ns: Namespaces): Feature {
  if (name === 'Placemark') return { kind: 'Placemark', ...base, geometry }
  if (name === 'GroundOverlay') return parseGroundOverlay(el, base, doc.warnings)
  if (name === 'ScreenOverlay') return parseScreenOverlay(el, base)
  if (name === 'PhotoOverlay') return parsePhotoOverlay(el, base, doc.warnings, ns)
  if (name === 'Tour') return { kind: 'Tour', ...base, tag: qname(el, ns) as 'gx:Tour' | 'Tour', items: parsePlaylist(child(el, 'Playlist'), doc.warnings, ns) }
  if (name === 'NetworkLink') {
    const nl: NetworkLink = {
      kind: 'NetworkLink',
      ...base,
      link: parseLink(child(el, 'Link') ?? child(el, 'Url')),
      refreshVisibility: bool(el, 'refreshVisibility', false),
      flyToView: bool(el, 'flyToView', false),
    }
    return nl
  }
  const folder: Folder = { kind: name as Folder['kind'], ...base, children: [] }
  collect(el, folder, doc)
  return folder
}

/** コンテナ直下の Style/StyleMap を文書へ登録し、Feature を子として積む。そのほかの要素は、コンテナに残す */
function collect(el: Element, into: Folder, doc: KmlDocument, top = false): void {
  const ns = (doc.namespaces ??= {})
  const viewEl = child(el, 'LookAt') ?? child(el, 'Camera')
  const spec: Spec = top ? {} : featureSpec(into.kind, viewEl, undefined, ns)
  const read = new Set<Element>()
  const extra: Element[] = []
  const position = new Map<Element, number>()
  for (const c of children(el)) {
    const id = c.getAttribute('id')
    if (c.localName === 'Style') {
      if (!id) continue
      doc.styles[id] = parseStyle(c, ns)
      read.add(c)
    } else if (c.localName === 'StyleMap') {
      if (!id) continue
      const sm: StyleMap = { id, pairs: {} }
      for (const pair of children(c, 'Pair')) {
        const key = text(pair, 'key') ?? 'normal'
        const inline = child(pair, 'Style')
        const url = text(pair, 'styleUrl')
        if (inline) sm.pairs[key] = parseStyle(inline, ns)
        else if (url) sm.pairs[key] = url
      }
      const keep = capture(c, { Pair: { many: true, spec: leaves('key styleUrl Style'), key: (p) => `Pair:${text(p, 'key') ?? 'normal'}` } }, ns, ['id'])
      if (keep) sm.keep = keep
      doc.styleMaps[id] = sm
      read.add(c)
    } else {
      const f = parseFeature(c, doc)
      if (f) {
        into.children.push(f)
        read.add(c)
      } else position.set(c, into.children.length)
    }
  }
  // 残り（扱わない要素、コンテナ自身の扱わない要素）を集める。地物の位置にあったものは、位置も覚える
  const rest: Spec = { ...spec }
  for (const c of read) rest[qname(c, ns)] = { many: true, when: (e) => read.has(e) }
  for (const c of children(el)) if (!Object.hasOwn(spec, qname(c, ns)) && !read.has(c)) extra.push(c)
  const keep = capture(el, rest, ns, top ? [] : ['id'])
  if (!keep) return
  const header = ['name', 'visibility', 'open', 'atom:author', 'atom:link', 'address', 'xal:AddressDetails', 'phoneNumber', 'Snippet', 'snippet', 'description', 'LookAt', 'Camera', 'TimeStamp', 'TimeSpan', 'gx:TimeStamp', 'gx:TimeSpan', 'styleUrl', 'Style', 'StyleMap', 'Region', 'Metadata', 'ExtendedData', 'gx:balloonVisibility', 'Schema', 'NetworkLinkControl']
  for (const x of keep.x ?? []) {
    if (header.includes(x.n)) continue
    // keep.x は子の順なので、同じ名前の要素を順に対応させる
    const i = extra.findIndex((e) => qname(e, ns) === x.n && position.has(e))
    if (i < 0) continue
    x.at = position.get(extra[i])!
    doc.warnings.push(t('未対応の要素（表示しません。保存では残します）: <{0}>', x.n))
    extra.splice(i, 1)
  }
  if (top) doc.keep = keep
  else into.keep = keep
}

/** KML 文字列を文書モデルへ。XML として不正なら Error を投げる */
export function parseKml(xml: string): KmlDocument {
  const dom = new DOMParser().parseFromString(xml, 'application/xml')
  const err = dom.getElementsByTagName('parsererror')[0]
  if (err) throw new Error(t('KML の XML 解析に失敗: {0}', err.textContent?.slice(0, 200)))

  const rootEl = dom.documentElement
  if (!rootEl || rootEl.localName !== 'kml') throw new Error(t('ルート要素が <kml> ではありません'))

  const doc: KmlDocument = {
    root: {
      kind: 'Document',
      visibility: true,
      open: true,
      children: [],
    },
    styles: {},
    styleMaps: {},
    warnings: [],
  }
  // <kml> 直下は Feature 1 つが標準だが、Style 等が並ぶ場合も collect が受ける
  collect(rootEl, doc.root, doc, true)
  // Document 1 つだけなら、それを根にして階層を 1 段減らす
  if (doc.root.children.length === 1 && doc.root.children[0].kind === 'Document') {
    doc.root = doc.root.children[0] as Folder
  }
  return doc
}
