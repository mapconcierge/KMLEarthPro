import { googleIconHotSpot, isGoogleIcon } from './google-icons'
import type { AltitudeMode, HotSpot, KmlColor, Placemark, Style } from './types'

// 目印（Placemark）のスタイル。Google Earth Pro の「プレイスマーク」ダイアログ（スタイル・色タブ）に合わせる:
// 既定は黄色のピン（ylw-pushpin）、アイコンの拡大 1.1、ラベルは白・拡大 1。アイコンは白を基調にした画像に、IconStyle の color を乗算して色を変える
// （Google Earth Pro の白いアイコン＋色と同じ方式）。プリセットの画像は、外部サイトに依存しないよう Canvas で描いて data: URI にする。

export const DEFAULT_NAME = '無題 - 目印'

export interface PlacemarkStyleSpec {
  /** アイコンの画像（http(s)・data URI・KMZ 内の相対パス）。プリセットは data: URI */
  iconHref: string
  iconColor: string
  iconOpacity: number
  iconScale: number
  labelColor: string
  labelOpacity: number
  labelScale: number
}

export interface IconPreset {
  id: string
  label: string
  /** 画像上の座標に合わせる点（左・下からの割合） */
  hotSpot: { x: number; y: number }
}

/** アイコンのプリセット（先頭が既定のピン）。画像は presetHref(id) */
export const ICON_PRESETS: IconPreset[] = [
  { id: 'pushpin', label: 'ピン', hotSpot: { x: 20 / 64, y: 2 / 64 } },
  { id: 'marker', label: 'マーカー', hotSpot: { x: 0.5, y: 0 } },
  { id: 'circle', label: '丸', hotSpot: { x: 0.5, y: 0.5 } },
  { id: 'square', label: '四角', hotSpot: { x: 0.5, y: 0.5 } },
  { id: 'diamond', label: 'ひし形', hotSpot: { x: 0.5, y: 0.5 } },
  { id: 'triangle', label: '三角', hotSpot: { x: 0.5, y: 0.5 } },
  { id: 'star', label: '星', hotSpot: { x: 0.5, y: 0.5 } },
  { id: 'cross', label: '十字', hotSpot: { x: 0.5, y: 0.5 } },
]

const SIZE = 64

/** プリセットの形を、64×64 の Canvas に白で描く（縁は濃い灰色。色は乗算で変わるので、白＋濃い縁にする） */
function drawPreset(id: string, g: CanvasRenderingContext2D): void {
  g.fillStyle = '#ffffff'
  g.strokeStyle = '#3a3a3a'
  g.lineWidth = 3
  g.lineJoin = 'round'
  g.lineCap = 'round'
  const path = (pts: [number, number][]) => {
    g.beginPath()
    pts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)))
    g.closePath()
  }
  switch (id) {
    case 'pushpin': {
      // 左下に針の先、右上に頭（Google Earth Pro の ylw-pushpin に似せる）
      g.beginPath()
      g.moveTo(20, 62)
      g.lineTo(37, 36)
      g.stroke()
      g.beginPath()
      g.arc(44, 22, 15, 0, Math.PI * 2)
      g.fill()
      g.stroke()
      g.beginPath()
      g.arc(40, 18, 4, 0, Math.PI * 2)
      g.fillStyle = 'rgba(0,0,0,0.12)'
      g.fill()
      break
    }
    case 'marker': {
      g.beginPath()
      g.moveTo(32, 62)
      g.bezierCurveTo(14, 38, 12, 30, 12, 24)
      g.arc(32, 24, 20, Math.PI, 0)
      g.bezierCurveTo(52, 30, 50, 38, 32, 62)
      g.closePath()
      g.fill()
      g.stroke()
      g.beginPath()
      g.arc(32, 24, 7, 0, Math.PI * 2)
      g.fillStyle = 'rgba(0,0,0,0.18)'
      g.fill()
      break
    }
    case 'circle':
      g.beginPath()
      g.arc(32, 32, 24, 0, Math.PI * 2)
      g.fill()
      g.stroke()
      break
    case 'square':
      path([[10, 10], [54, 10], [54, 54], [10, 54]])
      g.fill()
      g.stroke()
      break
    case 'diamond':
      path([[32, 6], [58, 32], [32, 58], [6, 32]])
      g.fill()
      g.stroke()
      break
    case 'triangle':
      path([[32, 8], [58, 54], [6, 54]])
      g.fill()
      g.stroke()
      break
    case 'star': {
      const pts: [number, number][] = []
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 26 : 11
        const a = -Math.PI / 2 + (i * Math.PI) / 5
        pts.push([32 + r * Math.cos(a), 33 + r * Math.sin(a)])
      }
      path(pts)
      g.fill()
      g.stroke()
      break
    }
    case 'cross':
      path([[24, 8], [40, 8], [40, 24], [56, 24], [56, 40], [40, 40], [40, 56], [24, 56], [24, 40], [8, 40], [8, 24], [24, 24]])
      g.fill()
      g.stroke()
      break
  }
}

