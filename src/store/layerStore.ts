import { create } from 'zustand'

/** パネル「レイヤ」のチェックの状態 */
export interface LayerValues {
  /** EOxCloudless 2025（Sentinel-2 の雲なしモザイク画像。3 エンジン共通） */
  eox: boolean
  /** Mapterhorn Imagery（衛星・航空画像。3 エンジン共通。EOxCloudless 2025 の上に重なる） */
  imagery: boolean
  /** ベースマップ（MapLibre・CesiumJS は OpenFreeMap、Navara は Papers）。地形・KML・建物は含めない */
  basemap: boolean
  /** 地形（Mapterhorn の標高の 3 次元表示。オフにすると平らな地球になり、標高の取得も 0 m 扱い） */
  terrain: boolean
  /** PLATEAU の建築物モデル（CesiumJS のみ） */
  plateau: boolean
  /** Re:Earth Buildings の全世界建物（CesiumJS のみ） */
  globalBuildings: boolean
}

interface LayerState extends LayerValues {
  setEox: (visible: boolean) => void
  setImagery: (visible: boolean) => void
  setBasemap: (visible: boolean) => void
  setTerrain: (visible: boolean) => void
  setPlateau: (visible: boolean) => void
  setGlobalBuildings: (visible: boolean) => void
}

/** 既定: EOxCloudless 2025 と地形だけオン。ほかのレイヤはオフ */
export const DEFAULT_LAYERS: LayerValues = { eox: true, imagery: false, basemap: false, terrain: true, plateau: false, globalBuildings: false }

declare global {
  interface Window {
    /** 開発サーバーの E2E だけが使う、レイヤの初期値の上書き（Playwright の addInitScript で渡す） */
    __KMLEARTHPRO_LAYER_DEFAULTS__?: Partial<LayerValues>
  }
}

/** 初期値。開発サーバー（import.meta.env.DEV）のときだけ、E2E の上書きを受ける（本番のバンドルでは無視） */
export function initialLayers(override?: Partial<LayerValues>): LayerValues {
  return { ...DEFAULT_LAYERS, ...(import.meta.env.DEV ? override : undefined) }
}

export const useLayerStore = create<LayerState>((set) => ({
  ...initialLayers(typeof window === 'undefined' ? undefined : window.__KMLEARTHPRO_LAYER_DEFAULTS__),
  setEox: (eox) => set({ eox }),
  setImagery: (imagery) => set({ imagery }),
  setBasemap: (basemap) => set({ basemap }),
  setTerrain: (terrain) => set({ terrain }),
  setPlateau: (plateau) => set({ plateau }),
  setGlobalBuildings: (globalBuildings) => set({ globalBuildings }),
}))
