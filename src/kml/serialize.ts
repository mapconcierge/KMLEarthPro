import { altModeTagName, isSeaFloor } from './altitude-mode'
import { formatKmlColor } from './color'
import type { AbstractView, Coord, Feature, Geometry, GroundOverlay, KmlDocument, Link, PhotoOverlay, Region, ScreenOverlay, Style, Vec2 } from './types'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const coords = (cs: Coord[]) => cs.map((c) => c.join(',')).join(' ')
const tag = (n: string, v: string | number | undefined) =>
  v === undefined ? '' : `<${n}>${esc(String(v))}</${n}>`

function style(s: Style, ind: string): string {
  const parts: string[] = []
  if (s.icon)
    parts.push(
      `<IconStyle>${s.icon.color ? tag('color', formatKmlColor(s.icon.color)) : ''}${tag('scale', s.icon.scale)}${s.icon.href ? `<Icon>${tag('href', s.icon.href)}</Icon>` : ''}${s.icon.hotSpot ? `<hotSpot x="${s.icon.hotSpot.x}" y="${s.icon.hotSpot.y}" xunits="${s.icon.hotSpot.xunits}" yunits="${s.icon.hotSpot.yunits}"/>` : ''}</IconStyle>`,
    )
  if (s.label)
    parts.push(
      `<LabelStyle>${s.label.color ? tag('color', formatKmlColor(s.label.color)) : ''}${tag('scale', s.label.scale)}</LabelStyle>`,
    )
  if (s.line)
    parts.push(
      `<LineStyle>${s.line.color ? tag('color', formatKmlColor(s.line.color)) : ''}${tag('width', s.line.width)}</LineStyle>`,
    )
  if (s.poly)
    parts.push(
      `<PolyStyle>${s.poly.color ? tag('color', formatKmlColor(s.poly.color)) : ''}${tag('fill', s.poly.fill === false ? 0 : 1)}${tag('outline', s.poly.outline === false ? 0 : 1)}</PolyStyle>`,
    )
  if (s.balloon) parts.push(`<BalloonStyle>${tag('text', s.balloon.text)}</BalloonStyle>`)
  if (s.list) parts.push(`<ListStyle>${tag('listItemType', s.list.listItemType)}</ListStyle>`)
  const idAttr = s.id ? ` id="${esc(s.id)}"` : ''
  return `${ind}<Style${idAttr}>${parts.join('')}</Style>\n`
}

function geometry(g: Geometry): string {
  switch (g.type) {
    case 'Point':
      return `<Point>${tag('extrude', g.extrude ? 1 : undefined)}${tag(altModeTagName(g.altitudeMode), g.altitudeMode)}${tag('coordinates', coords([g.coordinates]))}</Point>`
    case 'LineString':
      return `<LineString>${tag('extrude', g.extrude ? 1 : undefined)}${tag('tessellate', g.tessellate ? 1 : undefined)}${tag(altModeTagName(g.altitudeMode), g.altitudeMode)}${tag('coordinates', coords(g.coordinates))}</LineString>`
    case 'Polygon': {
      const ring = (c: Coord[]) => `<LinearRing>${tag('coordinates', coords(c))}</LinearRing>`
      return `<Polygon>${tag('extrude', g.extrude ? 1 : undefined)}${tag('tessellate', g.tessellate ? 1 : undefined)}${tag(altModeTagName(g.altitudeMode), g.altitudeMode)}<outerBoundaryIs>${ring(g.outer)}</outerBoundaryIs>${g.inner.map((r) => `<innerBoundaryIs>${ring(r)}</innerBoundaryIs>`).join('')}</Polygon>`
    }
    case 'Model': {
      const [lon, lat, alt] = g.coordinates
      const aliases = g.aliases.map((a) => `<Alias>${tag('targetHref', a.targetHref)}${tag('sourceHref', a.sourceHref)}</Alias>`).join('')
      // XSD の順序: altitudeMode → Location → Orientation → Scale → Link → ResourceMap
      return `<Model>${tag(altModeTagName(g.altitudeMode), g.altitudeMode)}<Location>${tag('longitude', lon)}${tag('latitude', lat)}${tag('altitude', alt)}</Location><Orientation>${tag('heading', g.heading)}${tag('tilt', g.tilt)}${tag('roll', g.roll)}</Orientation><Scale>${tag('x', g.scale.x)}${tag('y', g.scale.y)}${tag('z', g.scale.z)}</Scale>${link(g.link)}${aliases ? `<ResourceMap>${aliases}</ResourceMap>` : ''}</Model>`
    }
    case 'MultiGeometry':
      return `<MultiGeometry>${g.geometries.map(geometry).join('')}</MultiGeometry>`
  }
}