const hrefCache = new Map<string, string>()

/** プリセットの画像（data: URI の PNG）。Canvas が使えない環境（テスト）では、1×1 の透明な PNG */
export function presetHref(id: string): string {
  let href = hrefCache.get(id)
  if (!href) {
    const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
    const g = canvas?.getContext('2d') ?? null
    if (canvas && g) {
      canvas.width = canvas.height = SIZE
      drawPreset(id, g)
      href = canvas.toDataURL('image/png')
    } else {
      href = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    }
    hrefCache.set(id, href)
  }
  return href
}

/** href がどのプリセットか（無ければ undefined）。プリセットの画像は同じ data: URI になる */
export function presetIdOf(href: string | undefined): string | undefined {
  return href ? ICON_PRESETS.find((p) => presetHref(p.id) === href)?.id : undefined
}

export const DEFAULT_STYLE_SPEC = (): PlacemarkStyleSpec => ({
  iconHref: presetHref('pushpin'),
  iconColor: '#ffff00',
  iconOpacity: 1,
  iconScale: 1.1,
  labelColor: '#ffffff',
  labelOpacity: 1,
  labelScale: 1,
})

/** アイコンのホットスポット: プリセットなら、その形の先端。Google 互換なら、Google Earth の設定。それ以外（任意の画像）は、画像の中心（KML の既定）＝ undefined */
export function iconHotSpot(href: string): HotSpot | undefined {
  if (isGoogleIcon(href)) return googleIconHotSpot(href)
  const preset = ICON_PRESETS.find((p) => presetHref(p.id) === href)
  return preset ? { x: preset.hotSpot.x, y: preset.hotSpot.y, xunits: 'fraction', yunits: 'fraction' } : undefined
}

const color = (hex: string, opacity: number): KmlColor => ({ hex: hex.toLowerCase(), opacity })

/** スタイルの設定値から、Placemark のインライン Style を作る */
export function styleFromSpec(spec: PlacemarkStyleSpec): Style {
  const hotSpot = iconHotSpot(spec.iconHref)
  return {
    icon: { href: spec.iconHref, scale: spec.iconScale, color: color(spec.iconColor, spec.iconOpacity), ...(hotSpot ? { hotSpot } : {}) },
    label: { scale: spec.labelScale, color: color(spec.labelColor, spec.labelOpacity) },
  }
}

/** Placemark のインライン Style から、設定値を読む（無い項目は既定。スタイルが無い Placemark は null） */
export function specFromStyle(style: Style | undefined): PlacemarkStyleSpec | null {
  if (!style || (!style.icon && !style.label)) return null
  const d = DEFAULT_STYLE_SPEC()
  return {
    iconHref: style.icon?.href ?? d.iconHref,
    iconColor: style.icon?.color?.hex ?? '#ffffff',
    iconOpacity: style.icon?.color?.opacity ?? 1,
    iconScale: style.icon?.scale ?? 1,
    labelColor: style.label?.color?.hex ?? '#ffffff',
    labelOpacity: style.label?.color?.opacity ?? 1,
    labelScale: style.label?.scale ?? 1,
  }
}

/** 経度・緯度の入力（文字列）を数値にする。数値でない・範囲外なら null */
export function parseCoordinate(text: string, kind: 'lng' | 'lat'): number | null {
  const t = text.trim()
  if (!/^[-+]?\d+(\.\d*)?$|^[-+]?\.\d+$/.test(t)) return null
  const n = Number(t)
  const max = kind === 'lng' ? 180 : 90
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null
}

/** 経緯度を、入力欄に出す文字列にする（小数 6 桁。約 0.1 m） */
export const formatCoordinate = (n: number): string => String(Math.round(n * 1e6) / 1e6)

/** 新しい目印（Point）。座標は [経度, 緯度, 高度]。高度の指定（altitude）が無ければ、地面に貼る（clampToGround・0 m） */
export function newPlacemark(
  name: string,
  description: string,
  lng: number,
  lat: number,
  spec: PlacemarkStyleSpec,
  alt: { altitudeMode: AltitudeMode; extrude: boolean; altitude: number } = { altitudeMode: 'clampToGround', extrude: false, altitude: 0 },
): Placemark {
  return {
    kind: 'Placemark',
    name,
    description: description.trim() ? description : undefined,
    visibility: true,
    open: false,
    style: styleFromSpec(spec),
    geometry: { type: 'Point', coordinates: [lng, lat, alt.altitude], altitudeMode: alt.altitudeMode, extrude: alt.extrude },
  }
}
