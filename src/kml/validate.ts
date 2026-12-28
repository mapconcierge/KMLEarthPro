// XSD では表せない KML の制約（要素間の整合・値の範囲）を検査する。
// 根拠は OGC 12-007r2（KML 2.3）本文の "shall" の記述。ATS（OGC 14-068）本文は入手できておらず、
// ここは ATS の全テストの実装ではない（一部の項目に絞った検査）。出典を確認できていない項目は warning とする。
// DOMParser ベースなのでブラウザ・vitest(happy-dom) の両方で動く。

import { GX_NS, isClamp, parseAltitudeMode } from './altitude-mode'
import { t } from '../i18n'

export type IssueSeverity = 'error' | 'warning'

export interface KmlIssue {
  severity: IssueSeverity
  /** 規則 ID（docs/kml-conformance.csv や fixtures と対応） */
  rule: string
  message: string
  /** 該当要素の目印（例: Placemark「名前」/ Point） */
  where: string
}

export const RULES = {
  styleUrlTarget: 'KML-V001', // styleUrl の #id は文書内の Style/StyleMap の id（12-007r2 の styleUrl の記述）
  extrudeAltitude: 'KML-V002', // extrude は altitudeMode が relativeToGround か absolute のとき
  tessellateClamp: 'KML-V003', // tessellate は altitudeMode が clampToGround のとき
  pairContent: 'KML-V004', // Pair は key と、styleUrl か Style/StyleMap を持つ
  lookAtRequired: 'KML-V005', // LookAt は longitude / latitude / range を持つ
  coordinateSyntax: 'KML-V006', // coordinates は lon,lat[,alt] の組。範囲は KML の座標参照系（LonLat84）
  ringClosed: 'KML-V007', // LinearRing は 4 点以上で閉じる（出典未確認・warning）
  lineMinPoints: 'KML-V008', // LineString は 2 点以上（出典未確認・warning）
  boxLatitude: 'KML-V009', // LatLonAltBox は north ≥ south（出典未確認・warning。west > east は日付変更線をまたぐので許す）
  overlayBox: 'KML-V011', // GroundOverlay の LatLonBox は north ≥ south・緯度 ±90・経度 ±180・rotation ±180（出典未確認・warning）
  overlayExtent: 'KML-V012', // GroundOverlay は LatLonBox か gx:LatLonQuad を持つ（出典未確認・warning）
  screenXY: 'KML-V013', // ScreenOverlay は Update の外では screenXY を含むべき（OGC 07-147r2 11.7.2。should なので warning）
  screenOverlayIcon: 'KML-V014', // ScreenOverlay に Icon の href が無い（貼る画像が無い。出典未確認・warning）
  photoOverlay: 'KML-V015', // PhotoOverlay は Icon の href（写真）と Point（位置）を持つ（出典未確認・warning）
  lodRange: 'KML-V010', // Lod は maxLodPixels が -1（上限なし）でない限り minLodPixels 以上（出典未確認・warning）
} as const

const names = (el: Element) => Array.from(el.children).map((c) => c.localName)
const child = (el: Element, n: string) => Array.from(el.children).find((c) => c.localName === n)
const text = (el: Element, n: string) => child(el, n)?.textContent?.trim()

/** 目印用: 直近の Feature の name と、要素名 */
function where(el: Element): string {
  let f: Element | null = el
  while (f && !['Placemark', 'Folder', 'Document', 'GroundOverlay', 'ScreenOverlay', 'PhotoOverlay'].includes(f.localName)) f = f.parentElement
  const label = f && text(f, 'name')
  return `${label ? t('{0}「{1}」/ ', f!.localName, label) : ''}${el.localName}`
}

const inUpdate = (el: Element) => {
  for (let p = el.parentElement; p; p = p.parentElement) if (p.localName === 'Update') return true
  return false
}

