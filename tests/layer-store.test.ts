import { describe, expect, it } from 'vitest'
import { EOX_ATTRIBUTION_HTML, EOX_MAX_ZOOM, EOX_TILE_SIZE, EOX_TILES } from '../src/adapters/eox-cloudless'
import { DEFAULT_LAYERS, initialLayers } from '../src/store/layerStore'

describe('レイヤの既定', () => {
  it('EOxCloudless 2025 と地形だけオン。OpenFreeMap・PLATEAU・建物はオフ', () => {
    expect(DEFAULT_LAYERS).toEqual({ eox: true, imagery: false, terrain: true, basemap: false, plateau: false, globalBuildings: false })
    expect(initialLayers()).toEqual(DEFAULT_LAYERS)
  })
  it('開発サーバー（E2E）の上書きは、指定した項目だけを替える', () => {
    expect(initialLayers({ eox: false, basemap: true })).toEqual({ ...DEFAULT_LAYERS, eox: false, basemap: true })
  })
})

describe('EOxCloudless 2025 のタイル定義（参照ページの記載どおり）', () => {
  it('WMTS の行列順 {z}/{y}/{x}・256 px・3857・jpg。z・y・x を 1 回ずつ含む', () => {
    expect(EOX_TILES).toBe('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg')
    expect(EOX_TILE_SIZE).toBe(256)
    expect(EOX_MAX_ZOOM).toBe(13)
    for (const k of ['{z}', '{y}', '{x}']) expect(EOX_TILES.split(k)).toHaveLength(2)
  })
  it('出典の表示に、EOxCloudless・EOX・Copernicus Sentinel data 2025 が入る', () => {
    expect(EOX_ATTRIBUTION_HTML).toContain('https://cloudless.eox.at')
    expect(EOX_ATTRIBUTION_HTML).toContain('EOX IT Services GmbH')
    expect(EOX_ATTRIBUTION_HTML).toContain('Contains modified Copernicus Sentinel data 2025')
  })
})
