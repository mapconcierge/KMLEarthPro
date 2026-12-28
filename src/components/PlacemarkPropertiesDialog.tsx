import { useState } from 'react'
import { applyPlacemarkEdit } from '../kml/entry-actions'
import { DEFAULT_STYLE_SPEC, specFromStyle, styleFromSpec, type PlacemarkStyleSpec } from '../kml/placemark-style'
import { resolveStyle } from '../kml/style'
import type { FeaturePath } from '../kml/target'
import { useKmlStore } from '../store/kmlStore'
import type { Placemark } from '../kml/types'
import PlacemarkDialog, { type PlacemarkValue } from './PlacemarkDialog'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

interface Props {
  entryId: string
  path: FeaturePath
  feature: Placemark
  /** NetworkLink の先は、取得し直すと元に戻るので編集できない */
  readOnly: boolean
  onClose: () => void
}

/**
 * 既存の Placemark の「プロパティ/情報を取得」。Point なら、「追加 ▸ 目印」と同じダイアログ（名前・緯度経度・説明・スタイル）で、OK で反映する
 */
export default function PlacemarkPropertiesDialog({ entryId, path, feature, readOnly, onClose }: Props) {
  const point = feature.geometry?.type === 'Point' ? feature.geometry : null
  // 共有スタイル（styleUrl・StyleMap の normal）も含めて読む。インラインの Style だけだと、Google Earth などの KML は既定値に戻る
  const doc = useKmlStore.getState().entries.find((e) => e.id === entryId)?.doc
  const initialStyle = specFromStyle(doc ? resolveStyle(doc, feature) : feature.style)
  const [value, setValue] = useState<PlacemarkValue>({
    name: feature.name ?? '',
    description: feature.description ?? '',
    lng: point?.coordinates[0] ?? 0,
    lat: point?.coordinates[1] ?? 0,
    style: initialStyle ?? DEFAULT_STYLE_SPEC(),
  })
  // スタイルを触ったときだけ、Placemark のスタイルを書き換える（スタイルを持たない Placemark を、開いて OK しただけで変えない）
  const [styleDirty, setStyleDirty] = useState(false)
  const onChange = (p: Partial<PlacemarkValue>) => {
    if (p.style) setStyleDirty(true)
    setValue((v) => ({ ...v, ...p }))
  }
  const data = useDataTable(doc, path)
  const ok = () => {
    const moved = point && (value.lng !== point.coordinates[0] || value.lat !== point.coordinates[1])
    const spec: PlacemarkStyleSpec = value.style
    applyPlacemarkEdit(entryId, path, {
      name: value.name,
      description: value.description,
      ...(moved ? { position: { lng: value.lng, lat: value.lat } } : {}),
      ...(styleDirty ? { style: styleFromSpec(spec) } : {}),
    }, data.changed)
    onClose()
  }
  return <PlacemarkDialog title={t('プレイスマークの編集')} value={value} onChange={onChange} onOk={ok} onCancel={onClose} readOnly={readOnly} hasPosition={!!point} data={data} />
}
