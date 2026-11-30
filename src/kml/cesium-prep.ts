import { hasElevatedGeometry, resolveKmlAltitudes, type HeightSources } from './altitude'
import { readKmlFile, writeKmz } from './kmz'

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
 * Cesium に渡すファイル。取り除く NetworkLink も、直す高度も無ければ元のファイルのまま。KMZ は同梱ファイルを保って組み直す。
 * heights を渡すと、absolute / relativeToGround のジオメトリの高度を楕円体高へ直す
 * （KmlDataSource はそれらをそのまま楕円体高として描くため。resolveKmlAltitudes 参照）
 */
export async function prepareForCesium(file: File, heights?: HeightSources): Promise<File> {
  const { kml, files } = await readKmlFile(file)
  let out = stripNetworkLinks(kml)
  if (heights && hasElevatedGeometry(out ?? kml)) out = (await resolveKmlAltitudes(out ?? kml, heights)) ?? out
  if (out === null) return file
  const isKmz = Object.keys(files).length > 0 || /\.kmz$/i.test(file.name)
  return isKmz
    ? new File([writeKmz(out, files) as BlobPart], file.name.replace(/\.[^.]*$/, '') + '.kmz')
    : new File([out], file.name)
}
