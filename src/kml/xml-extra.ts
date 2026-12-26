// 文書モデルが扱わない要素・属性を、XML の断片のまま持ち、保存で書き戻すための部品（読み込んだ内容を失わない）。
// parse.ts は「読んだ要素の表（Spec）」に無いものを Keep に集め、serialize.ts は element() で XSD の順序の位置に戻す

import { claimPrefix } from './namespaces'

/** 断片のままの要素。n は接頭辞つきの名前（KML の要素は接頭辞なし） */
export interface RawXml {
  n: string
  xml: string
  /** コンテナの中の地物の位置にある要素の場合、その前にある地物の数 */
  at?: number
}
export interface Keep {
  /** 扱わない属性 */
  a?: Record<string, string>
  /** 扱わない子要素 */
  x?: RawXml[]
  /** 扱う子要素の中の Keep */
  s?: Record<string, Keep>
}
/** 接頭辞 → 名前空間の URI（保存で <kml> に宣言する） */
export type Namespaces = Record<string, string>

export const GX = 'http://www.google.com/kml/ext/2.2'
const KNOWN_PREFIX: Record<string, string> = {
  [GX]: 'gx',
  'http://www.w3.org/2005/Atom': 'atom',
  'urn:oasis:names:tc:ciq:xsdschema:xAL:2.0': 'xal',
}
const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const isKmlNs = (uri: string | null) => !uri || /^https?:\/\/(www\.opengis\.net\/kml|earth\.google\.com\/kml)\//.test(uri)

export function qname(el: Element, ns: Namespaces): string {
  const uri = el.namespaceURI
  if (isKmlNs(uri)) return el.localName
  const prefix = KNOWN_PREFIX[uri!] ?? el.prefix
  if (!prefix) return el.localName
  return `${claimPrefix(ns, prefix, uri!)}:${el.localName}`
}

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const escAttr = (s: string) => escText(s).replace(/"/g, '&quot;')

const isXmlns = (name: string) => name === 'xmlns' || name.startsWith('xmlns:')

/** 属性（名前空間の宣言を除く）。接頭辞のある属性の名前空間は ns に記録する */
function attributes(el: Element, ns: Namespaces): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of Array.from(el.attributes)) {
    if (isXmlns(a.name)) continue
    const i = a.name.indexOf(':')
    let name = a.name
    if (i > 0 && a.name.slice(0, i) !== 'xml') {
      const uri = a.namespaceURI ?? el.lookupNamespaceURI(a.name.slice(0, i))
      if (uri && uri !== XML_NS) name = `${claimPrefix(ns, a.name.slice(0, i), uri)}${a.name.slice(i)}`
    }
    out[name] = a.value
  }
  return out
}

export const attrText = (a: Record<string, string> | undefined) =>
  Object.entries(a ?? {}).map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')

/** 要素を文字列にする。接頭辞は gx・atom・xal にそろえ、宣言は持たせない（<kml> で宣言する） */
export function writeXml(el: Element, ns: Namespaces): string {
  const name = qname(el, ns)
  // 接頭辞の無い KML 以外の名前空間は、その場で宣言する
  const own = !name.includes(':') && !isKmlNs(el.namespaceURI) && el.parentElement?.namespaceURI !== el.namespaceURI ? ` xmlns="${escAttr(el.namespaceURI!)}"` : ''
  const body = Array.from(el.childNodes)
    .map((c) => {
      if (c.nodeType === 1) return writeXml(c as Element, ns)
      if (c.nodeType === 4) return `<![CDATA[${c.nodeValue ?? ''}]]>`
      return c.nodeType === 3 ? escText(c.nodeValue ?? '') : ''
    })
    .join('')
  const head = `<${name}${own}${attrText(attributes(el, ns))}`
  return body ? `${head}>${body}</${name}>` : `${head}/>`
}

/** 読んで文書モデルに入れる子要素 */
export interface Rule {
  /** その中の、読む子要素。無ければ、中身は全部読んだものとする */
  spec?: Spec
  /** 何度も現れてよい（Keep のキーは 名前#番号） */
  many?: boolean
  /** 読める内容のときだけ、読んだものとする（読めない内容は、断片で残す） */
  when?: (el: Element) => boolean
  /** Keep のキー（既定は名前） */
  key?: (el: Element) => string
}
export type Spec = Record<string, Rule>

/** el の、spec に無い属性（attrs は読む属性）と子要素を集める。何も無ければ undefined */
export function capture(el: Element, spec: Spec, ns: Namespaces, attrs: string[] = []): Keep | undefined {
  const keep: Keep = {}
  for (const [k, v] of Object.entries(attributes(el, ns))) if (!attrs.includes(k)) (keep.a ??= {})[k] = v
  const seen: Record<string, number> = {}
  for (const c of Array.from(el.children)) {
    const n = qname(c, ns)
    const rule = Object.hasOwn(spec, n) ? spec[n] : undefined
    const i = seen[n] ?? 0
    if (!rule || (i > 0 && !rule.many) || (rule.when && !rule.when(c))) {
      ;(keep.x ??= []).push({ n, xml: writeXml(c, ns) })
      continue
    }
    seen[n] = i + 1
    if (!rule.spec) continue
    const sub = capture(c, rule.spec, ns)
    if (sub) (keep.s ??= {})[rule.key ? rule.key(c) : rule.many ? `${n}#${i}` : n] = sub
  }
  return keep.a || keep.x || keep.s ? keep : undefined
}

