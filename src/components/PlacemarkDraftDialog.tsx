import { commitPlacemarkDraft } from '../kml/entry-actions'
import { usePlacemarkDraft } from '../store/placemarkDraftStore'
import PlacemarkDialog from './PlacemarkDialog'

/** 「追加 ▸ 目印」の下書きのダイアログ（Google Earth Pro の「新しいプレイスマーク」）。ストアの値と、ピンのドラッグが連動する。OK で確定、キャンセルで破棄 */
export default function PlacemarkDraftDialog() {
  const draft = usePlacemarkDraft((s) => s.draft)
  const patch = usePlacemarkDraft((s) => s.patch)
  const cancel = usePlacemarkDraft((s) => s.cancel)
  if (!draft) return null
  return (
    <PlacemarkDialog
      title={draft.target.kind === 'edit' ? 'プレイスマークの編集' : '新しいプレイスマーク'}
      value={{ name: draft.name, description: draft.description, lng: draft.lng, lat: draft.lat, style: draft.style }}
      onChange={(p) => patch(p)}
      altitude={{ altitudeMode: draft.altitudeMode, extrude: draft.extrude, tessellate: false, altitude: draft.altitude }}
      onAltitudeChange={(p) => patch({ ...(p.altitudeMode !== undefined ? { altitudeMode: p.altitudeMode } : {}), ...(p.extrude !== undefined ? { extrude: p.extrude } : {}), ...(p.altitude != null ? { altitude: p.altitude } : {}) })}
      onOk={() => {
        if (!commitPlacemarkDraft(draft)) window.alert(draft.target.kind === 'edit' ? '目印を更新できませんでした（レイヤーが削除された可能性があります）' : 'この場所には目印を追加できません（ネットワークリンクの先は編集できません）')
      }}
      onCancel={cancel}
    />
  )
}
