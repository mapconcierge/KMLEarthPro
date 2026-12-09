import { resetPose, type ResetMode } from '../kml/camera-reset'
import { useCameraStore } from './cameraStore'
import { useEngineStore } from './engineStore'

/** ショートカットキー（3 エンジン共通）: N = 北を上に向ける、U = 直下視にする、R = 北を上＆直下視 */
export const CAMERA_SHORTCUTS: Record<string, ResetMode> = { KeyN: 'north', KeyU: 'down', KeyR: 'both' }

/** 文字を入力する場所（入力欄・テキスト領域・セレクト・編集可能な要素）か。ここでのキーは、入力に使う */
export function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  return t instanceof HTMLInputElement
    ? !['checkbox', 'radio', 'button', 'range', 'color'].includes(t.type)
    : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable
}

/**
 * いまのエンジンのカメラの向きをリセットする。見ている地点（画面の中心の地表）を軸に回す（kml/camera-reset.ts）。
 * 地点が求まらない（空を指すなど）ときは、カメラの真下の地表を軸にする
 */
export async function resetCamera(mode: ResetMode): Promise<boolean> {
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  if (!access || !access.get()) return false
  const area = document.querySelector('.map-area')?.getBoundingClientRect()
  const target = access.unproject && area ? await access.unproject(area.width / 2, area.height / 2).catch(() => null) : null
  const pose = access.get() // 地点を求めている間に動いていても、いまの位置から
  if (!pose) return false
  await access.set(resetPose(pose, target, mode))
  return true
}

/** キーボードのショートカットを登録する（App が 1 回）。戻り値は解除 */
export function installCameraShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const mode = CAMERA_SHORTCUTS[e.code]
    if (!mode || isEditableTarget(e.target)) return
    e.preventDefault()
    void resetCamera(mode)
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
