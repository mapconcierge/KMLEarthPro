import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
  label: string
  onSelect?: () => void
  danger?: boolean
  disabled?: boolean
  /** あれば、この項目は階層メニュー（ホバー・クリックで横に開く）。onSelect は使わない */
  submenu?: MenuItem[]
}

interface Props {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
}

/** 右クリックメニュー。画面の端に収め、Esc・外側のクリック・スクロール・リサイズで閉じる */
export default function KmlContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const [openSub, setOpenSub] = useState<string | null>(null)
  // 階層メニューを、右に開くと画面からはみ出すときは左に開く
  const [subLeft, setSubLeft] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4))
    setPos({ left, top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) })
    setSubLeft(left + r.width + 170 > window.innerWidth)
  }, [x, y])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    window.addEventListener('wheel', onClose, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('wheel', onClose, true)
    }
  }, [onClose])
  return createPortal(
    <ul className="context-menu" role="menu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it) => (
        <li key={it.label} role="none" className={it.submenu ? 'has-submenu' : undefined} onMouseEnter={() => setOpenSub(it.submenu && !it.disabled ? it.label : null)}>
          <button
            role="menuitem"
            aria-haspopup={it.submenu ? 'menu' : undefined}
            aria-expanded={it.submenu ? openSub === it.label : undefined}
            className={it.danger ? 'danger' : undefined}
            disabled={it.disabled}
            onClick={() => {
              if (it.submenu) {
                setOpenSub(openSub === it.label ? null : it.label)
                return
              }
              onClose()
              it.onSelect?.()
            }}
          >
            {it.label}
            {it.submenu && <span className="submenu-arrow">▸</span>}
          </button>
          {it.submenu && openSub === it.label && (
            <ul className={`context-menu context-submenu${subLeft ? ' left' : ''}`} role="menu">
              {it.submenu.map((sub) => (
                <li key={sub.label} role="none">
                  <button
                    role="menuitem"
                    className={sub.danger ? 'danger' : undefined}
                    disabled={sub.disabled}
                    onClick={() => {
                      onClose()
                      sub.onSelect?.()
                    }}
                  >
                    {sub.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>,
    document.body,
  )
}
