import { describe, expect, it } from 'vitest'
import type { FeatureCollection } from 'geojson'
import { prepareIcons } from '../src/adapters/kml-icons'

// Issue #14: 線・面の Placemark も Style に IconStyle（押しピン）を持つ。それで iconGroup を付けると、
// Navara で面が「アイコン付きの点」のレイヤへ振り分けられ、描かれなくなる
describe('prepareIcons: 点以外にはアイコンを付けない', () => {
  it('Polygon / LineString の iconHref は空になり、iconGroup が付かない', async () => {
    const props = () => ({ iconHref: 'http://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png', iconScale: 1.1 })
    const fc: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: props(), geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
        { type: 'Feature', properties: props(), geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } },
      ],
    }
    const groups = await prepareIcons(fc)
    expect(groups.size).toBe(0)
    for (const f of fc.features) {
      expect((f.properties as { iconHref: string }).iconHref).toBe('')
      expect((f.properties as { iconGroup?: string }).iconGroup).toBeUndefined()
    }
  })
})
