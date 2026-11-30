import { lookAtToPose } from '../kml/camera'
import { lookAtFromBounds, type Bounds } from '../kml/target'
import { PLACE_PITCH_DEG, type Place } from '../store/placeStore'

/**
 * 「場所」へ飛ぶカメラは、その経緯度の真上から PLACE_PITCH_DEG で北を見る（placeToPose）。
 * 広い範囲の検索結果をそのまま渡すと、対象が画面の外（手前側）に外れる（高さ 46 km の大阪が画面外になった）。
 * そこで、対象の範囲が画面中央に収まるカメラ位置（対象の手前＝南）を求めて Place にする。
 *
 * lookAtToPose は局所平面近似なので、広すぎる範囲（国・大陸）は MAX_RANGE_M に頭打ちにする。
 * 緯度は極で ±90° を超えないよう丸める
 */
export const MAX_RANGE_M = 500_000

export function placeFromBounds(name: string, bounds: Bounds): Place {
  const look = lookAtFromBounds(bounds)
  const pose = lookAtToPose({ ...look, range: Math.min(look.range, MAX_RANGE_M), tilt: PLACE_PITCH_DEG + 90 })
  return { id: 'search', name, lng: pose.lng, lat: Math.max(-89, Math.min(89, pose.lat)), height: pose.height }
}
