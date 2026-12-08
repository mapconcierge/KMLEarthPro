import type { AltitudeMode } from './types'

/**
 * 高度モード（altitudeMode）の 5 種の扱い。https://developers.google.com/kml/documentation/altitudemode
 * - kml:altitudeMode: clampToGround / relativeToGround / absolute
 * - gx:altitudeMode（Google 拡張）: clampToSeaFloor / relativeToSeaFloor（名前空間 http://www.google.com/kml/ext/2.2）
 * 海底の標高データはこのアプリに無いので、描画では海底系を対応する地表系として扱う（toGroundMode）:
 * 陸上は地表と同じ、海上は海面（標高 0 m）になる
 */
export const GX_NS = 'http://www.google.com/kml/ext/2.2'

/** 高度モードの並びとラベル（UI 用。Google Earth Pro の「高度」タブの並び） */
export const ALTITUDE_MODES: { value: AltitudeMode; label: string; hint: string }[] = [
  { value: 'clampToGround', label: '地表に固定', hint: '高度は無視して、地表に貼り付ける' },
  { value: 'relativeToGround', label: '地表からの高さ', hint: '高度は、その地点の地表からの高さ（m）' },
  { value: 'absolute', label: '絶対高度', hint: '高度は、海面（ジオイド）からの高さ（m）' },
  { value: 'clampToSeaFloor', label: '海底に固定', hint: '高度は無視して、海底に貼り付ける（gx 拡張）' },
  { value: 'relativeToSeaFloor', label: '海底からの高さ', hint: '高度は、その地点の海底からの高さ（m。gx 拡張）' },
]

const ALL: readonly AltitudeMode[] = ALTITUDE_MODES.map((m) => m.value)

/** 文字列を高度モードにする（不明・未指定は clampToGround） */
export function parseAltitudeMode(s: string | undefined): AltitudeMode {
  return (ALL as readonly string[]).includes(s ?? '') ? (s as AltitudeMode) : 'clampToGround'
}

/** 海底系（gx:altitudeMode で書く）か */
export const isSeaFloor = (m: AltitudeMode): boolean => m === 'clampToSeaFloor' || m === 'relativeToSeaFloor'

/** 地表・海底に貼る（高度を使わない）モードか */
export const isClamp = (m: AltitudeMode): boolean => m === 'clampToGround' || m === 'clampToSeaFloor'

/** 地表（海底）からの高さのモードか */
export const isRelative = (m: AltitudeMode): boolean => m === 'relativeToGround' || m === 'relativeToSeaFloor'

/** 海底系を、対応する地表系に置き換える（海底の標高データが無いため）。地表系はそのまま */
export function toGroundMode(m: AltitudeMode): 'clampToGround' | 'relativeToGround' | 'absolute' {
  return m === 'clampToSeaFloor' ? 'clampToGround' : m === 'relativeToSeaFloor' ? 'relativeToGround' : m
}

/** 保存用のタグ名（海底系は gx:）。clampToGround は、既定値なので、省くかどうかは呼び出し側 */
export const altModeTagName = (m: AltitudeMode): 'gx:altitudeMode' | 'altitudeMode' => (isSeaFloor(m) ? 'gx:altitudeMode' : 'altitudeMode')

/** extrude（地面に接続）が意味を持つモードか（clamp 系以外） */
export const canExtrude = (m: AltitudeMode): boolean => !isClamp(m)

/** tessellate（地表に沿わせる）が意味を持つモードか（clamp 系のみ） */
export const canTessellate = (m: AltitudeMode): boolean => isClamp(m)

/** 地物（目印・パス・ポリゴン）の高度まわりの指定。ダイアログの「高度」タブの値 */
export interface GeomAltitudeSpec {
  altitudeMode: AltitudeMode
  /** 地面に接続（extrude）。clamp 系では常に false */
  extrude: boolean
  /** 地表に沿わせる（tessellate。パス・ポリゴン）。clamp 系以外では常に false */
  tessellate: boolean
}

/** 新規の既定: 地表に固定、tessellate は ON（パス・ポリゴン） */
export const DEFAULT_GEOM_ALTITUDE = (): GeomAltitudeSpec => ({ altitudeMode: 'clampToGround', extrude: false, tessellate: true })

/**
 * モードを切り替える。KML の制約（extrude は clamp 系以外・tessellate は clamp 系のみ）に合わせて、他の 2 つも連動させる:
 * clamp 系にしたら extrude を OFF・tessellate を ON、clamp 系以外にしたら tessellate を OFF（extrude は、そのまま）
 */
export function withAltitudeMode(spec: GeomAltitudeSpec, mode: AltitudeMode): GeomAltitudeSpec {
  if (isClamp(mode)) return { altitudeMode: mode, extrude: false, tessellate: isClamp(spec.altitudeMode) ? spec.tessellate : true }
  return { altitudeMode: mode, extrude: spec.extrude, tessellate: false }
}
