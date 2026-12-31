import type { Place } from './placeStore'
import { MAX_RANGE_M } from '../search/view'
import { t } from '../i18n'

/** 現在地へ飛ぶときのカメラの高さ（m）の下限。位置の精度が粗いときは、誤差の範囲が見える高さにする */
export const LOCATE_MIN_HEIGHT_M = 1000
export const GEOLOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }

export function placeFromPosition(c: Pick<GeolocationCoordinates, 'longitude' | 'latitude' | 'accuracy'>): Place {
  const height = Math.min(Math.max(c.accuracy * 3 || 0, LOCATE_MIN_HEIGHT_M), MAX_RANGE_M)
  return { id: 'current-location', name: t('現在地'), lng: c.longitude, lat: Math.max(-89, Math.min(89, c.latitude)), height }
}

/** GeolocationPositionError の code（1: 拒否、2: 取得できない、3: 時間切れ）を、利用者向けの文にする */
export const locateError = (code: number): string =>
  code === 1
    ? t('位置情報の利用が許可されていません。ブラウザーの設定を確認してください')
    : code === 3
      ? t('現在地の取得が時間切れになりました。もう一度お試しください')
      : t('現在地を取得できませんでした')