function view(v: AbstractView): string {
  const common = `${tag('longitude', v.longitude)}${tag('latitude', v.latitude)}${tag('altitude', v.altitude)}${tag('heading', v.heading)}${tag('tilt', v.tilt)}`
  const mode = tag(altModeTagName(v.altitudeMode), v.altitudeMode)
  return v.kind === 'LookAt'
    ? `<LookAt>${common}${tag('range', v.range)}${mode}</LookAt>`
    : `<Camera>${common}${tag('roll', v.roll)}${mode}</Camera>`
}

function region(r: Region | undefined): string {
  if (!r) return ''
  const b = r.box
  const lod = r.lod
    ? `<Lod>${tag('minLodPixels', r.lod.minLodPixels)}${tag('maxLodPixels', r.lod.maxLodPixels)}${tag('minFadeExtent', r.lod.minFadeExtent)}${tag('maxFadeExtent', r.lod.maxFadeExtent)}</Lod>`
    : ''
  return `<Region><LatLonAltBox>${tag('north', b.north)}${tag('south', b.south)}${tag('east', b.east)}${tag('west', b.west)}${tag('minAltitude', b.minAltitude)}${tag('maxAltitude', b.maxAltitude)}${b.altitudeMode === 'clampToGround' && b.minAltitude === undefined && b.maxAltitude === undefined ? '' : tag(altModeTagName(b.altitudeMode), b.altitudeMode)}</LatLonAltBox>${lod}</Region>`
}

function link(l: Link | undefined): string {
  if (!l) return ''
  return `<Link>${tag('href', l.href)}${tag('refreshMode', l.refreshMode)}${tag('refreshInterval', l.refreshInterval)}${tag('viewRefreshMode', l.viewRefreshMode)}${tag('viewRefreshTime', l.viewRefreshTime)}${tag('viewBoundScale', l.viewBoundScale)}${tag('viewFormat', l.viewFormat)}${tag('httpQuery', l.httpQuery)}</Link>`
}

/**
 * Feature 共通の子要素。KML の XSD の順序（name, visibility, open, description, AbstractView, styleUrl）に合わせる。
 * 順序が違うと XSD 不適合になる（visibility を description の後に出していたのを修正）
 */
function featureHead(f: Feature): string {
  return (
    tag('name', f.name) +
    (f.visibility ? '' : tag('visibility', 0)) +
    (f.kind !== 'Placemark' && f.open ? tag('open', 1) : '') +
    tag('description', f.description) +
    (f.view ? view(f.view) : '') +
    tag('styleUrl', f.styleUrl)
  )
}

/** GroundOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → altitude → altitudeMode → LatLonBox | gx:LatLonQuad */
function overlayBody(o: GroundOverlay): string {
  const b = o.box
  const box = b
    ? `<LatLonBox>${tag('north', b.north)}${tag('south', b.south)}${tag('east', b.east)}${tag('west', b.west)}${tag('rotation', b.rotation)}</LatLonBox>`
    : ''
  const quad = o.quad ? `<gx:LatLonQuad>${tag('coordinates', coords(o.quad))}</gx:LatLonQuad>` : ''
  return (
    (o.color ? tag('color', formatKmlColor(o.color)) : '') +
    tag('drawOrder', o.drawOrder) +
    (o.href !== undefined ? `<Icon>${tag('href', o.href)}</Icon>` : '') +
    tag('altitude', o.altitude) +
    (o.altitudeMode ? tag(altModeTagName(o.altitudeMode), o.altitudeMode) : '') +
    box +
    quad
  )
}

/** vec2Type の要素（属性は、あるものだけ出す） */
function vec2(name: string, v: Vec2 | undefined): string {
  if (!v) return ''
  const a = (n: string, val: string | number | undefined) => (val === undefined ? '' : ` ${n}="${esc(String(val))}"`)
  return `<${name}${a('x', v.x)}${a('y', v.y)}${a('xunits', v.xunits)}${a('yunits', v.yunits)}/>`
}

/** ScreenOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → overlayXY → screenXY → rotationXY → size → rotation */
function screenOverlayBody(o: ScreenOverlay): string {
  return (
    (o.color ? tag('color', formatKmlColor(o.color)) : '') +
    tag('drawOrder', o.drawOrder) +
    (o.href !== undefined ? `<Icon>${tag('href', o.href)}</Icon>` : '') +
    vec2('overlayXY', o.overlayXY) +
    vec2('screenXY', o.screenXY) +
    vec2('rotationXY', o.rotationXY) +
    vec2('size', o.size) +
    tag('rotation', o.rotation)
  )
}

