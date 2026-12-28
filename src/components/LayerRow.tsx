import { useId, useState, type ReactNode } from 'react'
import { t } from '../i18n'

interface Props {
  name: string
  checked: boolean
  onChange: (checked: boolean) => void
  /** 補足情報（ⓘ を押したときだけ表示する） */
  children: ReactNode
}

/** パネル「レイヤ」の 1 行: チェックボックスと名前、その右の ⓘ ボタン */
export default function LayerRow({ name, checked, onChange, children }: Props) {
  const [open, setOpen] = useState(false)
  const noteId = useId()
  return (
    <li>
      <div className="layer-row">
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {name}
        </label>
        <button
          type="button"
          className="layer-info"
          aria-label={t('{0} の情報', name)}
          aria-expanded={open}
          aria-controls={noteId}
          onClick={() => setOpen((o) => !o)}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 7.2v4M8 4.6v.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <span className="layer-note" id={noteId} hidden={!open}>
        {children}
      </span>
    </li>
  )
}
