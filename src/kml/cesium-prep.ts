import { hasElevatedGeometry, resolveKmlAltitudes, type HeightSources } from './altitude'
import { inlineResourceHrefs } from './archive-hrefs'
import { readKmlFile, writeKmz } from './kmz'
import { resourceKey, upgradeInsecureUrl } from './style'

// Cesium の KmlDataSource に渡す前の下ごしらえ。
// NetworkLink は、種類によらず Cesium に渡さず取り除き、linkManager が取得して派生エントリとして描かせる。理由:
// - 自己参照・循環する NetworkLink で、KmlDataSource は同じ URL を際限なく取得してタブがクラッシュする
//   （Cesium 1.147.0 単体で再現。processNetworkLink に深さの上限も取得済み URL の記録も見当たらない。Issue #10）。
//   linkManager は、循環参照の検出と深さの上限で止める
// - viewRefreshMode=onRegion は KmlDataSource が警告つきで無視する
// - onStop は再取得の URL に最初の読み込み時の BBOX が残り続ける（Cesium 1.145 のソースと単体ページでの再現で確認）。
//   processNetworkLinkQueryString が href（Resource）の [bboxWest] などを読み込み時に置換して書き換え、その同じ href を
//   networkLinkInfo.href として保持するため、更新時に clone した href にはもう置換するプレースホルダーが無い（Issue #7）
// 取得は、MapLibre・Navara と同じ linkManager に一本化している（更新モード・表示範囲連動・flyToView も同じ挙動になる）。

/**
 * NetworkLink（入れ子のフォルダ内・旧形式の Url も含む）をすべて取り除いた KML 文字列。
 * NetworkLink が無ければ null（呼び出し側は元のファイルをそのまま使う）
 */
export function stripNetworkLinks(kml: string): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const links = Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'NetworkLink')
  for (const nl of links) nl.parentNode?.removeChild(nl)
  return links.length ? new XMLSerializer().serializeToString(doc) : null
}

/**
 * <PhotoOverlay> を、同じ名前・視点・スタイル・Point の <Placemark> に書き換えた KML 文字列（PhotoOverlay が無ければ null）。
 * Cesium の KmlDataSource は PhotoOverlay を描かないので、位置のマーカーだけを Placemark として描かせる（写真は、ビューアーで見る）。
 * Point が無い PhotoOverlay は、描くものが無いので取り除く
 */
export function photoOverlaysToPlacemarks(kml: string): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const photos = Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'PhotoOverlay')
  if (!photos.length) return null
  const keep = new Set(['name', 'visibility', 'open', 'description', 'LookAt', 'Camera', 'styleUrl', 'Style', 'Region', 'Point', 'ExtendedData', 'Snippet'])
  for (const p of photos) {
    if (!Array.from(p.children).some((c) => c.localName === 'Point')) {
      p.parentNode?.removeChild(p)
      continue
    }
    const pm = doc.createElementNS(p.namespaceURI, 'Placemark')
    for (const a of Array.from(p.attributes)) pm.setAttribute(a.name, a.value)
    for (const c of Array.from(p.children)) if (keep.has(c.localName)) pm.appendChild(c)
    p.parentNode?.replaceChild(pm, p)
  }
  return new XMLSerializer().serializeToString(doc)
}

/**
 * Icon の href（GroundOverlay・ScreenOverlay・PhotoOverlay・IconStyle）の相対パスを、その KML の URL を基準に絶対 URL へ直した KML 文字列。
 * URL から取得した文書（NetworkLink の先）を Cesium へ File として渡すと、相対パスの基準が失われ、ページ基準に解決されて
 * 画像を取得できないため。相対パスが無ければ null
 */
export function absolutizeIconHrefs(kml: string, baseUrl: string): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  let changed = false
  for (const icon of Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'Icon')) {
    const href = Array.from(icon.children).find((c) => c.localName === 'href')
    const h = href?.textContent?.trim() ?? ''
    if (!href || h === '' || /^[a-z][a-z0-9+.-]*:/i.test(h)) continue
    try {
      href.textContent = new URL(h, baseUrl).href
      changed = true
    } catch {
      /* 解決できないものはそのまま */
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null
}

/** 画像を CORS 付きで取得できるか（取得は HTTP キャッシュに載るので、Cesium の取得は通常キャッシュを使う） */
export type ImageProbe = (url: string) => Promise<boolean>

const defaultProbe: ImageProbe = async (url) => {
  try {
    const res = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(15_000) })
    void res.body?.cancel()
    return res.ok
  } catch {
    return false
  }
}

