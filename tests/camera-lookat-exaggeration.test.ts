// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

// 地表の楕円体高 140 m、ジオイド高 40 m（標高 100 m）の地点
vi.mock('../src/adapters/geoid', () => ({ geoidHeight: async () => 40, terrainHeight: async () => 140, geoidHeightCached: () => 40 }))

import { currentLookAtValues } from '../src/store/cameraLookAt'
import { useCameraStore } from '../src/store/cameraStore'
import { drawnGround } from '../src/store/drawnGround'
import { useEngineStore } from '../src/store/engineStore'
import { DEFAULT_SETTINGS, useSettings } from '../src/store/settingsStore'

afterEach(() => useSettings.getState().apply(DEFAULT_SETTINGS))

describe('地形を強調しているときの高さ', () => {
  it('LookAt の高度は、実際の標高（ジオイド高を二重に足さない）', async () => {
    useSettings.getState().apply({ ...DEFAULT_SETTINGS, exaggeration: 3 })
    document.body.innerHTML = '<div class="map-area"></div>'
    useEngineStore.setState({ engine: '3d-cesium' })
    useCameraStore.setState((s) => ({
      access: {
        ...s.access,
        '3d-cesium': {
          get: () => ({ lng: 139, lat: 35, height: 5000, heading: 0, pitch: -90, roll: 0 }),
          set: async () => {},
          handover: async () => null,
          unproject: async () => ({ lng: 139, lat: 35, height: 420 }),
        } as never,
      },
    }))
    expect((await currentLookAtValues())!.altitude).toBe(100)
  })
  it('描いている地面: MapLibre は海面基準、ほかは楕円体高を拡大する', async () => {
    useSettings.getState().apply({ ...DEFAULT_SETTINGS, exaggeration: 3 })
    useEngineStore.setState({ engine: '2d-maplibre' })
    expect(await drawnGround(139, 35, 140)).toBe(340)
    useEngineStore.setState({ engine: '3d-navara' })
    expect(await drawnGround(139, 35, 140)).toBe(420)
  })
})
