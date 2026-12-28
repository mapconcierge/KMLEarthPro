import type { FormHTMLAttributes } from 'react'
import './FloatingDialog.css'
import { useFloating } from './useFloating'
import { t } from '../i18n'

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
      aria-label={t('プロパティ')}
    >
      <div className="dialog-titlebar" onPointerDown={floating.onPointerDown}>
        <button type="button" className="dialog-grip" aria-label={t('ダイアログを移動')} title={t('ドラッグで移動（矢印キーでも）。ダブルクリックで元の位置へ')} {...floating.handleProps}>
          ⠿
        </button>
        <h3>{heading}</h3>
        {minimized ? (
          <button type="button" aria-label={t('ダイアログを開く')} title={t('開く')} onClick={() => floating.setMinimized(false)}>▢</button>
        ) : (
          <button type="button" aria-label={t('ダイアログを最小化')} title={t('最小化')} onClick={() => floating.setMinimized(true)}>—</button>
        )}
      </div>
      {children}
    </form>
  )
}
