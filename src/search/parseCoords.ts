/**
 * 検索欄の入力を経緯度として解釈する（CRS は WGS84 / EPSG:4326 の度）。
 * 「35.68, 139.76」「35.68 139.76」「139.76,35.68」を受け付ける。区切りはカンマ・空白（全角含む）。
 * 順序は、緯度の範囲（±90）を超える値がある側を経度とみなして決め、どちらも ±90 以内なら「緯度, 経度」とする。
 * 経緯度のどちらかが範囲外、数値でない、3 つ以上の値のときは null。
 */
export function parseCoords(input: string): { lat: number; lng: number } | null {
  const parts = input
    .normalize('NFKC')
    .trim()
    .split(/[\s,，、]+/)
    .filter(Boolean)
  if (parts.length !== 2 || !parts.every((p) => /^[+-]?(\d+\.?\d*|\.\d+)$/.test(p))) return null
  const [a, b] = parts.map(Number)
  const [lat, lng] = Math.abs(a) > 90 ? [b, a] : [a, b]
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng }
}
