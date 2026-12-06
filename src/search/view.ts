import { lookAtFromBounds, type Bounds } from '../kml/target'
import { PLACE_PITCH_DEG, type Place } from '../store/placeStore'

/**
 * 「場所」へ飛ぶカメラは、その経緯度を画面の中心（LookAt の注視点）に PLACE_PITCH_DEG で北を見る（placeToPose。
 * カメラは注視点の南に置かれる）。Place の経緯度は、検索結果の範囲の中心（注視点）、高さは、その範囲が画面に収まるカメラの高さ。
 * 広い範囲の検索結果でも対象が画面の外（手前側）に外れない（高さ 46 km の大阪が画面外になった）ように、範囲から必要な距離（range）を求める。
 *
 * placeToPose は局所平面近似なので、広すぎる範囲（国・大陸）は MAX_RANGE_M に頭打ちにする。
 * 緯度は極で ±90° を超えないよう丸める
 */
export const MAX_RANGE_M = 500_000

export function placeFromBounds(name: string, bounds: Bounds): Place {
  const look = lookAtFromBounds(bounds)
  const tilt = PLACE_PITCH_DEG + 90
  const range = Math.min(look.range, MAX_RANGE_M)
  return { id: 'search', name, lng: look.longitude, lat: Math.max(-89, Math.min(89, look.latitude)), height: range * Math.cos((tilt * Math.PI) / 180) }
}
