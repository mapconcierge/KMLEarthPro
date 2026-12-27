import type { FormHTMLAttributes } from 'react'
import './FloatingDialog.css'
import { useFloating } from './useFloating'

interface Props extends FormHTMLAttributes<HTMLFormElement> {
  heading: string
  /** 位置を残す localStorage のキー */
  storageKey: string
}

/** プロパティのダイアログの枠。見出しの帯のドラッグで移動でき、最小化すると帯だけになる（中身は入力を保ったまま隠す） */
export default function FloatingDialog({ heading, storageKey, className, children, ...form }: Props) {
  const floating = useFloating(storageKey, { keepMinimized: false })
  const { minimized } = floating
  return (
    <form
      {...form}
      ref={floating.ref}
      style={floating.style}
      className={`${className} floating-dialog${minimized ? ' minimized' : ''}`}
      role="dialog"
      aria-label="プロパティ"
    >
      <div className="dialog-titlebar" onPointerDown={floating.onPointerDown}>
        <button type="button" className="dialog-grip" aria-label="ダイアログを移動" title="ドラッグで移動（矢印キーでも）。ダブルクリックで元の位置へ" {...floating.handleProps}>
          ⠿
        </button>
        <h3>{heading}</h3>
        {minimized ? (
          <button type="button" aria-label="ダイアログを開く" title="開く" onClick={() => floating.setMinimized(false)}>▢</button>
        ) : (
          <button type="button" aria-label="ダイアログを最小化" title="最小化" onClick={() => floating.setMinimized(true)}>—</button>
        )}
      </div>
      {children}
    </form>
  )
}
