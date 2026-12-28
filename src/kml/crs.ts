import { t } from '../i18n'

/**
 * ワールドファイル・GeoTIFF の座標を、経緯度（WGS 84 / JGD2011。差は 1 m 程度なので同一視）にするための、内蔵の座標系（CRS）。
 * 内蔵は、経緯度（4326・6668・4612）・Web メルカトル（3857）・日本の平面直角座標系 I〜XIX（JGD2011: 6669〜6687、JGD2000: 2443〜2461）・
 * UTM（WGS 84: 32651〜32654、JGD2011: 6688〜6692）。それ以外（旧日本測地系など）は、利用者が、近い座標系を選ぶ。
 * proj4 は、投影座標のときだけ、動的に読み込む（初期のバンドルに入れない）。
 */
export interface CrsInfo {
  epsg: number
  name: string
  group: string
  /** 経緯度（度）の座標系。変換は要らない */
  geographic: boolean
  /** proj4 の定義（経緯度は無し） */
  def?: string
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX']

/** 平面直角座標系 I〜XIX の原点（緯度, 経度）。国土地理院「平面直角座標系（平成十四年国土交通省告示第九号）」 */
const ZONE_ORIGIN: [number, number][] = [
  [33, 129.5], [33, 131], [36, 132 + 10 / 60], [33, 133.5], [36, 134 + 20 / 60], [36, 136], [36, 137 + 10 / 60], [36, 138.5], [36, 139 + 50 / 60],
  [40, 140 + 50 / 60], [44, 140 + 15 / 60], [44, 142 + 15 / 60], [44, 144 + 15 / 60], [26, 142], [26, 127.5], [26, 124], [26, 131], [20, 136], [26, 154],
]

const zoneDef = (zone: number): string => {
  const [lat, lon] = ZONE_ORIGIN[zone - 1]
  return `+proj=tmerc +lat_0=${lat} +lon_0=${lon} +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs`
}

const build = (): CrsInfo[] => {
  const list: CrsInfo[] = [
    { epsg: 4326, get name() { return t('WGS 84（経緯度）') }, get group() { return t('経緯度') }, geographic: true },
    { epsg: 6668, get name() { return t('JGD2011（経緯度）') }, get group() { return t('経緯度') }, geographic: true },
    { epsg: 4612, get name() { return t('JGD2000（経緯度）') }, get group() { return t('経緯度') }, geographic: true },
    {
      epsg: 3857,
      get name() { return t('Web メルカトル') },
      get group() { return t('投影（Web メルカトル・UTM）') },
      geographic: false,
      def: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs',
    },
  ]
  for (let z = 51; z <= 54; z++) list.push({ epsg: 32600 + z, get name() { return `WGS 84 / UTM ${z}N` }, get group() { return t('投影（Web メルカトル・UTM）') }, geographic: false, def: `+proj=utm +zone=${z} +ellps=WGS84 +units=m +no_defs` })
  for (let z = 51; z <= 55; z++) list.push({ epsg: 6688 + (z - 51), get name() { return `JGD2011 / UTM ${z}N` }, get group() { return t('投影（Web メルカトル・UTM）') }, geographic: false, def: `+proj=utm +zone=${z} +ellps=GRS80 +units=m +no_defs` })
  for (let z = 1; z <= 19; z++) list.push({ epsg: 6668 + z, get name() { return t('JGD2011 / 平面直角座標系 {0} 系', ROMAN[z - 1]) }, get group() { return t('平面直角座標系（JGD2011）') }, geographic: false, def: zoneDef(z) })
  for (let z = 1; z <= 19; z++) list.push({ epsg: 2442 + z, get name() { return t('JGD2000 / 平面直角座標系 {0} 系', ROMAN[z - 1]) }, get group() { return t('平面直角座標系（JGD2000）') }, geographic: false, def: zoneDef(z) })
  return list
}

/** 内蔵の座標系の一覧（選択肢の順） */
export const CRS_LIST: readonly CrsInfo[] = build()
const BY_EPSG = new Map(CRS_LIST.map((c) => [c.epsg, c]))

export const crsInfo = (epsg: number | null | undefined): CrsInfo | null => (epsg == null ? null : (BY_EPSG.get(epsg) ?? null))
export const crsName = (epsg: number | null | undefined): string => crsInfo(epsg)?.name ?? (epsg == null ? t('未指定') : t('EPSG:{0}（未対応）', epsg))

/** 平面直角座標系の系番号（1〜19）から JGD2011 の EPSG */
const zoneEpsg = (zone: number, jgd2000: boolean): number | null => (zone >= 1 && zone <= 19 ? (jgd2000 ? 2442 : 6668) + zone : null)

const romanToNumber = (s: string): number => ROMAN.indexOf(s.toUpperCase()) + 1

/**
 * `.prj`（WKT）から、内蔵の座標系の EPSG を取る。最も外側の AUTHORITY["EPSG","…"]（WKT1）・ID["EPSG",…]（WKT2）があればそれ、
 * 無ければ（ESRI 形式など）名前から引く。内蔵に無い・読めないときは null（利用者が選ぶ）
 */
export function epsgFromPrj(wkt: string): number | null {
  const text = wkt.trim()
  if (!text) return null
  // 最も外側の識別子は、文字列の末尾にある
  const tail = /(?:AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]|ID\s*\[\s*"EPSG"\s*,\s*(\d+)\s*\])\s*\]*\s*$/i.exec(text)
  const authority = tail ? Number(tail[1] ?? tail[2]) : null
  if (authority != null && BY_EPSG.has(authority)) return authority
  const name = /^\s*(?:PROJCS|PROJCRS|GEOGCS|GEOGCRS|BASEGEOGCRS)\s*\[\s*"([^"]*)"/i.exec(text)?.[1] ?? ''
  const n = name.replace(/[_\s]+/g, ' ')
  const jgd = /JGD\s*(2011|2000)/i.exec(n)
  if (jgd) {
    const old = jgd[1] === '2000'
    const arabic = /(?:Japan\s*Zone|Zone)\s*(\d{1,2})\b/i.exec(n)
    const roman = /Japan\s*Plane\s*Rectangular\s*CS\s*([IVX]+)\b/i.exec(n)
    if (/UTM/i.test(n)) {
      const z = /UTM\s*(?:zone\s*)?(\d{2})/i.exec(n)?.[1]
      const epsg = z && !old ? 6688 + (Number(z) - 51) : null
      return epsg != null && BY_EPSG.has(epsg) ? epsg : null
    }
    const zone = arabic ? Number(arabic[1]) : roman ? romanToNumber(roman[1]) : 0
    if (zone) return zoneEpsg(zone, old)
    if (/^(?:GCS )?JGD ?(?:2011|2000)$/i.test(n.trim())) return old ? 4612 : 6668
    return null
  }
  if (/Mercator Auxiliary Sphere|Pseudo.?Mercator|Popular Visuali[sz]ation/i.test(n)) return 3857
  const utm = /WGS(?: ?1984| ?84)?\s*(?:\/\s*)?UTM\s*(?:zone\s*)?(\d{1,2})\s*N/i.exec(n)
  if (utm) {
    const epsg = 32600 + Number(utm[1])
    return BY_EPSG.has(epsg) ? epsg : null
  }
  if (/^(?:GCS )?WGS ?(?:1984|84)$/i.test(n.trim())) return 4326
  return null
}

/** 座標（x, y）と画素の大きさが、度に見えるか（|x| ≤ 180・|y| ≤ 90・画素の大きさが 1 度未満）。投影座標なら false */
export function looksGeographic(points: [number, number][], pixelSizes: number[]): boolean {
  return points.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90) && pixelSizes.every((s) => Math.abs(s) < 1)
}

export type ToLngLat = (x: number, y: number) => [number, number]

/**
 * 座標系の (x, y)（x = 東向き・y = 北向き）を、経緯度（度）にする関数。経緯度の座標系は、そのまま。
 * 内蔵に無い EPSG は null。投影座標のときだけ、proj4 を読み込む
 */
export async function toLngLatFn(epsg: number | null): Promise<ToLngLat | null> {
  const info = crsInfo(epsg)
  if (!info) return null
  if (info.geographic) return (x, y) => [x, y]
  const proj4 = (await import('proj4')).default
  const conv = proj4(info.def!, '+proj=longlat +datum=WGS84 +no_defs')
  return (x, y) => {
    const [lng, lat] = conv.forward([x, y])
    return [lng, lat]
  }
}
