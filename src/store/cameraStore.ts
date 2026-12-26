import { create } from 'zustand'
import type { CameraPose } from '../kml/camera'
import { useEngineStore, type Engine } from './engineStore'

/**
 * エンジン間でカメラ位置を受け渡すための窓口（Issue #9）。
 * 各ビューが、いまのカメラを共通のカメラ位置（経度・緯度・楕円体高・方位・伏角）で返す get と、
 * そのカメラ位置に置く set を登録する。切り替えたとき、切替前のエンジンの get を切替先の set へ渡す。
 */
/**
 * set・step の targetHeight は、注視点の地表の楕円体高（分かっているときだけ渡す）。MapLibre は、地形との交点を近似で
 * 求める代わりに、この高さの面で換算する（急な地形でも、画面の中心が注視点になる）。ほかのエンジンは使わない
 */
export interface CameraAccess {
  /** いまのカメラ。表示中でないなど、測れないときは null。切替の瞬間に同期で呼ぶので同期で返す */
  get: () => CameraPose | null
  /** カメラをその位置へ（アニメーションなしで）置く。非同期でもよい */
  /** alive は、非同期の準備の後、置く直前に確かめる（false なら置かない）。MapLibre だけが見る */
  set: (pose: CameraPose, targetHeight?: number, alive?: () => boolean) => void | Promise<void>
  /**
   * アニメーションの途中のフレーム用の、軽い同期の set（省略時は set を使う）。
   * 標高の取得や、地形が読み込まれたあとの置き直しなど、重い・非同期の処理をしない。最後のフレームは、通常の set で置く
   */
  step?: (pose: CameraPose, targetHeight?: number) => void
  /**
   * 地点（経度・緯度・楕円体高）が画面のどこに映るか（キャンバス左上からの CSS px）。見えない（背後など）ときは null。
   * エンジン間の画面座標の一致を測る E2E テスト用（アプリ本体は使わない）。
   * MapLibre は高さを使わず、地形があればその標高を含めた位置を返す
   */
  project?: (lng: number, lat: number, height: number) => [number, number] | null
  /**
   * 画面の点（キャンバス左上からの CSS px）が指す地表の点（経度・緯度・地表の楕円体高）。空を指す等で求まらないときは null。
   * 目印のドラッグ・画面中心への仮置きに使う。guess は、求め方の初期値（ドラッグ中は直前の位置）。project と必ず一致する
   */
  unproject?: (
    x: number,
    y: number,
    guess?: [number, number],
    /** fast: ドラッグ中の追従用。標高の取得を待たず、手元にある標高で求める（Navara。ほかのエンジンは、もともと待たないので同じ）。離したあとは、fast なしで正確な位置に直す */
    options?: { fast?: boolean },
  ) => Promise<{ lng: number; lat: number; height: number } | null>
  /** 経緯度の地表の楕円体高（m）。既存の目印を編集するときに、ピンを地表に置く（project の高さ）ために使う。分からなければ 0 */
  groundHeight?: (lng: number, lat: number) => Promise<number>
  /**
   * 経緯度の地表の楕円体高（m）を、groundHeight と別の方法で返す（観光ツアーの注視点・LookAt のコピー用）。
   * MapLibre だけが持つ（MapLibre の groundHeight は、ピンの投影に合わせて 0 を返すため）。無ければ groundHeight を使う
   */
  surfaceHeight?: (lng: number, lat: number) => Promise<number>
}

interface CameraState {
  access: Partial<Record<Engine, CameraAccess>>
  /** まだ初期化されていないエンジンへ、初期化後に適用するカメラ */
  pending: Partial<Record<Engine, CameraPose>>
  register: (engine: Engine, access: CameraAccess | null) => void
}

export const useCameraStore = create<CameraState>((set, get) => ({
  access: {},
  pending: {},
  register: (engine, access) => {
    set((s) => ({ access: { ...s.access, [engine]: access ?? undefined } }))
    // 登録前に切り替えられていたら、保留していたカメラをここで適用する
    const pose = get().pending[engine]
    if (access && pose) {
      set((s) => ({ pending: { ...s.pending, [engine]: undefined } }))
      void access.set(pose)
    }
  },
}))

/** 方位を 0〜360 に正規化（Navara は 360 を返すことがある） */
export const normalizeHeading = (h: number) => ((h % 360) + 360) % 360

/** エンジンの切り替えを監視して、カメラ位置を引き継ぐ。アプリ起動時に 1 度だけ呼ぶ */
export function startCameraSync(): () => void {
  return useEngineStore.subscribe((state, prev) => {
    if (state.engine === prev.engine) return
    const { access } = useCameraStore.getState()
    // 切替前のエンジンはまだ画面に出ている（描画の更新前）ので、寸法が取れる
    const pose = access[prev.engine]?.get()
    if (!pose) return
    const next = access[state.engine]
    if (next) void next.set(pose)
    else useCameraStore.setState((s) => ({ pending: { ...s.pending, [state.engine]: pose } }))
  })
}

// E2E テスト用の窓口（開発サーバーのときだけ。本番ビルドには出さない）
if (import.meta.env.DEV) {
  // 他のモジュールが先に登録した窓口（debug）を消さないよう、合流させる
  const g = globalThis as unknown as { __kmlEarthPro?: Record<string, unknown> }
  g.__kmlEarthPro = { ...g.__kmlEarthPro, camera: useCameraStore }
}
