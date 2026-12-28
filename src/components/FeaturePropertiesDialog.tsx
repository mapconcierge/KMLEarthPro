import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { featureInfo } from '../kml/properties'
import type { Feature } from '../kml/types'
import FloatingDialog from './FloatingDialog'
import type { DataEdit } from '../kml/data-edit'
import type { FeaturePath } from '../kml/target'
import type { KmlDocument } from '../kml/types'
import DataTabs from './DataTabs'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

interface Props {
  feature: Feature
  doc: KmlDocument
  path: FeaturePath
  /** NetworkLink の先の項目は、取得し直すと元に戻るので編集できない */
  readOnly: boolean
  onApply: (props: { name: string; description: string }, data: DataEdit[]) => void
  onClose: () => void
}

/** ツリーの項目（フォルダ・Placemark など）のプロパティ。名前と説明を編集でき（OK で反映）、情報を読み取り専用で出す */
export default function FeaturePropertiesDialog({ feature, doc, path, readOnly, onApply, onClose }: Props) {
  const [name, setName] = useState(feature.name ?? '')
  const [description, setDescription] = useState(feature.description ?? '')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const data = useDataTable(doc, path)
  return createPortal(
    <FloatingDialog
      className="dialog"
      heading={t('プロパティ')}
      storageKey="kmlearthpro.dialog.info"
      onSubmit={(e) => {
        e.preventDefault()
        if (!readOnly) onApply({ name, description }, data.changed)
      }}
    >
      <DataTabs data={data} readOnly={readOnly} fileName={name}>
      <label>
        {t('名前')}
        <input value={name} onChange={(e) => setName(e.target.value)} readOnly={readOnly} autoFocus />
      </label>
      <label>
        {t('説明')}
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
            <dt>{t('編集')}</dt>
            <dd>{t('ネットワークリンクの先の内容は、読み取り専用です')}</dd>
          </>
        )}
      </dl>
      </DataTabs>
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>{readOnly ? t('閉じる') : t('キャンセル')}</button>
        {!readOnly && <button type="submit" className="primary">OK</button>}
      </div>
    </FloatingDialog>,
    document.body,
  )
}