/**
 * 外部（http(s)）の画像を指す GroundOverlay のうち、取得できないものを取り除いた KML 文字列。変更が無ければ null。
 * 画像を取得できない（CORS を許可していない・404 など）と、KmlDataSource は貼る範囲全体を白い面で塗ってしまい、
 * 地形を覆い隠すため（Mount Etna の公開サンプルで確認）、描かないほうがまし。http の画像は https のページでは混在コンテンツとして
 * 遮断されるので、MapLibre と同じく https へ直す。KMZ 同梱・data URI の画像は対象外
 */
export async function dropUnloadableOverlays(kml: string, probe: ImageProbe = defaultProbe, pageProtocol = globalThis.location?.protocol): Promise<string | null> {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const targets = Array.from(doc.getElementsByTagName('*'))
    .filter((e) => e.localName === 'GroundOverlay')
    .map((overlay) => {
      const icon = Array.from(overlay.children).find((c) => c.localName === 'Icon')
      const href = icon && Array.from(icon.children).find((c) => c.localName === 'href')
      return { overlay, href, url: href?.textContent?.trim() ?? '' }
    })
    .filter((t) => /^https?:/i.test(t.url))
  if (targets.length === 0) return null
  let changed = false
  const ok = new Map<string, boolean>()
  await Promise.all(
    [...new Set(targets.map((t) => upgradeInsecureUrl(t.url, pageProtocol)))].map(async (u) => ok.set(u, await probe(u))),
  )
  for (const t of targets) {
    const url = upgradeInsecureUrl(t.url, pageProtocol)
    if (ok.get(url)) {
      if (url !== t.url) {
        t.href!.textContent = url
        changed = true
      }
    } else {
      console.warn(`[Cesium] GroundOverlay の画像を取得できない（CORS・404 など）ため描きません: ${t.url}`)
      t.overlay.parentNode?.removeChild(t.overlay)
      changed = true
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null
}

/**
 * TimeStamp・TimeSpan を取り除いた KML 文字列（無ければ null）。残すと、Cesium だけが現在時刻で地物を隠し、
 * MapLibre・Navara と表示が食い違う（時刻での絞り込みは、アプリ側で 3 エンジン共通に行う）
 */
export function stripTimePrimitives(kml: string): string | null {
  if (!/<(?:[\w.-]+:)?Time(?:Stamp|Span)\b/.test(kml)) return null
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const times = Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'TimeStamp' || e.localName === 'TimeSpan')
  for (const t of times) t.parentNode?.removeChild(t)
  return times.length ? new XMLSerializer().serializeToString(doc) : null
}

/**
 * KmlDataSource が文書全体の読み込みに失敗する内容を直した KML 文字列（直すものが無ければ null）。File として渡すと相対参照の基準が無いため。
 * - 別のファイルのスタイルを相対パスで指す <styleUrl>（`root.kmz#pin` など。同梱していないもの）: 同じ文書に id があれば `#id` にし、
 *   無ければ外す（中身の無くなる StyleMap の対も外す）。外部のスタイルは、ほかのエンジンも使わない
 * - 不正な % を含む <description> と BalloonStyle の <text>（テンプレートの書き残しなど。中のリンクの解決で例外になる）: 外す。
 *   説明は、アプリの吹き出しが文書から出す
 */
export function sanitizeForCesium(kml: string, files: Record<string, unknown> = {}): string | null {
  const badPercent = /%(?![0-9a-fA-F]{2})/
  if (!/<styleUrl>\s*(?:<!\[CDATA\[)?[^#<\s]/.test(kml) && !(/<(description|text)[\s>]/.test(kml) && badPercent.test(kml))) return null
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const all = Array.from(doc.getElementsByTagName('*'))
  const styleIds = new Set(all.filter((e) => e.localName === 'Style' || e.localName === 'StyleMap').map((e) => e.getAttribute('id')))
  let changed = false
  for (const e of all) {
    const balloonText = e.localName === 'description' || (e.localName === 'text' && e.parentElement?.localName === 'BalloonStyle')
    if (balloonText && badPercent.test(e.textContent ?? '')) {
      e.parentNode?.removeChild(e)
      changed = true
    }
    if (e.localName !== 'styleUrl') continue
    const ref = e.textContent?.trim() ?? ''
    const [path, id] = ref.split('#')
    if (ref === '' || ref.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(ref) || resourceKey(path, files) !== undefined) continue
    changed = true
    if (id && styleIds.has(id)) e.textContent = `#${id}`
    else {
      const parent = e.parentElement
      parent?.removeChild(e)
      if (parent?.localName === 'Pair' && !Array.from(parent.children).some((c) => c.localName === 'Style')) parent.parentNode?.removeChild(parent)
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null
}

/** 地物の位置を持たせた id の接頭辞 */
export const PATH_ID = 'kmlpath:'
const FEATURES = ['Document', 'Folder', 'Placemark', 'NetworkLink', 'GroundOverlay', 'ScreenOverlay', 'PhotoOverlay', 'Tour']

/**
 * Placemark などの id を、文書内の位置（parseKml の FeaturePath）にした KML 文字列。Cesium のエンティティを
 * 文書の地物に対応づけるため（名前と座標では、同じ場所の時系列を区別できない）。他の書き換えの前に呼ぶ
 */
export function indexFeatureIds(kml: string): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  const features = (el: Element) => Array.from(el.children).filter((c) => FEATURES.includes(c.localName))
  const walk = (el: Element, path: number[]) => {
    if (el.localName !== 'Document' && el.localName !== 'Folder') el.setAttribute('id', `${PATH_ID}${path.join('/')}`)
    else features(el).forEach((c, i) => walk(c, [...path, i]))
  }
  const top = features(doc.documentElement)
  // parseKml と同じく、<kml> 直下が Document 1 つなら、それが根
  if (top.length === 1 && top[0].localName === 'Document') walk(top[0], [])
  else top.forEach((c, i) => walk(c, [i]))
  return new XMLSerializer().serializeToString(doc)
}

/**
 * Cesium に渡すファイル。取り除く NetworkLink も、直す高度も無ければ元のファイルのまま。KMZ は同梱ファイルを保って組み直す。
 * heights を渡すと、absolute / relativeToGround のジオメトリの高度を楕円体高へ直す
 * （KmlDataSource はそれらをそのまま楕円体高として描くため。resolveKmlAltitudes 参照）
 */
export async function prepareForCesium(file: File, heights?: HeightSources, probe?: ImageProbe, baseUrl?: string, resources?: Record<string, string>, index = false): Promise<File> {
  const { kml, files } = await readKmlFile(file)
  let out = index ? indexFeatureIds(kml) : null
  out = stripNetworkLinks(out ?? kml) ?? out
  out = photoOverlaysToPlacemarks(out ?? kml) ?? out
  out = stripTimePrimitives(out ?? kml) ?? out
  out = sanitizeForCesium(out ?? kml, files) ?? out
  if (baseUrl) out = absolutizeIconHrefs(out ?? kml, baseUrl) ?? out
  // KMZ・フォルダから取り出した入れ子の KML（単体の KML。画像を同梱していない）は、同梱画像の Blob URL に置き換える。
  // KMZ そのもの（画像を同梱している）は、Cesium が中から引くので、置き換えない
  const isArchive = /\.kmz$/i.test(file.name) || Object.keys(files).length > 0
  if (resources && !isArchive) out = inlineResourceHrefs(out ?? kml, resources) ?? out
  out = (await dropUnloadableOverlays(out ?? kml, probe)) ?? out
  if (heights && hasElevatedGeometry(out ?? kml)) out = (await resolveKmlAltitudes(out ?? kml, heights)) ?? out
  if (out === null) return file
  const isKmz = Object.keys(files).length > 0 || /\.kmz$/i.test(file.name)
  return isKmz
    ? new File([writeKmz(out, files) as BlobPart], file.name.replace(/\.[^.]*$/, '') + '.kmz')
    : new File([out], file.name)
}
