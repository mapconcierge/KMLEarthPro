import { altModeTagName, isSeaFloor } from './altitude-mode'
import { formatKmlColor } from './color'
import type { AbstractView, AltitudeMode, Coord, Feature, Folder, Geometry, GroundOverlay, KmlColor, KmlDocument, Link, PhotoOverlay, Region, ScreenOverlay, Style, Vec2 } from './types'
import { attrText, element, GX, mergeParts, type Keep, type Part } from './xml-extra'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const coords = (cs: Coord[]) => cs.map((c) => c.join(',')).join(' ')
const tag = (n: string, v: string | number | undefined) =>
  v === undefined ? '' : `<${n}>${esc(String(v))}</${n}>`

const num = (n: string, v: string | number | undefined): Part => [n, tag(n, v)]
const colorPart = (c: KmlColor | undefined): Part => ['color', c ? tag('color', formatKmlColor(c)) : '']
const alt = (mode: AltitudeMode | undefined): Part => (mode ? [altModeTagName(mode), tag(altModeTagName(mode), mode)] : ['altitudeMode', ''])
const sub = (k: Keep | undefined, name: string): Keep | undefined => k?.s?.[name]
/** 値があるか、残した内容があるときだけ出す要素 */
const optional = (name: string, parts: Part[], keep: Keep | undefined, attrs = ''): Part => [name, keep || parts.some((p) => p[1]) ? element(name, parts, keep, attrs) : '']

function style(s: Style, ind: string): string {
  const k = s.keep
  const icon = s.icon
  const h = icon?.hotSpot
  const block = (name: string, on: unknown, parts: () => Part[]): Part => [name, on ? element(name, parts(), sub(k, name)) : '']
  const parts: Part[] = [
    block('IconStyle', icon, () => [
      colorPart(icon!.color),
      num('scale', icon!.scale),
      optional('Icon', [num('href', icon!.href || undefined)], sub(sub(k, 'IconStyle'), 'Icon')),
      ['hotSpot', h ? `<hotSpot x="${h.x}" y="${h.y}" xunits="${h.xunits}" yunits="${h.yunits}"/>` : ''],
    ]),
    block('LabelStyle', s.label, () => [colorPart(s.label!.color), num('scale', s.label!.scale)]),
    block('LineStyle', s.line, () => [colorPart(s.line!.color), num('width', s.line!.width)]),
    block('PolyStyle', s.poly, () => [colorPart(s.poly!.color), num('fill', s.poly!.fill === false ? 0 : 1), num('outline', s.poly!.outline === false ? 0 : 1)]),
    block('BalloonStyle', s.balloon, () => [num('text', s.balloon!.text)]),
    block('ListStyle', s.list, () => [num('listItemType', s.list!.listItemType)]),
  ]
  return `${ind}${element('Style', parts, k, s.id ? ` id="${esc(s.id)}"` : '')}\n`
}

