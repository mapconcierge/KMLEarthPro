import { create } from 'zustand'

interface LayerState {
  /** ベースマップ（MapLibre・CesiumJS は OpenFreeMap、Navara は Papers）。地形・KML・建物は含めない */
  basemap: boolean
  /** PLATEAU の建築物モデル（CesiumJS のみ） */
  plateau: boolean
  /** Re:Earth Buildings の全世界建物（CesiumJS のみ） */
  globalBuildings: boolean
  setBasemap: (visible: boolean) => void
  setPlateau: (visible: boolean) => void
  setGlobalBuildings: (visible: boolean) => void
}

export const useLayerStore = create<LayerState>((set) => ({
  basemap: true,
  plateau: true,
  globalBuildings: true,
  setBasemap: (basemap) => set({ basemap }),
  setPlateau: (plateau) => set({ plateau }),
  setGlobalBuildings: (globalBuildings) => set({ globalBuildings }),
}))
