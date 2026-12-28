import { create } from 'zustand'
import type { Georef } from '../kml/georef-source'
import { fitControlPoints, minControlPoints, type ControlPoint, type FitModel, type FitResult } from '../kml/georef'
import { geomFromQuad, geomQuad, type OverlayGeom } from '../kml/image-overlay'
import type { FeaturePath } from '../kml/target'
import { t } from '../i18n'

/**
 * イメージ オーバーレイ（GroundOverlay）の下書き（「追加 ▸ イメージ オーバーレイ」、または既存の GroundOverlay の編集）。
 * 確定（OK）までは文書に入れない（キャンセルで破棄）。画像のプレビュー・ハンドル・コントロールポイントは、地図の上に重ねる HTML の層
 * （OverlayDraftLayer.tsx）で、エンジンを問わず編集できる。位置の編集（ハンドルの操作・数値入力）は、履歴（Undo / Redo）に積む。
 */
export type OverlayTarget =
  | { kind: 'doc'; entryId: string; folderPath: FeaturePath }
  | { kind: 'panel'; folderId: string }
  /** 既存の GroundOverlay の編集（OK で、その GroundOverlay を書き換える） */
  | { kind: 'edit'; entryId: string; path: FeaturePath }

/** 画像。file: 選んだファイル（KMZ に同梱して保存）、url: 外部の URL（そのまま参照）、existing: 既存の GroundOverlay の href（変えない） */
export type OverlayImage =
  | { kind: 'file'; name: string; mime: string; bytes: Uint8Array; url: string; width: number; height: number }
  | { kind: 'url'; url: string; width: number; height: number }
  | { kind: 'existing'; href: string; url: string; width: number; height: number }

/** 位置合わせの方法: ハンドル（Google Earth Pro 方式）か、コントロールポイント */
export type OverlayMode = 'handles' | 'control-points'

/** コントロールポイント。画像の点（u, v）は、地図の点（lng, lat）が決まるまで、未完 */
export interface Gcp {
  u: number
  v: number
  lng?: number
  lat?: number
}

export interface OverlayDraft {
  target: OverlayTarget
  name: string
  description: string
  image: OverlayImage | null
  /** 不透明度（0..1） */
  opacity: number
  /** 範囲。画像を選ぶまでは null */
  geom: OverlayGeom | null
  mode: OverlayMode
  /** 隅のドラッグで、縦横比を保つ */
  lockAspect: boolean
  /** 4 隅を個別に動かす（自由変形） */
  free: boolean
  gcps: Gcp[]
  gcpModel: FitModel
  /** 座標情報（ワールドファイル・GeoTIFF）。無ければ null。座標系が決まると、位置を自動で合わせる */
  georef: Georef | null
  /** 画像を選んだとき、初期位置を決めるための、画面の中心（経緯度）と、画面の幅の約 60% の経度の幅（度） */
  anchor: { lng: number; lat: number; widthDeg: number }
  /** プレビューの 4 隅の地表の高さ（左下・右下・右上・左上。楕円体高 m。project 用） */
  heights: [number, number, number, number]
  past: OverlayGeom[]
  future: OverlayGeom[]
}

/** 完成したコントロールポイント（画像の点と地図の点が、そろっている） */
export const completeGcps = (gcps: Gcp[]): ControlPoint[] => gcps.filter((g): g is ControlPoint => g.lng !== undefined && g.lat !== undefined)

/** コントロールポイントからの当てはめ（点が足りない・縮退なら null） */
export function fitOf(d: Pick<OverlayDraft, 'gcps' | 'gcpModel' | 'image'>): FitResult | null {
  if (!d.image) return null
  return fitControlPoints(completeGcps(d.gcps), d.image.width, d.image.height, d.gcpModel)
}

interface OverlayDraftState {
  draft: OverlayDraft | null
  start: (target: OverlayTarget, anchor: OverlayDraft['anchor'], initial?: Partial<Pick<OverlayDraft, 'name' | 'description' | 'image' | 'opacity' | 'geom'>>) => void
  /** 名前・説明・不透明度・画像・モードなど（位置以外。履歴の対象外） */
  patch: (p: Partial<Pick<OverlayDraft, 'name' | 'description' | 'image' | 'opacity' | 'mode' | 'lockAspect' | 'free' | 'gcpModel' | 'heights' | 'georef'>>) => void
  /** 範囲を置き換える（履歴に積む。新しい編集で、Redo は捨てる） */
  setGeom: (g: OverlayGeom) => void
  /** ドラッグの開始（いまの範囲を履歴に 1 手積む。ドラッグ中の動きは積まない）・中・終わり（動かなければ取り消す） */
  beginDrag: () => void
  dragGeom: (g: OverlayGeom) => void
  endDrag: (moved: boolean) => void
  undo: () => void
  redo: () => void
  // コントロールポイント
  /** 画像上の点を追加する（未完の組として。地図上の点が決まるまで） */
  addImagePoint: (u: number, v: number) => void
  /** 未完の組（最後の 1 つ）に、地図上の点を入れる */
  setPendingMapPoint: (lng: number, lat: number) => void
  moveGcpImage: (i: number, u: number, v: number) => void
  moveGcpMap: (i: number, lng: number, lat: number) => void
  removeGcp: (i: number) => void
  clearGcps: () => void
  cancel: () => void
}

