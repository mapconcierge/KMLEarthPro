import { beforeEach, describe, expect, it } from 'vitest'
import { captureBaseLayers, setBasemapVisible } from '../src/adapters/maplibre-basemap'
import { useLayerStore } from '../src/store/layerStore'

/** 最小の MapLibre 風のスタブ（レイヤーとその layout.visibility だけ持つ） */
function fakeMap(layers: { id: string; 'source-layer'?: string; layout?: { visibility?: 'visible' | 'none' } }[]) {
  const state = new Map(layers.map((l) => [l.id, l.layout?.visibility ?? 'visible']))
  return {
    getStyle: () => ({ layers: layers.map((l) => ({ ...l })) }) as never,
    getLayer: (id: string) => (state.has(id) ? ({ id } as never) : undefined),
    setLayoutProperty: (id: string, _prop: string, v: unknown) => void state.set(id, v as 'visible' | 'none'),
    state,
  }
}

describe('MapLibre のベースマップの表示切替', () => {
  const base = [{ id: 'background' }, { id: 'water' }, { id: 'building-3d' }, { id: 'hidden-by-style', layout: { visibility: 'none' as const } }]

  it('控えたレイヤーをすべて隠し、戻すと元の visibility に戻す（最初から非表示のものは非表示のまま）', () => {
    const m = fakeMap(base)
    const layers = captureBaseLayers(m)
    expect([...layers.keys()]).toEqual(['background', 'water', 'building-3d', 'hidden-by-style'])
    setBasemapVisible(m, layers, false)
    expect([...m.state.values()]).toEqual(['none', 'none', 'none', 'none'])
    setBasemapVisible(m, layers, true)
    expect([...m.state.entries()]).toEqual([['background', 'visible'], ['water', 'visible'], ['building-3d', 'visible'], ['hidden-by-style', 'none']])
  })

  it('控えた後に足したレイヤー（地形の陰影・KML）は、隠さない', () => {
    const m = fakeMap(base)
    const layers = captureBaseLayers(m)
    m.state.set('mapterhorn-hillshade', 'visible')
    m.state.set('kml-abc-fill', 'visible')
    setBasemapVisible(m, layers, false)
    expect(m.state.get('mapterhorn-hillshade')).toBe('visible')
    expect(m.state.get('kml-abc-fill')).toBe('visible')
    expect(m.state.get('water')).toBe('none')
  })

  describe('建物（source-layer が building）は「建物」のチェックでも切り替える', () => {
    const style = [{ id: 'background' }, { id: 'water' }, { id: 'building', 'source-layer': 'building' }, { id: 'building-3d', 'source-layer': 'building' }]
    const vis = (m: ReturnType<typeof fakeMap>) => Object.fromEntries(m.state)

    it('建物だけがオフなら、建物のレイヤーだけ隠れ、他のベースマップは残る', () => {
      const m = fakeMap(style)
      const layers = captureBaseLayers(m)
      expect([...layers.entries()].filter(([, l]) => l.building).map(([id]) => id)).toEqual(['building', 'building-3d'])
      setBasemapVisible(m, layers, true, false)
      expect(vis(m)).toEqual({ background: 'visible', water: 'visible', building: 'none', 'building-3d': 'none' })
      setBasemapVisible(m, layers, true, true)
      expect(Object.values(vis(m)).every((v) => v === 'visible')).toBe(true)
    })
    it('ベースマップがオフでも、建物がオンなら建物だけが出る（建物はベースマップと独立）。建物もオフならすべて隠れる', () => {
      const m = fakeMap(style)
      const layers = captureBaseLayers(m)
      setBasemapVisible(m, layers, false, true)
      expect(vis(m)).toEqual({ background: 'none', water: 'none', building: 'visible', 'building-3d': 'visible' })
      setBasemapVisible(m, layers, false, false)
      expect(Object.values(vis(m)).every((v) => v === 'none')).toBe(true)
      // ベースマップを戻すとき、建物がオフなら建物は隠れたまま
      setBasemapVisible(m, layers, true, false)
      expect(vis(m)).toEqual({ background: 'visible', water: 'visible', building: 'none', 'building-3d': 'none' })
    })
    it('建物のレイヤーが最初から非表示なら、オンに戻しても非表示のまま', () => {
      const m = fakeMap([{ id: 'building', 'source-layer': 'building', layout: { visibility: 'none' } }])
      setBasemapVisible(m, captureBaseLayers(m), true, true)
      expect(m.state.get('building')).toBe('none')
    })
  })

  it('無くなったレイヤーは飛ばす（例外にしない）', () => {
    const m = fakeMap(base)
    const layers = captureBaseLayers(m)
    m.state.delete('water')
    expect(() => setBasemapVisible(m, layers, false)).not.toThrow()
    expect(m.state.has('water')).toBe(false)
  })
})

describe('layerStore', () => {
  beforeEach(() => useLayerStore.setState({ basemap: true, plateau: true, globalBuildings: true }))
  it('既定ではすべてオン。ベースマップは他のチェックと独立に切り替わる', () => {
    expect(useLayerStore.getState()).toMatchObject({ basemap: true, plateau: true, globalBuildings: true })
    useLayerStore.getState().setBasemap(false)
    expect(useLayerStore.getState()).toMatchObject({ basemap: false, plateau: true, globalBuildings: true })
    useLayerStore.getState().setPlateau(false)
    expect(useLayerStore.getState()).toMatchObject({ basemap: false, plateau: false, globalBuildings: true })
  })
})
