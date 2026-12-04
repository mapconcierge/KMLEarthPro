import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { featureInfo } from '../kml/properties'
import type { Feature } from '../kml/types'

interface Props {
  feature: Feature
  /** NetworkLink の先の項目は、取得し直すと元に戻るので編集できない */
  readOnly: boolean
  onApply: (props: { name: string; description: string }) => void
  onClose: () => void
}

/** ツリーの項目（フォルダ・Placemark など）のプロパティ。名前と説明を編集でき（OK で反映）、情報を読み取り専用で出す */
export default function FeaturePropertiesDialog({ feature, readOnly, onApply, onClose }: Props) {
  const [name, setName] = useState(feature.name ?? '')
  const [description, setDescription] = useState(feature.description ?? '')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="プロパティ"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!readOnly) onApply({ name, description })
        }}
      >
        <h3>プロパティ</h3>
        <label>
          名前
          <input value={name} onChange={(e) => setName(e.target.value)} readOnly={readOnly} autoFocus />
        </label>
        <label>
          説明
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} readOnly={readOnly} />
        </label>
        <dl className="dialog-info">
          {featureInfo(feature).map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          {readOnly && (
            <>
              <dt>編集</dt>
              <dd>ネットワークリンクの先の内容は、読み取り専用です</dd>
            </>
          )}
        </dl>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>{readOnly ? '閉じる' : 'キャンセル'}</button>
          {!readOnly && <button type="submit" className="primary">OK</button>}
        </div>
      </form>
    </div>,
    document.body,
  )
}
