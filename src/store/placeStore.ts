import { userFly } from './kmlStore'
import { create } from 'zustand'
import { lookAtToPose, type CameraPose } from '../kml/camera'
import type { Engine } from './engineStore'
import { TOUR_CITIES } from './tourPlaces.data'

export interface Place {
  id: string
  name: string
  lng: number
  lat: number
  /** 注視点の地表からの、カメラの高さ（m）。MapLibre は kml/camera.ts の換算でズームに直す */
  height: number
  /** 国・地域（観光ツアーの都市だけ。一覧の 1 階層目） */
  country?: string
  /** 注視点の地表の楕円体高（m）。分からなければ 0 */
  ground?: number
}

/**
 * 「お気に入り」の「観光ツアー」の都市（国 ▸ 都市）。座標は、各都市の名所（東京タワー・エッフェル塔など）の周辺。
 * 元データは sampledata/TourList/ の CSV で、tourPlaces.data.ts は scripts/gen-tour-places.mjs で作る。
 */
export const FAVORITE_PLACES: Place[] = TOUR_CITIES.map((c) => ({ ...c, height: 1500 }))

/** 国ごとにまとめる（国も都市も、最初に出た順） */
export function groupByCountry(places: Place[]): { country: string; places: Place[] }[] {
  const groups = new Map<string, Place[]>()
  for (const p of places) {
    const country = p.country ?? ''
    groups.set(country, [...(groups.get(country) ?? []), p])
  }
  return [...groups].map(([country, list]) => ({ country, places: list }))
}

/**
 * 巡回の順番（ランダム）。全部を 1 回ずつ出してから並べ直し、同じ場所は続けて出さない。
 * 呼ぶたびに次の場所を返す
 */
export function createTourQueue(places: Place[], random: () => number = Math.random): () => Place {
  let deck: Place[] = []
  let last: Place | undefined
  return () => {
    if (!deck.length) {
      deck = [...places]
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[deck[i], deck[j]] = [deck[j], deck[i]]
      }
      // 取り出しは末尾から。並べ直した直後が直前と同じなら、先頭と入れ替える
      if (deck.length > 1 && deck[deck.length - 1] === last) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]]
    }
    last = deck.pop()!
    return last
  }
}

/** 「場所」から飛んだときの伏角（水平=0・真下=-90）。3 エンジン共通 */
export const PLACE_PITCH_DEG = -35

/**
 * 場所へ飛ぶときのカメラ。place の経緯度は、カメラの向く先（LookAt の注視点。画面の中心）で、
 * カメラは、注視点から heading の逆側（既定の 0 なら南。真北を見る）の、地表からの高さ place.height・伏角 PLACE_PITCH_DEG の位置に置く（3 エンジン共通）。
 * 注視点の高さは place.ground（楕円体高）。分からなければ 0 m とみなす
 */
export const placeToPose = (p: Place, heading = 0): CameraPose => {
  const tilt = 90 + PLACE_PITCH_DEG
  return lookAtToPose({
    longitude: p.lng,
    latitude: p.lat,
    altitude: p.ground ?? 0,
    heading,
    tilt,
    range: p.height / Math.cos((tilt * Math.PI) / 180),
    altitudeMode: 'absolute',
  })
}

/** 観光ツアーの北側の視点の、注視点までの距離（南側の視点に対する比） */
export const NORTH_DISTANCE_RATIO = 0.5

/**
 * 観光ツアーのカメラ。t = 0 が南側から北を見る視点、t = 1 が北側から南を見る視点（距離は NORTH_DISTANCE_RATIO 倍）。
 * 間の値は、注視点のまわりを回り込みながら近づく
 */
export const tourPose = (p: Place, t: number): CameraPose =>
  placeToPose({ ...p, height: p.height * (1 - (1 - NORTH_DISTANCE_RATIO) * t) }, 180 * t)

/** カメラ移動にかける時間 */
export const FLY_DURATION_MS = 3000
/** 巡回で 1 か所に留まる時間。2 つの視点（南側と北側）を見せ、タイルが出そろうまでの余裕を見て長めに取る */
export const TOUR_INTERVAL_MS = 16_000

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
    set((s) => ({ fliers: { ...s.fliers, [engine]: fly ? ((place) => { userFly.onStart(); fly(place) }) as Flier : undefined } })),
  setTouring: (touring) => set({ touring }),
  setCurrentId: (currentId) => set({ currentId }),
}))
