// Ctrl / Shift を押しながらの地図のドラッグを、エンジンより先に受けて、設定の操作体系どおりにカメラを動かす。
// 修飾キーの無いドラッグ・ホイール・右ドラッグは、各エンジンのまま

import { pivotFromPose, type GeoPoint } from '../kml/camera-reset'
import type { CameraPose } from '../kml/camera'
import { boxZoom, dragPose, SCHEME_ACTIONS, type DragAction } from '../kml/nav-scheme'
import { useCameraStore, type CameraAccess } from './cameraStore'
import { animateCamera, cancelCameraAnimation, withTimeout } from './cameraShortcuts'
import { useEngineStore } from './engineStore'
import { useSettings } from './settingsStore'

const PIVOT_TIMEOUT_MS = 600

const onMap = (t: EventTarget | null): t is HTMLCanvasElement => t instanceof HTMLCanvasElement && !!t.closest('.map-area')

/** 画面の点が指す地表の点。求まらなければ null */
async function groundAt(access: CameraAccess, x: number, y: number): Promise<GeoPoint | null> {
  const hit = access.unproject ? await withTimeout(access.unproject(x, y).catch(() => null), PIVOT_TIMEOUT_MS) : null
  if (!hit) return null
  // MapLibre の unproject は高さを返さないので、地表の高さを別に引く
  const height = access.surfaceHeight ? await withTimeout(access.surfaceHeight(hit.lng, hit.lat), PIVOT_TIMEOUT_MS) : null
  return { lng: hit.lng, lat: hit.lat, height: height ?? hit.height }
}

function drag(e: MouseEvent, action: DragAction, access: CameraAccess, finished: () => void): void {
  const pointerId = 'pointerId' in e ? (e as PointerEvent).pointerId : null
  // pointerdown が出ずに mousedown だけで始まったドラッグは、マウスのイベントで追う
  const moveType = pointerId === null ? 'mousemove' : 'pointermove'
  const upTypes = pointerId === null ? ['mouseup', 'pointerup'] : ['pointerup', 'pointercancel']
  const other = (ev: MouseEvent) => pointerId !== null && (ev as PointerEvent).pointerId !== pointerId
  const canvas = e.target as HTMLCanvasElement
  const area = canvas.closest<HTMLElement>('.map-area')!
  const rect = area.getBoundingClientRect()
  const start = access.get()
  if (!start) return finished()
  const engine = useEngineStore.getState().engine
  // 見上げる操作は、MapLibre では水平の手前まで
  const maxLook = engine === '2d-maplibre' ? -5 : 60
  const x0 = e.clientX
  const y0 = e.clientY
  let dx = 0
  let dy = 0
  let frame = 0
  let pivot: GeoPoint | null = null
  let ended = false

  const box = action.kind === 'box' ? document.createElement('div') : null
  if (box) {
    box.className = 'nav-zoom-box'
    area.appendChild(box)
  }
  const orbit = action.kind === 'zoom' || action.kind === 'orbit'
  const poseNow = (): CameraPose => dragPose(action, start, pivot!, dx, dy, maxLook)
  const render = () => {
    frame = 0
    if (ended || !pivot || (!dx && !dy)) return
    const pose = poseNow()
    const target = orbit ? pivot.height : undefined
    if (access.step) access.step(pose, target)
    else void access.set(pose, target)
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(render)
  }
  const ready = groundAt(access, rect.width / 2, rect.height / 2).then((hit) => {
    pivot = hit ?? pivotFromPose(start, 0)
    schedule()
  })

  const move = (ev: MouseEvent) => {
    if (other(ev)) return
    ev.stopPropagation()
    dx = ev.clientX - x0
    dy = ev.clientY - y0
    if (box) {
      box.style.left = `${Math.min(x0, ev.clientX) - rect.left}px`
      box.style.top = `${Math.min(y0, ev.clientY) - rect.top}px`
      box.style.width = `${Math.abs(dx)}px`
      box.style.height = `${Math.abs(dy)}px`
    } else schedule()
  }
  const up = (ev: Event) => {
    if (other(ev as MouseEvent)) return
    ev.stopPropagation()
    window.removeEventListener(moveType, move as EventListener, true)
    for (const type of upTypes) window.removeEventListener(type, up, true)
    finished()
    box?.remove()
    // ドラッグのあとのクリックで、地物を選んだり点を足したりしないように
    const swallow = (c: Event) => c.stopPropagation()
    window.addEventListener('click', swallow, true)
    setTimeout(() => window.removeEventListener('click', swallow, true))
    void ready.then(async () => {
      ended = true
      cancelAnimationFrame(frame)
      if (ev.type === 'pointercancel' || (!dx && !dy)) return
      if (box) {
        if (Math.abs(dx) < 6 || Math.abs(dy) < 6) return
        const center = await groundAt(access, x0 - rect.left + dx / 2, y0 - rect.top + dy / 2)
        const zoom = center && boxZoom(start, pivot!, center, Math.max(Math.abs(dx) / rect.width, Math.abs(dy) / rect.height))
        if (zoom) await animateCamera(access, zoom.duration, zoom.at)
      } else if (action.kind !== 'none') await access.set(poseNow(), orbit ? pivot!.height : undefined)
    })
  }
  window.addEventListener(moveType, move as EventListener, true)
  for (const type of upTypes) window.addEventListener(type, up, true)
}

/** App が 1 回登録する。戻り値は解除 */
export function installNavigation(): () => void {
  let dragging = false
  const down = (e: MouseEvent) => {
    // macOS の Firefox は、Ctrl＋左ドラッグを右ボタン（button 2）として渡し、pointerdown が出ないことがある。
    // 本当の右ボタンは、buttons の右ボタンのビット（2）が立つので区別できる
    const ctrlAsSecondary = e.button === 2 && e.ctrlKey && !(e.buttons & 2)
    if (e.type === 'mousedown' && !ctrlAsSecondary) return
    if (dragging || (e.button !== 0 && !ctrlAsSecondary) || !(e.ctrlKey || e.shiftKey) || e.metaKey || !onMap(e.target)) return
    const engine = useEngineStore.getState().engine
    const access = useCameraStore.getState().access[engine]
    if (!access) return
    const scheme = SCHEME_ACTIONS[useSettings.getState().navScheme]
    // 両方押しているときは Ctrl
    const action = e.ctrlKey ? scheme.ctrl : scheme.shift
    e.preventDefault()
    e.stopPropagation()
    cancelCameraAnimation()
    dragging = true
    drag(e, action, access, () => (dragging = false))
  }
  // macOS の Ctrl＋クリックで、右クリックのメニューや操作が始まらないように
  const menu = (e: MouseEvent) => {
    if (!e.ctrlKey || !onMap(e.target)) return
    e.preventDefault()
    e.stopPropagation()
  }
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('mousedown', down, true)
  window.addEventListener('contextmenu', menu, true)
  return () => {
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('mousedown', down, true)
    window.removeEventListener('contextmenu', menu, true)
  }
}
