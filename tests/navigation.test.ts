// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CameraAccess } from '../src/store/cameraStore'
import { useCameraStore } from '../src/store/cameraStore'
import { useEngineStore } from '../src/store/engineStore'
import { installNavigation } from '../src/store/navigation'

const pose = { lng: 139, lat: 35, height: 10000, heading: 0, pitch: -90, roll: 0 }

/** 地図の上で、起きたイベントの並びを流し、カメラを動かした回数を数える */
async function drag(events: [type: string, button: number, buttons: number][]) {
  const set = vi.fn()
  useCameraStore.setState((s) => ({ access: { ...s.access, [useEngineStore.getState().engine]: { get: () => pose, set } as unknown as CameraAccess } }))
  const canvas = document.querySelector('canvas')!
  let y = 100
  for (const [type, button, buttons] of events) {
    if (type.endsWith('move')) y += 50
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button, buttons, ctrlKey: true, clientX: 100, clientY: y })
    // jsdom に PointerEvent は無いので、pointerId だけ足す
    if (type.startsWith('pointer')) Object.defineProperty(ev, 'pointerId', { value: 1 })
    canvas.dispatchEvent(ev)
    await new Promise((r) => setTimeout(r, 30))
  }
  await new Promise((r) => setTimeout(r, 30))
  return set.mock.calls.length
}

describe('Ctrl＋ドラッグ', () => {
  let uninstall: () => void
  beforeEach(() => {
    document.body.innerHTML = '<div class="map-area"><canvas></canvas></div>'
    uninstall = installNavigation()
  })
  afterEach(() => uninstall())

  it('macOS の Firefox の形（button 2 の mousedown だけで、pointerdown が無い）でも動く', async () => {
    expect(await drag([['mousedown', 2, 1], ['mousemove', 0, 1], ['pointerup', 0, 0]])).toBeGreaterThan(0)
  })
  it('button 2 の pointerdown で始まっても動く', async () => {
    expect(await drag([['pointerdown', 2, 1], ['pointermove', -1, 1], ['pointerup', 0, 0]])).toBeGreaterThan(0)
  })
  it('本当の右ボタン（buttons に右ボタンのビット）は、エンジンに任せる', async () => {
    expect(await drag([['pointerdown', 2, 2], ['pointermove', -1, 2], ['pointerup', 2, 0], ['mousedown', 2, 2], ['mousemove', 0, 2], ['mouseup', 2, 0]])).toBe(0)
  })
  it('カメラの状態が取れなかったドラッグのあとも、次のドラッグは動く', async () => {
    const engine = useEngineStore.getState().engine
    useCameraStore.setState((st) => ({ access: { ...st.access, [engine]: { get: () => null, set: vi.fn() } as unknown as CameraAccess } }))
    document.querySelector('canvas')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2, buttons: 1, ctrlKey: true }))
    expect(await drag([['mousedown', 2, 1], ['mousemove', 0, 1], ['pointerup', 0, 0]])).toBeGreaterThan(0)
  })
})