/** 下書きの image が持つ Blob URL を解放する（確定せずに破棄するとき） */
export const releaseImage = (img: OverlayImage | null | undefined) => {
  if (img?.kind === 'file') URL.revokeObjectURL(img.url)
}

/** 履歴の上限（手数） */
const HISTORY_LIMIT = 200
const pushGeom = (past: OverlayGeom[], g: OverlayGeom): OverlayGeom[] => [...past, g].slice(-HISTORY_LIMIT)

export const useOverlayDraft = create<OverlayDraftState>((set, get) => {
  const update = (fn: (d: OverlayDraft) => OverlayDraft | null) => set((s) => (s.draft ? { draft: fn(s.draft) ?? s.draft } : s))
  /** コントロールポイントのモードで、点が足りていれば、当てはめた範囲にする（4 隅 → 長方形なら box） */
  const refit = (d: OverlayDraft): OverlayDraft => {
    if (d.mode !== 'control-points') return d
    const fit = fitOf(d)
    return fit ? { ...d, geom: geomFromQuad(fit.quad) } : d
  }
  return {
    draft: null,
    start: (target, anchor, initial = {}) => {
      releaseImage(get().draft?.image)
      set({
        draft: {
          target,
          name: initial.name ?? t('無題 - イメージ オーバーレイ'),
          description: initial.description ?? '',
          image: initial.image ?? null,
          opacity: initial.opacity ?? 1,
          geom: initial.geom ?? null,
          mode: 'handles',
          lockAspect: true,
          free: initial.geom?.kind === 'quad',
          gcps: [],
          gcpModel: 'affine',
          georef: null,
          anchor,
          heights: [0, 0, 0, 0],
          past: [],
          future: [],
        },
      })
    },
    patch: (p) => update((d) => refit({ ...d, ...p })),
    setGeom: (g) => update((d) => (d.geom ? { ...d, past: pushGeom(d.past, d.geom), future: [], geom: g } : { ...d, geom: g })),
    beginDrag: () => update((d) => (d.geom ? { ...d, past: pushGeom(d.past, d.geom) } : d)),
    dragGeom: (g) => update((d) => ({ ...d, geom: g })),
    endDrag: (moved) => update((d) => (moved ? { ...d, future: [] } : { ...d, past: d.past.slice(0, -1) })),
    undo: () =>
      update((d) => {
        const prev = d.past.at(-1)
        return prev && d.geom ? { ...d, geom: prev, free: prev.kind === 'quad' ? true : d.free, past: d.past.slice(0, -1), future: [...d.future, d.geom] } : null
      }),
    redo: () =>
      update((d) => {
        const next = d.future.at(-1)
        return next && d.geom ? { ...d, geom: next, free: next.kind === 'quad' ? true : d.free, future: d.future.slice(0, -1), past: pushGeom(d.past, d.geom) } : null
      }),
    addImagePoint: (u, v) => update((d) => ({ ...d, gcps: [...d.gcps.filter((g) => g.lng !== undefined), { u, v }] })), // 未完の組は、1 つだけ（最後の入力で置き換える）
    setPendingMapPoint: (lng, lat) =>
      update((d) => {
        const i = d.gcps.findIndex((g) => g.lng === undefined)
        if (i < 0) return null
        return refit({ ...d, gcps: d.gcps.map((g, k) => (k === i ? { ...g, lng, lat } : g)) })
      }),
    moveGcpImage: (i, u, v) => update((d) => refit({ ...d, gcps: d.gcps.map((g, k) => (k === i ? { ...g, u, v } : g)) })),
    moveGcpMap: (i, lng, lat) => update((d) => refit({ ...d, gcps: d.gcps.map((g, k) => (k === i ? { ...g, lng, lat } : g)) })),
    removeGcp: (i) => update((d) => refit({ ...d, gcps: d.gcps.filter((_, k) => k !== i) })),
    clearGcps: () => update((d) => ({ ...d, gcps: [] })),
    cancel: () => {
      releaseImage(get().draft?.image)
      set({ draft: null })
    },
  }
})

/** 4 隅（左下・右下・右上・左上）。下書きの範囲がまだ無ければ null */
export const draftQuad = (d: Pick<OverlayDraft, 'geom'>) => (d.geom ? geomQuad(d.geom) : null)

/** 当てはめに必要な最小の点の数（モデルごと） */
export const neededPoints = (m: FitModel) => minControlPoints(m)
