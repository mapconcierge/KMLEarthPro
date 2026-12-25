// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { terrainHeight } from '../src/adapters/geoid'
import type { CameraPose } from '../src/kml/camera'
import { useCameraStore } from '../src/store/cameraStore'
import { useEngineStore } from '../src/store/engineStore'
import { FAVORITE_PLACES, usePlaceStore, type Place } from '../src/store/placeStore'
import { visitPlace } from '../src/store/tourVisit'

vi.mock('../src/adapters/geoid', () => ({ terrainHeight: vi.fn(), geoidHeight: vi.fn(), geoidHeightCached: vi.fn() }))

const place = FAVORITE_PLACES.find((p) => p.id === 'santiago')!

describe('visitPlace の注視点の高さ', () => {
  const flown: Place[] = []
  const placed: { pose: CameraPose; ground?: number }[] = []
  let engineGround = 0

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: true })) // 回り込みを省き、最後の視点へ直接置く
    flown.length = 0
    placed.length = 0
    engineGround = 0
    const engine = useEngineStore.getState().engine
    usePlaceStore.getState().registerFlier(engine, (p) => {
      flown.push(p)
      engineGround = 560 // 飛んだあとで地形が読み込まれる
    })
    useCameraStore.getState().register(engine, {
      get: () => null,
      set: (pose, ground) => void placed.push({ pose, ground }),
      groundHeight: async () => engineGround,
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const run = async () => {
    const done = visitPlace(place)
    await vi.runAllTimersAsync()
    expect(await done).toBe(true)
  }

  it('DEM が取れないときは、到着後に引き直した高さを使う', async () => {
    vi.mocked(terrainHeight).mockResolvedValue(undefined)
    await run()
    expect(flown[0].ground).toBe(0)
    expect(placed.map((p) => p.ground)).toEqual([560, 560])
    expect(placed[1].pose.height).toBeCloseTo(560 + 750, 3)
  })

  it('DEM が取れたときは、その高さを使い続ける', async () => {
    vi.mocked(terrainHeight).mockResolvedValue(600)
    await run()
    expect(flown[0].ground).toBe(600)
    expect(placed.map((p) => p.ground)).toEqual([600, 600])
  })
})