function geometry(g: Geometry): string {
  const k = g.keep
  const flag = (n: string, v: boolean): Part => num(n, v ? 1 : undefined)
  switch (g.type) {
    case 'Point':
      return element('Point', [flag('extrude', g.extrude), alt(g.altitudeMode), num('coordinates', coords([g.coordinates]))], k)
    case 'LineString':
      return element('LineString', [flag('extrude', g.extrude), flag('tessellate', g.tessellate), alt(g.altitudeMode), num('coordinates', coords(g.coordinates))], k)
    case 'Polygon': {
      const boundary = (name: string, c: Coord[], key: string): Part => {
        const b = sub(k, key)
        return [name, element(name, [['LinearRing', element('LinearRing', [num('coordinates', coords(c))], sub(b, 'LinearRing'))]], b)]
      }
      return element('Polygon', [
        flag('extrude', g.extrude),
        flag('tessellate', g.tessellate),
        alt(g.altitudeMode),
        boundary('outerBoundaryIs', g.outer, 'outerBoundaryIs'),
        ...g.inner.map((r, i) => boundary('innerBoundaryIs', r, `innerBoundaryIs#${i}`)),
      ], k)
    }
    case 'Model': {
      const [lon, lat, altitude] = g.coordinates
      const aliases = g.aliases.map((a): Part => ['Alias', `<Alias>${tag('targetHref', a.targetHref)}${tag('sourceHref', a.sourceHref)}</Alias>`])
      // XSD の順序: altitudeMode → Location → Orientation → Scale → Link → ResourceMap
      return element('Model', [
        alt(g.altitudeMode),
        ['Location', element('Location', [num('longitude', lon), num('latitude', lat), num('altitude', altitude)], sub(k, 'Location'))],
        ['Orientation', element('Orientation', [num('heading', g.heading), num('tilt', g.tilt), num('roll', g.roll)], sub(k, 'Orientation'))],
        ['Scale', element('Scale', [num('x', g.scale.x), num('y', g.scale.y), num('z', g.scale.z)], sub(k, 'Scale'))],
        ['Link', link(g.link, sub(k, 'Link'))],
        optional('ResourceMap', aliases, sub(k, 'ResourceMap')),
      ], k)
    }
    case 'MultiGeometry':
      return element('MultiGeometry', g.geometries.map((c): Part => [c.type, geometry(c)]), k)
  }
}

function view(v: AbstractView, keep: Keep | undefined): string {
  const common: Part[] = [num('longitude', v.longitude), num('latitude', v.latitude), num('altitude', v.altitude), num('heading', v.heading), num('tilt', v.tilt)]
  return element(v.kind, [...common, v.kind === 'LookAt' ? num('range', v.range) : num('roll', v.roll), alt(v.altitudeMode)], sub(keep, v.kind))
}

function region(r: Region | undefined, keep: Keep | undefined): string {
  if (!r) return ''
  const b = r.box
  const k = sub(keep, 'Region')
  const noAlt = b.altitudeMode === 'clampToGround' && b.minAltitude === undefined && b.maxAltitude === undefined
  const box = element('LatLonAltBox', [num('north', b.north), num('south', b.south), num('east', b.east), num('west', b.west), num('minAltitude', b.minAltitude), num('maxAltitude', b.maxAltitude), alt(noAlt ? undefined : b.altitudeMode)], sub(k, 'LatLonAltBox'))
  const l = r.lod
  const lod = l ? element('Lod', [num('minLodPixels', l.minLodPixels), num('maxLodPixels', l.maxLodPixels), num('minFadeExtent', l.minFadeExtent), num('maxFadeExtent', l.maxFadeExtent)], sub(k, 'Lod')) : ''
  return element('Region', [['LatLonAltBox', box], ['Lod', lod]], k)
}

function link(l: Link | undefined, keep: Keep | undefined): string {
  if (!l) return ''
  return element('Link', (['href', 'refreshMode', 'refreshInterval', 'viewRefreshMode', 'viewRefreshTime', 'viewBoundScale', 'viewFormat', 'httpQuery'] as const).map((n) => num(n, l[n])), keep)
}

/**
 * Feature 共通の子要素。KML の XSD の順序（name, visibility, open, description, AbstractView, styleUrl）に合わせる。
 * 順序が違うと XSD 不適合になる（visibility を description の後に出していたのを修正）
 */
function featureHead(f: Feature): Part[] {
  return [
    num('name', f.name),
    num('visibility', f.visibility ? undefined : 0),
    num('open', f.open ? 1 : undefined),
    num('description', f.description),
    f.view ? [f.view.kind, view(f.view, f.keep)] : ['LookAt', ''],
    num('styleUrl', f.styleUrl),
  ]
}

const icon = (href: string | undefined, keep: Keep | undefined): Part => optional('Icon', [num('href', href)], sub(keep, 'Icon'))

/** GroundOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → altitude → altitudeMode → LatLonBox | gx:LatLonQuad */
function overlayBody(o: GroundOverlay): Part[] {
  const b = o.box
  return [
    colorPart(o.color),
    num('drawOrder', o.drawOrder),
    icon(o.href, o.keep),
    num('altitude', o.altitude),
    alt(o.altitudeMode),
    ['LatLonBox', b ? element('LatLonBox', [num('north', b.north), num('south', b.south), num('east', b.east), num('west', b.west), num('rotation', b.rotation)], sub(o.keep, 'LatLonBox')) : ''],
    ['gx:LatLonQuad', o.quad ? element('gx:LatLonQuad', [num('coordinates', coords(o.quad))], sub(o.keep, 'gx:LatLonQuad')) : ''],
  ]
}

/** vec2Type の要素（属性は、あるものだけ出す） */
function vec2(name: string, v: Vec2 | undefined): Part {
  if (!v) return [name, '']
  const a = (n: string, val: string | number | undefined) => (val === undefined ? '' : ` ${n}="${esc(String(val))}"`)
  return [name, `<${name}${a('x', v.x)}${a('y', v.y)}${a('xunits', v.xunits)}${a('yunits', v.yunits)}/>`]
}

/** ScreenOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → overlayXY → screenXY → rotationXY → size → rotation */
function screenOverlayBody(o: ScreenOverlay): Part[] {
  return [colorPart(o.color), num('drawOrder', o.drawOrder), icon(o.href, o.keep), vec2('overlayXY', o.overlayXY), vec2('screenXY', o.screenXY), vec2('rotationXY', o.rotationXY), vec2('size', o.size), num('rotation', o.rotation)]
}

/** PhotoOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → rotation → ViewVolume → ImagePyramid → Point → shape */
function photoOverlayBody(o: PhotoOverlay): Part[] {
  const v = o.viewVolume
  const p = o.imagePyramid
  return [
    colorPart(o.color),
    num('drawOrder', o.drawOrder),
    icon(o.href, o.keep),
    num('rotation', o.rotation),
    ['ViewVolume', v ? element('ViewVolume', (['leftFov', 'rightFov', 'bottomFov', 'topFov', 'near'] as const).map((n) => num(n, v[n])), sub(o.keep, 'ViewVolume')) : ''],
    ['ImagePyramid', p ? element('ImagePyramid', (['tileSize', 'maxWidth', 'maxHeight', 'gridOrigin'] as const).map((n) => num(n, p[n])), sub(o.keep, 'ImagePyramid')) : ''],
    ['Point', o.point ? geometry(o.point) : ''],
    num('shape', o.shape),
  ]
}

/** ジオメトリ（MultiGeometry の中も）が、海底系の高度モード（gx:altitudeMode）を使うか */
const geomUsesGx = (g: Geometry | undefined): boolean =>
  !g ? false : g.type === 'MultiGeometry' ? g.geometries.some(geomUsesGx) : isSeaFloor(g.altitudeMode)

/** 文書中に gx 拡張（gx:LatLonQuad・gx:altitudeMode）が 1 つでもあるか（あれば gx の名前空間を宣言する） */
function usesGx(f: Feature): boolean {
  const own =
    (f.view ? isSeaFloor(f.view.altitudeMode) : false) ||
    (f.region ? isSeaFloor(f.region.box.altitudeMode) : false) ||
    (f.kind === 'Placemark' && geomUsesGx(f.geometry)) ||
    (f.kind === 'Tour' && f.tag === 'gx:Tour') ||
    (f.kind === 'GroundOverlay' && (!!f.quad || (!!f.altitudeMode && isSeaFloor(f.altitudeMode)))) ||
    (f.kind === 'PhotoOverlay' && geomUsesGx(f.point))
  return own || ((f.kind === 'Document' || f.kind === 'Folder') && f.children.some(usesGx))
}

/** コンテナの中身（子の地物と、地物の位置にあった扱わない要素） */
function childrenXml(f: Folder, ind: string): string {
  const out = f.children.map((c) => feature(c, ind))
  // 後ろから入れると、前の位置がずれない
  const placed = (f.keep?.x ?? []).filter((x) => x.at !== undefined)
  for (const x of [...placed].reverse()) out.splice(Math.min(x.at!, f.children.length), 0, `${ind}${x.xml}\n`)
  return out.join('')
}

