import { useEffect, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'

export interface Position {
  x: number
  y: number
}

interface Saved {
  /** 親の左上からの位置。null は既定の位置（CSS が決める） */
  position: Position | null
  minimized: boolean
}

/** 矢印キーで動かす量（px） */
const STEP = 16
const DEFAULTS: Saved = { position: null, minimized: false }

function load(key: string): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Saved> | null
    const p = v?.position
    return { position: p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null, minimized: v?.minimized === true }
  } catch {
    return DEFAULTS
  }
}

/** 位置を測る基準。画面に固定した要素は offsetParent が無いので、画面 */
const parentOf = (el: HTMLElement) => (el.offsetParent as HTMLElement | null) ?? document.documentElement

/** 範囲の中に収める */
const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(max, 0))

/**
 * 地図の上の小さなパネルやダイアログを、ドラッグ（つまみか余白）と矢印キーで動かし、最小化できるようにする。
 * 位置と最小化は localStorage に残す。表示はいつも親（画面に固定した要素は、画面）の中に収める（残した位置は変えない）。
 * keepMinimized が false なら、開くときは最小化しない
 */
export function useFloating(key: string, { keepMinimized = true } = {}) {
  const [saved, setSaved] = useState(() => {
    const s = load(key)
    return keepMinimized ? s : { ...s, minimized: false }
  })
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0, parentW: 0, parentH: 0 })

  const update = (patch: Partial<Saved>) =>
    setSaved((s) => {
      const next = { ...s, ...patch }
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        /* 保存できなくても、この画面では動く */
      }
      return next
    })

  useEffect(() => {
    if (!el) return
    const parent = parentOf(el)
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight, parentW: parent.clientWidth, parentH: parent.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(parent)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [el])

  const p = saved.position
  const shown = p && size.parentW ? { x: clamp(p.x, size.parentW - size.w), y: clamp(p.y, size.parentH - size.h) } : p
  const style: CSSProperties | undefined = shown ? { left: shown.x, top: shown.y, right: 'auto', bottom: 'auto', transform: 'none' } : undefined

  /** いまの表示位置（既定の位置なら、要素の位置） */
  const current = (): Position => {
    if (shown) return shown
    const rect = el!.getBoundingClientRect()
    const origin = (el!.offsetParent as HTMLElement | null)?.getBoundingClientRect()
    return { x: rect.left - (origin?.left ?? 0), y: rect.top - (origin?.top ?? 0) }
  }
  const move = (to: Position) => {
    const parent = parentOf(el!)
    update({ position: { x: clamp(to.x, parent.clientWidth - el!.offsetWidth), y: clamp(to.y, parent.clientHeight - el!.offsetHeight) } })
  }

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement
    // 操作する部品の上では、動かさない
    const control = target.closest('input, button, select, label, output, [role="dialog"]')
    if (e.button !== 0 || (!target.closest('[data-drag-handle]') && control && e.currentTarget.contains(control))) return
    e.preventDefault()
    // preventDefault でクリックのフォーカス移動も止まるので、つまみには自分で移す（続けて矢印キーで動かせるように）
    target.closest<HTMLElement>('[data-drag-handle]')?.focus()
    const from = current()
    const start = { x: e.clientX, y: e.clientY }
    const onMove = (ev: globalThis.PointerEvent) => move({ x: from.x + ev.clientX - start.x, y: from.y + ev.clientY - start.y })
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    // ポインタは捕まえない（捕まえると、つまみのダブルクリックが届かない）
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  /** つまみの操作: 矢印キーで移動、ダブルクリックか Home で既定の位置へ */
  const handleProps = {
    'data-drag-handle': true,
    onDoubleClick: () => update({ position: null }),
    onKeyDown: (e: KeyboardEvent) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (e.key === 'Home') update({ position: null })
      else if (d) move({ x: current().x + d[0] * STEP, y: current().y + d[1] * STEP })
      else return
      e.preventDefault()
      e.stopPropagation()
    },
  }

  return {
    ref: setEl,
    style,
    onPointerDown,
    handleProps,
    minimized: saved.minimized,
    setMinimized: (minimized: boolean) => update({ minimized }),
    /** 上に出すと画面からはみ出すときは、下へ開く */
    openBelow: !!shown && shown.y < 280,
  }
}
