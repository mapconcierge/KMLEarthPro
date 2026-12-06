import { create } from 'zustand'
import { lookAtToPose, type CameraPose } from '../kml/camera'
import type { Engine } from './engineStore'

export interface Place {
  id: string
  name: string
  lng: number
  lat: number
  /** カメラの楕円体高（m）。MapLibre は kml/camera.ts の換算でズームに直す */
  height: number
}

/**
 * レンダリングの動作確認用に固定で持つ「お気に入り」の「観光ツアー」の都市。
 *
 * PLATEAU のある都市（東京・大阪）と、全世界の建物データだけが載る都市
 * （ニューヨーク・ミラノ・パリなど）を混ぜてあるので、巡回すれば建物・地形・
 * ベクタータイルの描画をひと通り見比べられる。座標は、各都市の名所（東京タワー・エッフェル塔など）の周辺。
 * 先頭の 5 都市に、sampledata/TourList/WorldCities_list.csv の 16 都市を足してある（重複する 東京・大阪・ニューヨーク・パリ は CSV の座標）。
 */
export const FAVORITE_PLACES: Place[] = [
  { id: 'tokyo', name: '東京', lng: 139.7454, lat: 35.6586, height: 1500 },
  { id: 'osaka', name: '大阪', lng: 135.5259, lat: 34.6873, height: 1500 },
  { id: 'new-york', name: 'ニューヨーク', lng: -73.9855, lat: 40.758, height: 1500 },
  { id: 'milan', name: 'ミラノ', lng: 9.1917, lat: 45.464, height: 1500 },
  { id: 'paris', name: 'パリ', lng: 2.2945, lat: 48.8584, height: 1500 },
  { id: 'london', name: 'ロンドン', lng: -0.1246, lat: 51.5007, height: 1500 },
  { id: 'singapore', name: 'シンガポール', lng: 103.8607, lat: 1.2836, height: 1500 },
  { id: 'dubai', name: 'ドバイ', lng: 55.2744, lat: 25.1972, height: 1500 },
  { id: 'sydney', name: 'シドニー', lng: 151.2153, lat: -33.8568, height: 1500 },
  { id: 'barcelona', name: 'バルセロナ', lng: 2.1743, lat: 41.4035, height: 1500 },
  { id: 'rome', name: 'ローマ', lng: 12.4922, lat: 41.8902, height: 1500 },
  { id: 'toronto', name: 'トロント', lng: -79.3871, lat: 43.6426, height: 1500 },
  { id: 'mexico-city', name: 'メキシコシティ', lng: -99.1332, lat: 19.4326, height: 1500 },
  { id: 'berlin', name: 'ベルリン', lng: 13.4094, lat: 52.5208, height: 1500 },
  { id: 'hong-kong', name: '香港', lng: 114.1593, lat: 22.2853, height: 1500 },
  { id: 'rio-de-janeiro', name: 'リオデジャネイロ', lng: -43.179, lat: -22.9675, height: 1500 },
  { id: 'cairo', name: 'カイロ', lng: 31.2244, lat: 30.0458, height: 1500 },
  { id: 'bangkok', name: 'バンコク', lng: 100.4889, lat: 13.7437, height: 1500 },
  { id: 'istanbul', name: 'イスタンブール', lng: 28.9802, lat: 41.0086, height: 1500 },
  { id: 'seoul', name: 'ソウル', lng: 126.977, lat: 37.5796, height: 1500 },
  { id: 'amsterdam', name: 'アムステルダム', lng: 4.8852, lat: 52.36, height: 1500 },
]

/** 「場所」から飛んだときの伏角（水平=0・真下=-90）。3 エンジン共通 */
export const PLACE_PITCH_DEG = -35

/**
 * 場所へ飛ぶときのカメラ。place の経緯度は、カメラの向く先（LookAt の注視点。画面の中心）で、
 * カメラは、その南（真北を見る）へ、高さ place.height・伏角 PLACE_PITCH_DEG の位置に置く（3 エンジン共通）。
 * 注視点の高さは 0 m（楕円体）とみなす（地形の標高やジオイド高の分だけ、画面の中心が数十 m ずれうる）
 */
export const placeToPose = (p: Place): CameraPose => {
  const tilt = 90 + PLACE_PITCH_DEG
  return lookAtToPose({
    longitude: p.lng,
    latitude: p.lat,
    altitude: 0,
    heading: 0,
    tilt,
    range: p.height / Math.cos((tilt * Math.PI) / 180),
    altitudeMode: 'absolute',
  })
}

/** カメラ移動にかける時間 */
export const FLY_DURATION_MS = 3000
/** 巡回で 1 か所に留まる時間。タイルが出そろうまでの余裕を見て長めに取る */
export const TOUR_INTERVAL_MS = 12_000

type Flier = (place: Place) => void

interface PlaceState {
  /**
   * エンジンごとのカメラ移動関数。各ビューが初期化時に登録する。
   * エンジンは切り替わるので、呼ぶ側は現在のエンジンのものを引く
   */
  fliers: Partial<Record<Engine, Flier>>
  /** 巡回中かどうか */
  touring: boolean
  /** 直近に飛んだ場所 */
  currentId: string | null
  registerFlier: (engine: Engine, fly: Flier | null) => void
  setTouring: (touring: boolean) => void
  setCurrentId: (id: string | null) => void
}

export const usePlaceStore = create<PlaceState>((set) => ({
  fliers: {},
  touring: false,
  currentId: null,
  registerFlier: (engine, fly) =>
    set((s) => ({ fliers: { ...s.fliers, [engine]: fly ?? undefined } })),
  setTouring: (touring) => set({ touring }),
  setCurrentId: (currentId) => set({ currentId }),
}))
