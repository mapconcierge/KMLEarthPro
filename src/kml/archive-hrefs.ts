import { normalizeArchivePath } from './networkLink'

/**
 * KMZ・フォルダ内の入れ子の KML（NetworkLink の先）の Icon の相対 href を、アーカイブのルートからの正規化パスへ書き直した KML 文字列。
 * 画像の Blob URL（resources）は、アーカイブのルートからのパスで引くため、入れ子の KML のある dir を基準に解決しておく
 * （MapTiler の `0/0/0.kml` の `../../0/0/0` など）。変更が無ければ null。
 * 書き戻すパスは、セグメントごとに % エンコードする（resolveIconHref が decodeURIComponent してから引くので、往復で元の名前になる）
 */
export function rebaseArchiveHrefs(kml: string, dir: string): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  let changed = false
  for (const icon of Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'Icon')) {
    const href = Array.from(icon.children).find((c) => c.localName === 'href')
    const h = href?.textContent?.trim() ?? ''
    if (!href || h === '' || /^[a-z][a-z0-9+.-]*:/i.test(h)) continue
    let path = h.replace(/[?#].*$/, '')
    try {
      path = decodeURIComponent(path)
    } catch {
      /* そのまま */
    }
    const normalized = normalizeArchivePath(`${dir}${dir ? '/' : ''}${path}`)
    if (normalized === undefined || normalized === '') continue
    const next = normalized.split('/').map(encodeURIComponent).join('/')
    if (next !== h) {
      href.textContent = next
      changed = true
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null
}

/**
 * 同梱リソース（resources: アーカイブ内のパス → Blob URL）にある画像を指す Icon の相対 href を、Blob URL へ置き換えた KML 文字列。
 * Cesium の KmlDataSource に、KMZ の外へ取り出した入れ子の KML を渡すとき、画像を引けるようにするため。変更が無ければ null
 */
export function inlineResourceHrefs(kml: string, resources: Record<string, string>): string | null {
  const doc = new DOMParser().parseFromString(kml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) return null
  let changed = false
  for (const icon of Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'Icon')) {
    const href = Array.from(icon.children).find((c) => c.localName === 'href')
    const h = href?.textContent?.trim() ?? ''
    if (!href || h === '' || /^[a-z][a-z0-9+.-]*:/i.test(h)) continue
    let path = h
    try {
      path = decodeURIComponent(h)
    } catch {
      /* そのまま */
    }
    const url = resources[path.replace(/^\.\//, '').replace(/^\/+/, '')]
    if (url) {
      href.textContent = url
      changed = true
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null
}
