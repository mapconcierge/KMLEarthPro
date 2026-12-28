import { create } from 'zustand'
import type { AltitudeMode } from '../kml/types'
import type { FeaturePath } from '../kml/target'
import { DEFAULT_NAME, DEFAULT_STYLE_SPEC, type PlacemarkStyleSpec } from '../kml/placemark-style'
import { t } from '../i18n'

/**
 * 目印の下書き（「追加 ▸ 目印」で作る、まだ確定していない Point）。Google Earth Pro の「新しいプレイスマーク」と同じく、
 * 確定（OK）までは文書に入れない（キャンセルで破棄）。ピンは地図の上に重ねる HTML の層（PlacemarkDraft.tsx）で、エンジンを問わず動かせる
 */
export type DraftTarget =
  /** KML レイヤー（entryId）の folderPath のフォルダの末尾へ */
  | { kind: 'doc'; entryId: string; folderPath: FeaturePath }
  /** パネルのフォルダの末尾へ（新しい KML レイヤーとして） */
  | { kind: 'panel'; folderId: string }
  /** 既存の Point の Placemark の編集（プロパティ）。OK で、その Placemark を書き換える。origin は、開いたときの位置（動かしたかの判定） */
  | { kind: 'edit'; entryId: string; path: FeaturePath; origin: { lng: number; lat: number } }

export interface PlacemarkDraft {
  target: DraftTarget
  name: string
  description: string
  lng: number
  lat: number
  /** 地表の楕円体高（m）。ピンの画面位置（project）に使う */
  height: number
  style: PlacemarkStyleSpec
  /** 高度（Z 座標）の指定: 高度モード（5 種）・高度（m）・地面に接続（extrude）。clamp 系では、高度は使われない */
  altitudeMode: AltitudeMode
  altitude: number
  extrude: boolean
  /** スタイルを触ったか（既存の Placemark の編集で、触っていなければ、スタイルを書き換えない） */
  styleTouched: boolean
}

interface DraftState {
  draft: PlacemarkDraft | null
  /** 下書きを始める（いまの下書きは破棄する） */
  start: (target: DraftTarget, at: { lng: number; lat: number; height: number }) => void
  /** 既存の Placemark の編集を始める（いまの下書きは破棄する）。value は、その Placemark の現在の値 */
  startEdit: (target: Extract<DraftTarget, { kind: 'edit' }>, value: Pick<PlacemarkDraft, 'name' | 'description' | 'lng' | 'lat' | 'height' | 'style' | 'altitudeMode' | 'altitude' | 'extrude'>) => void
  patch: (p: Partial<Omit<PlacemarkDraft, 'target'>>) => void
  cancel: () => void
}

export const usePlacemarkDraft = create<DraftState>((set) => ({
  draft: null,
  start: (target, at) =>
    set({ draft: { target, name: t(DEFAULT_NAME), description: '', lng: at.lng, lat: at.lat, height: at.height, style: DEFAULT_STYLE_SPEC(), altitudeMode: 'clampToGround', altitude: 0, extrude: false, styleTouched: true } }),
  startEdit: (target, value) => set({ draft: { target, ...value, styleTouched: false } }),
  patch: (p) => set((s) => (s.draft ? { draft: { ...s.draft, ...p, ...('style' in p ? { styleTouched: true } : {}) } } : s)),
  cancel: () => set({ draft: null }),
}))