function parseTuples(raw: string): { tuples: number[][]; bad: string[] } {
  const tuples: number[][] = []
  const bad: string[] = []
  for (const t of raw.trim().split(/\s+/).filter(Boolean)) {
    const n = t.split(',').map((x) => (x.trim() === '' ? NaN : Number(x)))
    if (n.length < 2 || n.length > 3 || n.some((v) => !Number.isFinite(v))) bad.push(t)
    else tuples.push(n)
  }
  return { tuples, bad }
}

export function validateKmlSemantics(xml: string): KmlIssue[] {
  const dom = new DOMParser().parseFromString(xml, 'application/xml')
  if (dom.getElementsByTagName('parsererror')[0]) return []
  const issues: KmlIssue[] = []
  const add = (severity: IssueSeverity, rule: string, message: string, el: Element) =>
    issues.push({ severity, rule, message, where: where(el) })

  const all = Array.from(dom.getElementsByTagName('*'))
  const styleIds = new Set(
    all.filter((e) => (e.localName === 'Style' || e.localName === 'StyleMap') && e.getAttribute('id')).map((e) => e.getAttribute('id')!),
  )

  for (const el of all) {
    switch (el.localName) {
      case 'styleUrl': {
        const v = el.textContent?.trim() ?? ''
        // 外部ファイル参照（file.kml#id）は検査しない。# で始まる文書内参照だけ
        if (v.startsWith('#') && !styleIds.has(v.slice(1))) {
          add('error', RULES.styleUrlTarget, t('styleUrl "{0}" の参照先の Style/StyleMap が文書内に無い', v), el)
        }
        break
      }
      case 'Point':
      case 'LineString':
      case 'LinearRing':
      case 'Polygon': {
        // gx:altitudeMode（海底系）があれば、それが実際の指定
        const gxMode = Array.from(el.children).find((c) => c.localName === 'altitudeMode' && c.namespaceURI === GX_NS)?.textContent?.trim()
        const mode = parseAltitudeMode(gxMode || text(el, 'altitudeMode'))
        const flag = (n: string) => ['1', 'true'].includes((text(el, n) ?? '').toLowerCase())
        if (flag('extrude') && isClamp(mode)) {
          add('error', RULES.extrudeAltitude, t('extrude=1 には altitudeMode が relativeToGround・absolute・relativeToSeaFloor のいずれか必要（現在 {0}）', mode), el)
        }
        if (flag('tessellate') && !isClamp(mode)) {
          add('error', RULES.tessellateClamp, t('tessellate=1 には altitudeMode=clampToGround か clampToSeaFloor が必要（現在 {0}）', mode), el)
        }
        break
      }
      case 'Pair': {
        const hasStyle = names(el).some((n) => n === 'styleUrl' || n === 'Style' || n === 'StyleMap')
        if (!inUpdate(el) && (!child(el, 'key') || !hasStyle)) {
          add('error', RULES.pairContent, t('Pair には key と、styleUrl か Style/StyleMap が必要'), el)
        }
        break
      }
      case 'LookAt': {
        if (inUpdate(el)) break
        const missing = ['longitude', 'latitude', 'range'].filter((n) => !child(el, n))
        if (missing.length) add('error', RULES.lookAtRequired, t('LookAt に {0} が無い', missing.join(', ')), el)
        break
      }
      case 'LatLonAltBox': {
        const n = Number(text(el, 'north'))
        const so = Number(text(el, 'south'))
        if (Number.isFinite(n) && Number.isFinite(so) && n < so) {
          add('warning', RULES.boxLatitude, t('LatLonAltBox の north({0}) が south({1}) より小さい（出典未確認）', n, so), el)
        }
        break
      }
      case 'GroundOverlay': {
        if (inUpdate(el)) break
        if (!child(el, 'LatLonBox') && !child(el, 'LatLonQuad')) {
          add('warning', RULES.overlayExtent, t('GroundOverlay に LatLonBox も gx:LatLonQuad も無い（貼る範囲が分からない。出典未確認）'), el)
        }
        const icon = child(el, 'Icon')
        if (!icon || !text(icon, 'href')) {
          add('warning', RULES.overlayExtent, t('GroundOverlay に Icon の href が無い（貼る画像が無い。出典未確認）'), el)
        }
        break
      }
      case 'ScreenOverlay': {
        if (inUpdate(el)) break
        if (!child(el, 'screenXY')) {
          add('warning', RULES.screenXY, t('ScreenOverlay に screenXY が無い（Update の外では含むべき。仕様 11.7.2）。画像の位置が決まらない'), el)
        }
        const icon = child(el, 'Icon')
        if (!icon || !text(icon, 'href')) {
          add('warning', RULES.screenOverlayIcon, t('ScreenOverlay に Icon の href が無い（貼る画像が無い。出典未確認）'), el)
        }
        break
      }
      case 'PhotoOverlay': {
        if (inUpdate(el)) break
        const icon = child(el, 'Icon')
        if (!icon || !text(icon, 'href')) add('warning', RULES.photoOverlay, t('PhotoOverlay に Icon の href が無い（表示する写真が無い。出典未確認）'), el)
        if (!child(el, 'Point')) add('warning', RULES.photoOverlay, t('PhotoOverlay に Point が無い（写真の位置が分からず、地図に出せない。出典未確認）'), el)
        break
      }
      case 'LatLonBox': {
        if (el.parentElement?.localName !== 'GroundOverlay') break
        const v = Object.fromEntries(['north', 'south', 'east', 'west', 'rotation'].map((n) => [n, text(el, n) === undefined ? undefined : Number(text(el, n))]))
        const bad: string[] = []
        if (v.north !== undefined && v.south !== undefined && v.north < v.south) bad.push(t('north({0}) が south({1}) より小さい', v.north, v.south))
        for (const n of ['north', 'south'] as const) if (v[n] !== undefined && Math.abs(v[n]!) > 90) bad.push(t('{0}({1}) が緯度 ±90 の範囲外', n, v[n]))
        for (const n of ['east', 'west'] as const) if (v[n] !== undefined && Math.abs(v[n]!) > 180) bad.push(t('{0}({1}) が経度 ±180 の範囲外', n, v[n]))
        if (v.rotation !== undefined && Math.abs(v.rotation) > 180) bad.push(t('rotation({0}) が ±180 の範囲外', v.rotation))
        for (const m of bad) add('warning', RULES.overlayBox, t('GroundOverlay の LatLonBox: {0}（出典未確認）', m), el)
        break
      }
      case 'Lod': {
        const min = Number(text(el, 'minLodPixels') ?? 0)
        const max = Number(text(el, 'maxLodPixels') ?? -1)
        if (Number.isFinite(min) && Number.isFinite(max) && max !== -1 && max < min) {
          add('warning', RULES.lodRange, t('Lod の maxLodPixels({0}) が minLodPixels({1}) より小さい（出典未確認）', max, min), el)
        }
        break
      }
      case 'coordinates': {
        const parent = el.parentElement?.localName
        if (parent === 'LatLonQuad') break
        const { tuples, bad } = parseTuples(el.textContent ?? '')
        for (const tuple of bad) add('error', RULES.coordinateSyntax, t('座標 "{0}" は lon,lat[,alt] の形式でない', tuple), el)
        for (const [lon, lat] of tuples) {
          if (Math.abs(lon) > 180 || Math.abs(lat) > 90) {
            add('error', RULES.coordinateSyntax, t('座標 {0},{1} が経度 ±180 / 緯度 ±90 の範囲外', lon, lat), el)
          }
        }
        if (parent === 'LinearRing' && bad.length === 0) {
          const first = tuples[0]
          const last = tuples[tuples.length - 1]
          const closed = first && last && first[0] === last[0] && first[1] === last[1]
          if (tuples.length < 4 || !closed) {
            add('warning', RULES.ringClosed, t('LinearRing は 4 点以上で、最初と最後の点が同じ（閉じている）必要がある（出典未確認）'), el)
          }
        }
        if (parent === 'LineString' && bad.length === 0 && tuples.length < 2) {
          add('warning', RULES.lineMinPoints, t('LineString は 2 点以上必要（出典未確認）'), el)
        }
        break
      }
    }
  }
  return issues
}
