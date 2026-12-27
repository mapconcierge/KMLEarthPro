import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import FloatingDialog from './FloatingDialog'

interface Props {
  name: string
  /** 「保留」は名前を変えられない */
  readOnly: boolean
  layers: number
  subfolders: number
  onApply: (name: string) => void
  onClose: () => void
}

/** パネルのフォルダのプロパティ。名前を変えられ（OK で反映）、中のレイヤー数・子フォルダ数を出す */
export default function FolderPropertiesDialog({ name: initial, readOnly, layers, subfolders, onApply, onClose }: Props) {
  const [name, setName] = useState(initial)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <FloatingDialog
      className="dialog"
      heading="プロパティ"
      storageKey="kmlearthpro.dialog.info"
      onSubmit={(e) => {
        e.preventDefault()
        if (!readOnly) onApply(name)
      }}
    >
      <label>
        名前
        <input value={name} onChange={(e) => setName(e.target.value)} readOnly={readOnly} autoFocus />
      </label>
      <dl className="dialog-info">
        <dt>種類</dt>
        <dd>フォルダ（整理用。KML の中身は変わりません）</dd>
        <dt>内容</dt>
        <dd>
          レイヤー {layers}（子フォルダの中を含む）・子フォルダ {subfolders}
        </dd>
      </dl>
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>{readOnly ? '閉じる' : 'キャンセル'}</button>
        {!readOnly && <button type="submit" className="primary">OK</button>}
      </div>
    </FloatingDialog>,
    document.body,
  )
}
