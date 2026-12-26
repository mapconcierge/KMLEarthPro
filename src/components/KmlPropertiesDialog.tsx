import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { kmlProperties } from '../kml/properties'
import { updateEntryProperties } from '../kml/entry-actions'
import type { KmlEntry } from '../store/kmlStore'

interface Props {
  entry: KmlEntry
  onClose: () => void
}

const fmt = (n: number, d = 5) => (d > 0 ? n.toFixed(d).replace(/\.?0+$/, '') : String(Math.round(n)))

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
  if (!props) return null
  const { counts, view } = props
  const apply = () => {
    updateEntryProperties(entry, { name, description })
    onClose()
  }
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
          apply()
        }}
      >
        <h3>プロパティ</h3>
        <label>
          名前
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          説明
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
        </label>
        <dl className="dialog-info">
          <dt>種類</dt>
          <dd>{props.archive ? `KMZ（同梱ファイル ${props.bundledFiles} 件）` : 'KML'}</dd>
          <dt>読み込み元</dt>
          <dd>{props.source.kind === 'url' ? props.source.url : `ローカルファイル${props.source.fileName ? `（${props.source.fileName}）` : ''}`}</dd>
          <dt>内容</dt>
          <dd>
            Placemark {counts.placemarks}・フォルダ {counts.folders}・地図画像 {counts.groundOverlays}・画面オーバーレイ {counts.screenOverlays}・ネットワークリンク {counts.networkLinks}・ツアー {counts.tours}
          </dd>
          <dt>視点</dt>
          <dd>
            {view
              ? `${view.kind === 'LookAt' ? 'LookAt' : 'Camera'} 経度 ${fmt(view.longitude)}・緯度 ${fmt(view.latitude)}${view.kind === 'LookAt' ? `・距離 ${fmt(view.range, 0)} m` : `・高度 ${fmt(view.altitude, 0)} m`}`
              : '（なし。範囲から自動で決まります）'}
          </dd>
        </dl>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>キャンセル</button>
          <button type="submit" className="primary">OK</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
