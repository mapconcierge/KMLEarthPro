// 画面に出す座標と長さの書式（設定の「緯度経度を表示」「測定単位」）。保存する KML の値には使わない

import proj4 from 'proj4'
import type { CoordFormat, UnitSystem } from '../store/settingsStore'
import { t } from '../i18n'

/** 度分秒（digits は秒の小数桁）・度分。丸めで 60 にならないよう、最小の単位で丸めてから分ける */
function sexagesimal(value: number, hemispheres: string, seconds: boolean): string {
  const unit = seconds ? 3600 * 100 : 60 * 10000
  const total = Math.round(Math.abs(value) * unit)
  const deg = Math.floor(total / unit)
  const rest = total - deg * unit
  const h = hemispheres[value < 0 ? 1 : 0]
  if (!seconds) return `${deg}°${(rest / 10000).toFixed(4).padStart(7, '0')}'${h}`
  const min = Math.floor(rest / 6000)
  return `${deg}°${String(min).padStart(2, '0')}'${((rest - min * 6000) / 100).toFixed(2).padStart(5, '0')}"${h}`
}

/** 緯度・経度（WGS84）の表示。UTM・MGRS が定義されない極域は、度で表示する */
export function formatLatLng(lat: number, lng: number, format: CoordFormat): string {
  const lon = ((((lng + 180) % 360) + 360) % 360) - 180
  if (format === 'dms' || format === 'dm') return `${sexagesimal(lat, 'NS', format === 'dms')} ${sexagesimal(lon, 'EW', format === 'dms')}`
  if ((format === 'utm' || format === 'mgrs') && lat <= 84 && lat >= -80) {
    // ゾーン（ノルウェー周辺の例外を含む）は MGRS の表記から取る
    const m = /^(\d+)([C-X])([A-Z]{2})(\d*)$/.exec(proj4.mgrs.forward([lon, lat]))
    if (m) {
      const [, zone, band, square, digits] = m
      if (format === 'mgrs') return `${zone}${band} ${square} ${digits.slice(0, digits.length / 2)} ${digits.slice(digits.length / 2)}`
      const [x, y] = proj4('WGS84', `+proj=utm +zone=${zone}${lat < 0 ? ' +south' : ''} +datum=WGS84 +units=m`, [lon, lat])
      return `${zone}${band} ${Math.round(x)}mE ${Math.round(y)}mN`
    }
  }
  return `${lat.toFixed(6)},${lng.toFixed(6)}`
}

export function isImperial(system: UnitSystem, language = typeof navigator === 'undefined' ? '' : navigator.language): boolean {
  return system === 'imperial' || (system === 'system' && /-(US|LR|MM)$/i.test(language))
}

const FEET_PER_METRE = 1 / 0.3048

/** 高さ・距離（m）の表示 */
export function formatLength(metres: number, system: UnitSystem, digits = 1, language?: string): string {
  const imperial = isImperial(system, language)
  const v = imperial ? metres * FEET_PER_METRE : metres
  return `${v.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${imperial ? 'ft' : 'm'}`
}

/** ダイアログの読み取り表示の経緯度。度のときは「経度 x・緯度 y」、ほかは設定の書式 */
export function positionText(lng: number, lat: number, format: CoordFormat, digits: number): string {
  return format === 'dd' ? t('経度 {0}・緯度 {1}', +lng.toFixed(digits), +lat.toFixed(digits)) : formatLatLng(lat, lng, format)
}
