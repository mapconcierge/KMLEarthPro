import { describe, expect, it } from 'vitest'
import { LOCATE_MIN_HEIGHT_M, locateError, placeFromPosition } from '../src/store/locate'
import { MAX_RANGE_M } from '../src/search/view'

const at = (accuracy: number, latitude = 35.68) => placeFromPosition({ longitude: 139.76, latitude, accuracy })

describe('現在地', () => {
  it('精度がよければ下限の高さ、粗ければ誤差が見える高さ、上限あり', () => {
    expect(at(20)).toMatchObject({ lng: 139.76, lat: 35.68, height: LOCATE_MIN_HEIGHT_M })
    expect(at(5000).height).toBe(15_000)
    expect(at(1e7).height).toBe(MAX_RANGE_M)
    expect(at(NaN).height).toBe(LOCATE_MIN_HEIGHT_M)
  })
  it('極では緯度を丸める', () => expect(at(10, 90).lat).toBe(89))
  it('失敗の理由ごとに文を分ける', () => expect(new Set([1, 2, 3].map(locateError)).size).toBe(3))
})