/** 地物の位置にないもの（コンテナの見出しの部分）だけの Keep */
const headKeep = (k: Keep | undefined): Keep | undefined => k && { ...k, x: k.x?.filter((x) => x.at === undefined) }

function feature(f: Feature, ind: string): string {
  const idAttr = f.id ? ` id="${esc(f.id)}"` : ''
  // XSD の順序: head → Style → Region → 種別ごとの要素
  const parts: Part[] = [...featureHead(f), ['Style', f.style ? style(f.style, '').trim() : ''], ['Region', region(f.region, f.keep)]]
  if (f.kind === 'Placemark') parts.push(f.geometry ? [f.geometry.type, geometry(f.geometry)] : ['Point', ''])
  else if (f.kind === 'GroundOverlay') parts.push(...overlayBody(f))
  else if (f.kind === 'ScreenOverlay') parts.push(...screenOverlayBody(f))
  else if (f.kind === 'PhotoOverlay') parts.push(...photoOverlayBody(f))
  else if (f.kind === 'NetworkLink') parts.push(num('refreshVisibility', f.refreshVisibility ? 1 : undefined), num('flyToView', f.flyToView ? 1 : undefined), ['Link', link(f.link, sub(f.keep, 'Link'))])
  else if (f.kind === 'Tour') return `${ind}${element(f.tag, parts, f.keep, idAttr)}\n` // Playlist は keep にある
  else {
    const k = headKeep(f.keep)
    return `${ind}<${f.kind}${idAttr}${attrText(k?.a)}>${mergeParts(f.kind, parts, k?.x)}\n${childrenXml(f, ind + '  ')}${ind}</${f.kind}>\n`
  }
  return `${ind}${element(f.kind, parts, f.keep, idAttr)}\n`
}

/** 文書モデルを KML 2.2 文字列へ。共有 Style/StyleMap は根コンテナの先頭へ出力する */
export function serializeKml(doc: KmlDocument): string {
  const root = doc.root
  const styles = Object.values(doc.styles)
    .map((s) => style(s, '    '))
    .join('')
  const maps = Object.values(doc.styleMaps)
    .map((m) => {
      const pairs = Object.entries(m.pairs).map(([k, v]): Part => [
        'Pair',
        element('Pair', [num('key', k), typeof v === 'string' ? num('styleUrl', v) : ['Style', style(v, '').trim()]], sub(m.keep, `Pair:${k}`)),
      ])
      return `    ${element('StyleMap', pairs, m.keep, ` id="${esc(m.id)}"`)}\n`
    })
    .join('')
  // 根が Folder の場合も Document で包んで共有スタイルを置ける形にする
  let body: string
  if (root.kind === 'Document') {
    const k = headKeep(root.keep)
    // XSD の順序: 見出し → 共有スタイル → Region → ExtendedData など → Schema → 地物
    const head = mergeParts('Document', [...featureHead(root), ['Style', styles || maps ? `\n${styles}${maps}` : ''], ['Region', region(root.region, root.keep)]], k?.x)
    body = `  <Document${root.id ? ` id="${esc(root.id)}"` : ''}${attrText(k?.a)}>${head}\n${childrenXml(root, '    ')}  </Document>\n`
  } else body = `  <Document>\n${styles}${maps}${feature(root, '    ')}  </Document>\n`

  const ns: Record<string, string> = { ...doc.namespaces }
  if (usesGx(root)) ns.gx = GX
  const declarations = Object.entries(ns).map(([p, uri]) => ` xmlns:${p}="${esc(uri)}"`).join('')
  const extra = doc.keep?.x ?? []
  const content = mergeParts('kml', [['Document', body]], extra)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"${declarations}${attrText(doc.keep?.a)}>\n${content}</kml>\n`
}