/** PhotoOverlay 固有の要素。XSD の順序は color → drawOrder → Icon → rotation → ViewVolume → ImagePyramid → Point → shape */
function photoOverlayBody(o: PhotoOverlay): string {
  const v = o.viewVolume
  const p = o.imagePyramid
  return (
    (o.color ? tag('color', formatKmlColor(o.color)) : '') +
    tag('drawOrder', o.drawOrder) +
    (o.href !== undefined ? `<Icon>${tag('href', o.href)}</Icon>` : '') +
    tag('rotation', o.rotation) +
    (v ? `<ViewVolume>${tag('leftFov', v.leftFov)}${tag('rightFov', v.rightFov)}${tag('bottomFov', v.bottomFov)}${tag('topFov', v.topFov)}${tag('near', v.near)}</ViewVolume>` : '') +
    (p ? `<ImagePyramid>${tag('tileSize', p.tileSize)}${tag('maxWidth', p.maxWidth)}${tag('maxHeight', p.maxHeight)}${tag('gridOrigin', p.gridOrigin)}</ImagePyramid>` : '') +
    (o.point ? geometry(o.point) : '') +
    tag('shape', o.shape)
  )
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
    (f.kind === 'GroundOverlay' && (!!f.quad || (!!f.altitudeMode && isSeaFloor(f.altitudeMode)))) ||
    (f.kind === 'PhotoOverlay' && geomUsesGx(f.point))
  return own || ((f.kind === 'Document' || f.kind === 'Folder') && f.children.some(usesGx))
}

function feature(f: Feature, ind: string): string {
  const idAttr = f.id ? ` id="${esc(f.id)}"` : ''
  const head = featureHead(f)
  // XSD の順序: head → Style → Region → 種別ごとの要素
  const inline = (f.style ? style(f.style, '') : '') + region(f.region)
  if (f.kind === 'Placemark')
    return `${ind}<Placemark${idAttr}>${head}${inline}${f.geometry ? geometry(f.geometry) : ''}</Placemark>\n`
  if (f.kind === 'GroundOverlay') return `${ind}<GroundOverlay${idAttr}>${head}${inline}${overlayBody(f)}</GroundOverlay>\n`
  if (f.kind === 'ScreenOverlay') return `${ind}<ScreenOverlay${idAttr}>${head}${inline}${screenOverlayBody(f)}</ScreenOverlay>\n`
  if (f.kind === 'PhotoOverlay') return `${ind}<PhotoOverlay${idAttr}>${head}${inline}${photoOverlayBody(f)}</PhotoOverlay>\n`
  if (f.kind === 'NetworkLink')
    return `${ind}<NetworkLink${idAttr}>${head}${inline}${f.refreshVisibility ? tag('refreshVisibility', 1) : ''}${f.flyToView ? tag('flyToView', 1) : ''}${link(f.link)}</NetworkLink>\n`
  return `${ind}<${f.kind}${idAttr}>${head}${inline}\n${f.children.map((c) => feature(c, ind + '  ')).join('')}${ind}</${f.kind}>\n`
}

/** 文書モデルを KML 2.2 文字列へ。共有 Style/StyleMap は根コンテナの先頭へ出力する */
export function serializeKml(doc: KmlDocument): string {
  const root = doc.root
  const styles = Object.values(doc.styles)
    .map((s) => style(s, '    '))
    .join('')
  const maps = Object.values(doc.styleMaps)
    .map((m) => {
      const pairs = Object.entries(m.pairs)
        .map(([k, v]) =>
          typeof v === 'string'
            ? `<Pair>${tag('key', k)}${tag('styleUrl', v)}</Pair>`
            : `<Pair>${tag('key', k)}${style(v, '').trim()}</Pair>`,
        )
        .join('')
      return `    <StyleMap id="${esc(m.id)}">${pairs}</StyleMap>\n`
    })
    .join('')
  // 根が Folder の場合も Document で包んで共有スタイルを置ける形にする
  const body =
    root.kind === 'Document'
      ? `  <Document${root.id ? ` id="${esc(root.id)}"` : ''}>${featureHead(root)}\n${styles}${maps}${region(root.region)}${root.children.map((c) => feature(c, '    ')).join('')}  </Document>\n`
      : `  <Document>\n${styles}${maps}${feature(root, '    ')}  </Document>\n`
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"${usesGx(root) ? ' xmlns:gx="http://www.google.com/kml/ext/2.2"' : ''}>\n${body}</kml>\n`
}