// XSD（KML 2.2 と gx）の子要素の順序。断片を書き戻す位置を決める（表に無い名前は末尾）
const FEATURE = 'name visibility open atom:author atom:link address xal:AddressDetails phoneNumber Snippet snippet description LookAt Camera TimeStamp TimeSpan gx:TimeStamp gx:TimeSpan styleUrl Style StyleMap Region Metadata ExtendedData gx:balloonVisibility'
const GEOMETRY = 'gx:altitudeOffset extrude tessellate altitudeMode gx:altitudeMode gx:drawOrder coordinates outerBoundaryIs innerBoundaryIs'
const LINK = 'href gx:x gx:y gx:w gx:h refreshMode refreshInterval viewRefreshMode viewRefreshTime viewBoundScale viewFormat httpQuery'
const VIEW = 'gx:TimeStamp gx:TimeSpan gx:ViewerOptions gx:horizFov longitude latitude altitude heading tilt roll range altitudeMode gx:altitudeMode'
const OVERLAY = `${FEATURE} color drawOrder Icon`
const ORDER_TEXT: Record<string, string> = {
  kml: 'NetworkLinkControl Document Folder Placemark',
  Document: `${FEATURE} Schema`,
  Folder: FEATURE,
  Placemark: `${FEATURE} Point LineString LinearRing Polygon MultiGeometry Model gx:Track gx:MultiTrack`,
  NetworkLink: `${FEATURE} refreshVisibility flyToView Url Link`,
  GroundOverlay: `${OVERLAY} altitude altitudeMode gx:altitudeMode LatLonBox gx:LatLonQuad`,
  ScreenOverlay: `${OVERLAY} overlayXY screenXY rotationXY size rotation`,
  PhotoOverlay: `${OVERLAY} rotation ViewVolume ImagePyramid Point shape`,
  'gx:Tour': `${FEATURE} gx:Playlist`,
  Tour: `${FEATURE} Playlist`,
  Point: GEOMETRY,
  LineString: GEOMETRY,
  LinearRing: GEOMETRY,
  Polygon: GEOMETRY,
  Model: 'altitudeMode gx:altitudeMode Location Orientation Scale Link ResourceMap',
  Style: 'IconStyle LabelStyle LineStyle PolyStyle BalloonStyle ListStyle',
  StyleMap: 'Pair',
  Pair: 'key styleUrl Style',
  IconStyle: 'color colorMode scale heading Icon hotSpot',
  LabelStyle: 'color colorMode scale',
  LineStyle: 'color colorMode width gx:outerColor gx:outerWidth gx:physicalWidth gx:labelVisibility',
  PolyStyle: 'color colorMode fill outline',
  BalloonStyle: 'bgColor textColor text displayMode',
  ListStyle: 'listItemType bgColor ItemIcon maxSnippetLines',
  LookAt: VIEW,
  Camera: VIEW,
  Region: 'LatLonAltBox Lod',
  LatLonAltBox: 'north south east west minAltitude maxAltitude altitudeMode gx:altitudeMode',
  Lod: 'minLodPixels maxLodPixels minFadeExtent maxFadeExtent',
  LatLonBox: 'north south east west rotation',
  Link: LINK,
  Icon: LINK,
  ViewVolume: 'leftFov rightFov bottomFov topFov near',
  ImagePyramid: 'tileSize maxWidth maxHeight gridOrigin',
}
const ORDER = Object.fromEntries(Object.entries(ORDER_TEXT).map(([k, v]) => [k, v.split(' ')]))

export type Part = [name: string, xml: string]

/** 子要素の並び（書き出す順）に、断片を順序の位置へ差し込んで連結する */
export function mergeParts(parent: string, parts: Part[], extra: RawXml[] | undefined): string {
  const out = parts.filter((p) => p[1] !== '')
  if (extra?.length) {
    const order = ORDER[parent] ?? []
    const rank = (n: string) => {
      const i = order.indexOf(n)
      return i < 0 ? order.length : i
    }
    for (const e of extra) {
      const r = rank(e.n)
      const at = out.findIndex((p) => rank(p[0]) > r)
      out.splice(at < 0 ? out.length : at, 0, [e.n, e.xml])
    }
  }
  return out.map((p) => p[1]).join('')
}

/** 要素 name を、書き出す子要素 parts と、残しておいた属性・子要素から作る。空でも <name></name> を返す */
export function element(name: string, parts: Part[], keep?: Keep, attrs = ''): string {
  return `<${name}${attrs}${attrText(keep?.a)}>${mergeParts(name, parts, keep?.x)}</${name}>`
}
