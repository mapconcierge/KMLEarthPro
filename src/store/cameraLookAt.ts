import { geoidHeight, terrainHeight } from '../adapters/geoid'
import { groundIntersection } from '../kml/camera'
import { formatLookAt, lookAtFrom, type LookAtValues } from '../kml/lookat'
import { useCameraStore } from './cameraStore'
import { withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { useLayerStore } from './layerStore'
import { useSettings } from './settingsStore'

const TARGET_TIMEOUT_MS = 1500
const GEOID_TIMEOUT_MS = 2500

/** 表示中の画面の中心の地表を注視点にした LookAt。空を向いているなど、求まらないときは null */
export async function currentLookAt(): Promise<string | null> {
  const values = await currentLookAtValues()
  return values && formatLookAt(values)
}

/** currentLookAt の数値 */
export async function currentLookAtValues(): Promise<LookAtValues | null> {
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const pose = access?.get()
  const area = document.querySelector('.map-area')?.getBoundingClientRect()
  if (!access || !pose || !area || pose.pitch >= 0) return null
  const hit = access.unproject ? await withTimeout(access.unproject(area.width / 2, area.height / 2), TARGET_TIMEOUT_MS) : null
  // 画面の点から引けないときは、視線と地表（カメラの真下の高さ）の交点
  let target = hit
  if (!target) {
    const below = access.groundHeight ? ((await withTimeout(access.groundHeight(pose.lng, pose.lat), TARGET_TIMEOUT_MS)) ?? 0) : 0
    const cross = groundIntersection(pose, () => below)
    target = cross && { lng: cross.lng, lat: cross.lat, height: below }
  }
  if (!target) return null
  if (access.surfaceHeight) target = { ...target, height: (await withTimeout(access.surfaceHeight(target.lng, target.lat), TARGET_TIMEOUT_MS)) ?? target.height }
  const n = await withTimeout(geoidHeight(target.lng, target.lat), GEOID_TIMEOUT_MS)
  // 地形を強調して描いているときは、画面の高さではなく実際の標高にする
  if (useLayerStore.getState().terrain && useSettings.getState().exaggeration !== 1 && typeof n === 'number') {
    const msl = await withTimeout(terrainHeight(target.lng, target.lat), TARGET_TIMEOUT_MS)
    if (typeof msl === 'number') target = { ...target, height: msl + n }
  }
  return {
    longitude: target.lng,
    latitude: target.lat,
    altitude: n === null || n === undefined ? null : target.height - n,
    ...lookAtFrom(pose, target),
  }
}
