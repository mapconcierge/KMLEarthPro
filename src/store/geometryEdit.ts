import { useModelDraft } from './modelDraftStore'
import { useOverlayDraft } from './overlayDraftStore'
import { usePathDraft } from './pathDraftStore'
import { usePhotoDraft } from './photoDraftStore'

/**
 * 地図の上で、線などの形を編集している間か。編集中の地図のクリックは、点の追加（や移動）に使うので、
 * 各エンジンの「Placemark の選択」（クリックで、情報の吹き出しを出す処理）は、これが true の間は何もしない
 */
export const isGeometryEditing = (): boolean => usePathDraft.getState().draft !== null || useOverlayDraft.getState().draft !== null || usePhotoDraft.getState().draft !== null || useModelDraft.getState().draft !== null
