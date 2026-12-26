// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CameraPose } from '../src/kml/camera'
import { startCameraSync, useCameraStore, type CameraAccess } from '../src/store/cameraStore'
import { useEngineStore } from '../src/store/engineStore'

const pose = (height: number): CameraPose => ({ lng: 139.7, lat: 35.7, height, heading: 0, pitch: -90, roll: 0 })
const access = (get: number, extra: Partial<CameraAccess> = {}): CameraAccess => ({ get: () => pose(get), set: vi.fn(), ...extra })

describe('エンジン切替のカメラの引き継ぎ', () => {
  let stop: () => void
  beforeEach(() => {
    useEngineStore.setState({ engine: '2d-maplibre' })
    useCameraStore.setState({ access: {}, pending: {} })
    stop = startCameraSync()
  })
  afterEach(() => stop())

  it('読み込み済みなら、すぐに渡す', () => {
    const cesium = access(1)
    useCameraStore.setState({ access: { '2d-maplibre': access(656, { handover: () => null }), '3d-cesium': cesium } })
    useEngineStore.getState().setEngine('3d-cesium')
    expect(cesium.set).toHaveBeenCalledWith(pose(656))
  })

  /** set した位置を get で返すエンジン */
  const live = (height: number, extra: Partial<CameraAccess> = {}) => {
    let now = pose(height)
    return {
      get: () => now,
      set: vi.fn((p: CameraPose) => void (now = p)),
      move: (p: CameraPose) => void (now = p),
      ...extra,
    }
  }
  const deferred = () => {
    let done!: (p: CameraPose) => void
    const later = new Promise<CameraPose>((r) => (done = r))
    return { later, done }
  }
  const go = (e: '2d-maplibre' | '3d-cesium' | '3d-navara') => useEngineStore.getState().setEngine(e)

  it('読み込み前は、今の値をすぐに置き、正確な位置が届いたら置き直す', async () => {
    const { later, done } = deferred()
    const cesium = live(1)
    useCameraStore.setState({ access: { '2d-maplibre': live(616, { handover: () => later }), '3d-cesium': cesium } })
    go('3d-cesium')
    expect(cesium.get()).toEqual(pose(616))
    done(pose(656))
    await later
    expect(cesium.get()).toEqual(pose(656))
  })

  it('待つ間にカメラを動かしたら、置き直さない', async () => {
    const { later, done } = deferred()
    const cesium = live(1)
    useCameraStore.setState({ access: { '2d-maplibre': live(616, { handover: () => later }), '3d-cesium': cesium } })
    go('3d-cesium')
    const moved = { ...pose(616), lng: 139.75 }
    cesium.move(moved)
    done(pose(656))
    await later
    expect(cesium.get()).toEqual(moved)
  })

  it('待つ間に地図を操作したら（真下向きのズーム）、高さだけの変化でも置き直さない', async () => {
    const area = document.body.appendChild(document.createElement('div'))
    area.className = 'map-area'
    const { later, done } = deferred()
    const cesium = live(1)
    useCameraStore.setState({ access: { '2d-maplibre': live(616, { handover: () => later }), '3d-cesium': cesium } })
    go('3d-cesium')
    area.dispatchEvent(new Event('wheel', { bubbles: true }))
    cesium.move(pose(640))
    done(pose(656))
    await later
    expect(cesium.get()).toEqual(pose(640))
    area.remove()
  })

  it('待つ間に次のエンジンへ切り替えても、正確な位置は最後のエンジンに届く', async () => {
    const { later, done } = deferred()
    const cesium = live(1)
    const navara = live(2)
    useCameraStore.setState({ access: { '2d-maplibre': live(616, { handover: () => later }), '3d-cesium': cesium, '3d-navara': navara } })
    go('3d-cesium')
    go('3d-navara')
    done(pose(656))
    await later
    expect(cesium.get()).toEqual(pose(616))
    expect(navara.get()).toEqual(pose(656))
  })

  it('待つ間に元のエンジンへ戻ったら、元のエンジンは動かさない', async () => {
    const { later, done } = deferred()
    const maplibre = live(616, { handover: () => later })
    useCameraStore.setState({ access: { '2d-maplibre': maplibre, '3d-cesium': live(1) } })
    go('3d-cesium')
    go('2d-maplibre')
    done(pose(656))
    await later
    expect(maplibre.set).not.toHaveBeenCalled()
  })

  it('待つ間に切替先が未登録なら、登録されたときに正確な位置を置く', async () => {
    const later = Promise.resolve(pose(656))
    useCameraStore.setState({ access: { '2d-maplibre': live(616, { handover: () => later }) } })
    go('3d-cesium')
    await later
    const cesium = live(1)
    useCameraStore.getState().register('3d-cesium', cesium)
    expect(cesium.get()).toEqual(pose(656))
  })
})
