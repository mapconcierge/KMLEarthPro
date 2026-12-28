// 設定ダイアログの値。ブラウザに保存する

import { create } from 'zustand'

export const COORD_FORMATS = ['dd', 'dms', 'dm', 'utm', 'mgrs'] as const
export const UNIT_SYSTEMS = ['system', 'metric', 'imperial'] as const
export const NAV_SCHEMES = ['gep', 'maplibre', 'navara', 'cesium'] as const
export const LANGUAGES = ['system', 'ja', 'en'] as const
export type Language = (typeof LANGUAGES)[number]
export type CoordFormat = (typeof COORD_FORMATS)[number]
export type UnitSystem = (typeof UNIT_SYSTEMS)[number]
export type NavScheme = (typeof NAV_SCHEMES)[number]

export interface Settings {
  language: Language
  coordFormat: CoordFormat
  units: UnitSystem
  /** 地形の起伏の強調度（倍） */
  exaggeration: number
  /** ジャンプ（地物・検索結果への移動）の速さ（倍） */
  jumpSpeed: number
  navScheme: NavScheme
  /** 「表示」メニュー: サイドバーと緯度経度グリッド */
  sidebar: boolean
  grid: boolean
  /** NetworkLink の中継サーバー（proxy/）の URL。空は使わない */
  proxyUrl: string
}

export const DEFAULT_SETTINGS: Settings = { language: 'system', coordFormat: 'dd', units: 'system', exaggeration: 1, jumpSpeed: 1, navScheme: 'gep', sidebar: true, grid: false, proxyUrl: '' }
export const EXAGGERATION_RANGE = [0.01, 10] as const
export const JUMP_SPEED_RANGE = [0.001, 10] as const
const KEY = 'kmlearthpro.settings'

/** 中継サーバーに使える URL（空か、https。開発用に localhost の http も） */
export const isProxyUrl = (x: string) => x === '' || /^https:\/\/[^\s/]+/i.test(x) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|\?|$)/i.test(x)

/** 保存されていた値のうち、使えるものだけを採る */
export function sanitizeSettings(raw: unknown): Settings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>
  const one = <T extends string>(all: readonly T[], x: unknown, fallback: T) => (all.includes(x as T) ? (x as T) : fallback)
  const num = (x: unknown, [min, max]: readonly [number, number], fallback: number) => (typeof x === 'number' && x >= min && x <= max ? x : fallback)
  const d = DEFAULT_SETTINGS
  return {
    language: one(LANGUAGES, v.language, d.language),
    coordFormat: one(COORD_FORMATS, v.coordFormat, d.coordFormat),
    units: one(UNIT_SYSTEMS, v.units, d.units),
    exaggeration: num(v.exaggeration, EXAGGERATION_RANGE, d.exaggeration),
    jumpSpeed: num(v.jumpSpeed, JUMP_SPEED_RANGE, d.jumpSpeed),
    navScheme: one(NAV_SCHEMES, v.navScheme, d.navScheme),
    sidebar: typeof v.sidebar === 'boolean' ? v.sidebar : d.sidebar,
    grid: typeof v.grid === 'boolean' ? v.grid : d.grid,
    proxyUrl: typeof v.proxyUrl === 'string' && isProxyUrl(v.proxyUrl.trim()) ? v.proxyUrl.trim() : d.proxyUrl,
  }
}

function load(): Settings {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export const useSettings = create<Settings & { apply: (next: Partial<Settings>) => void }>((set, get) => ({
  ...load(),
  /** 渡した項目だけを変える */
  apply: (next) => {
    const value = sanitizeSettings({ ...get(), ...next })
    set(value)
    try {
      localStorage.setItem(KEY, JSON.stringify(value))
    } catch {
      // 保存できない環境（プライベートウィンドウなど）では、この画面の間だけ使う
    }
  },
}))

/** ジャンプの時間を、設定の速さに合わせる */
export const jumpDuration = (base: number) => base / useSettings.getState().jumpSpeed

/**
 * DEM から読んだ地表の高さを、画面に描いている（起伏を強調した）地面の高さにする。
 * base は、拡大の基準の高さ。楕円体高の地形（CesiumJS・Navara）は 0、海面基準で拡大する MapLibre はジオイド高
 */
export const exaggerate = (height: number, base = 0) => base + (height - base) * useSettings.getState().exaggeration
