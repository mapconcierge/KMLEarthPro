// DEM から読んだ地表の楕円体高を、いまのエンジンが画面に描いている地面（起伏を強調した高さ）にする

import { geoidHeight } from '../adapters/geoid'
import { withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { exaggerate, useSettings } from './settingsStore'

const GEOID_TIMEOUT_MS = 2500

export async function drawnGround(lng: number, lat: number, height: number): Promise<number> {
  if (useSettings.getState().exaggeration === 1) return height
  // MapLibre は海面基準で拡大し、CesiumJS と Navara は楕円体高を拡大する
  const base = useEngineStore.getState().engine === '2d-maplibre' ? ((await withTimeout(geoidHeight(lng, lat), GEOID_TIMEOUT_MS)) ?? 0) : 0
  return exaggerate(height, base)
}
