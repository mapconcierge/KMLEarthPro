import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { kmlProperties } from '../kml/properties'
import { applyDataEdits } from '../kml/data-edit'
import { editEntryDoc, updateEntryProperties } from '../kml/entry-actions'
import { useKmlStore, type KmlEntry } from '../store/kmlStore'
import FloatingDialog from './FloatingDialog'
import DataTabs from './DataTabs'
import { formatLength, positionText } from '../kml/format'
import { useSettings } from '../store/settingsStore'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

interface Props {
  entry: KmlEntry
  onClose: () => void
}

const ROOT: number[] = []

/** 「プロパティ/情報を取得」。名前と説明を編集でき（OK で反映）、読み込んだ KML の情報を読み取り専用で出す */
export default function KmlPropertiesDialog({ entry, onClose }: Props) {
  const props = kmlProperties(entry)
  const [name, setName] = useState(entry.name)
  const [description, setDescription] = useState(entry.doc?.root.description ?? '')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const data = useDataTable(entry.doc, ROOT)
  const format = useSettings((s) => s.coordFormat)
  const units = useSettings((s) => s.units)
  if (!props) return null
  const { counts, view } = props
  const apply = () => {
    updateEntryProperties(entry, { name, description })
    // 拡張データを変えたら、地物が変わるので、描き直す
    const current = useKmlStore.getState().entries.find((e) => e.id === entry.id)
    if (data.changed.length && current?.doc) editEntryDoc(current, applyDataEdits(current.doc, data.changed))
    onClose()
  }
  return createPortal(
    <FloatingDialog
      className="dialog"
      heading={t('プロパティ')}
      storageKey="kmlearthpro.dialog.info"
      onSubmit={(e) => {
        e.preventDefault()
        apply()
      }}
    >
      <DataTabs data={data} readOnly={!!entry.parent} fileName={name}>
      <label>
        {t('名前')}
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <label>
        {t('説明')}
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
      </label>
      <dl className="dialog-info">
        <dt>{t('種類')}</dt>
        <dd>{props.archive ? t('KMZ（同梱ファイル {0} 件）', props.bundledFiles) : 'KML'}</dd>
        <dt>{t('読み込み元')}</dt>
        <dd>{props.source.kind === 'url' ? props.source.url : t('ローカルファイル{0}', props.source.fileName ? t('（{0}）', props.source.fileName) : '')}</dd>
        <dt>{t('内容')}</dt>
        <dd>
          {t('Placemark {0}・フォルダ {1}・地図画像 {2}・画面オーバーレイ {3}・ネットワークリンク {4}・ツアー {5}', counts.placemarks, counts.folders, counts.groundOverlays, counts.screenOverlays, counts.networkLinks, counts.tours)}
        </dd>
        <dt>{t('視点')}</dt>
        <dd>
          {view
            ? `${view.kind === 'LookAt' ? 'LookAt' : 'Camera'} ${positionText(view.longitude, view.latitude, format, 5)}${view.kind === 'LookAt' ? t('・距離 {0}', formatLength(view.range, units, 0)) : t('・高度 {0}', formatLength(view.altitude, units, 0))}`
            : t('（なし。範囲から自動で決まります）')}
        </dd>
      </dl>
      </DataTabs>
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>{t('キャンセル')}</button>
        <button type="submit" className="primary">OK</button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
