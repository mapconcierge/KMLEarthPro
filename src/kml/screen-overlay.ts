import { childrenOf, type Feature, type KmlDocument, type ScreenOverlay, type Units, type Vec2 } from './types'
import type { FeaturePath } from './target'

// ScreenOverlay（画面に固定の画像）の配置の計算。エンジンにも DOM にも依存しない純関数。
// 根拠: OGC KML 2.2（07-147r2）11.7 節・16.20〜16.21 節。
//
// 仕様が決めていない点は、次の仮定を置いている（Google Earth Pro での実際の挙動は未確認。合わなければ、ここだけ直す）:
//  - overlayXY / screenXY / rotationXY / size の「要素そのものが省略されたとき」の既定値は仕様に無い。
//    overlayXY と screenXY は左上（(0,1) fraction）、rotationXY は (0.5, 0.5)、size は元の寸法、rotation は 0 とする
//    （CesiumJS の KmlDataSource が左上を既定にしているのに倣う）。要素はあるが属性が無いときは、vec2Type の既定値（x = y = 1、fraction）
//  - rotationXY は、仕様の文面どおり「画面に対する点」（原点は画面の左下）。画像の中心で回すのが一般的な使い方だが、隅に置いた画像を
//    回すと、画面の中心の周りを回る
//  - 「画面」は、地図の領域（サイドバーを除く）
//  - size の insetPixels は仕様に意味の記載が無いので、（画面の長さ − 値）とする

export interface Dim {
  w: number
  h: number
}

/** CSS に渡す配置。left / top / width / height は画面（地図の領域）の左上を原点とする px。transform-origin は画像の左上を原点とする px */
export interface ScreenLayout {
  left: number
  top: number
  width: number
  height: number
  /** CSS の rotate()（時計回りが正）の度。KML の rotation（反時計回り）の符号を反転したもの */
  cssRotateDeg: number
  originX: number
  originY: number
}

const DEFAULT_UNITS: Units = 'fraction'

/** 値を、長さ length の軸上の位置（始点から）へ。fraction は割合、pixels は px、insetPixels は終点から（右・上から） */
function along(v: number, units: Units | undefined, length: number): number {
  switch (units ?? DEFAULT_UNITS) {
    case 'fraction':
      return v * length
    case 'pixels':
      return v
    case 'insetPixels':
      return length - v
  }
}

/** vec2Type の点を、幅 w・高さ h の領域（左下が原点・y は上向き）上の位置（px）へ。要素が無ければ fallback（仮定の既定値） */
function point(v: Vec2 | undefined, w: number, h: number, fallback: [number, number]): [number, number] {
  if (!v) return [fallback[0] * w, fallback[1] * h]
  // 要素はあるが属性が無いときは、vec2Type の既定値（x = y = 1、fraction）
  return [along(v.x ?? 1, v.xunits, w), along(v.y ?? 1, v.yunits, h)]
}

type Axis = { kind: 'native' } | { kind: 'aspect' } | { kind: 'value'; px: number }

/** size の 1 軸。-1 は元の寸法、0 は縦横比の維持、それ以外は寸法の指定 */
function sizeAxis(v: number | undefined, units: Units | undefined, screenLength: number): Axis {
  const n = v ?? 1
  if (n === -1) return { kind: 'native' }
  if (n === 0) return { kind: 'aspect' }
  return { kind: 'value', px: along(n, units, screenLength) }
}

/** 画像の大きさ（px）。size が無ければ元の寸法 */
export function screenOverlaySize(size: Vec2 | undefined, screen: Dim, native: Dim): Dim {
  if (!size) return { ...native }
  const ax = sizeAxis(size.x, size.xunits, screen.w)
  const ay = sizeAxis(size.y, size.yunits, screen.h)
  const ratio = native.h > 0 ? native.w / native.h : 1 // 幅 / 高さ
  // 0（縦横比の維持）が絡むときは、もう一方の軸から決める。両方 0 なら元の寸法
  if (ax.kind === 'aspect' && ay.kind === 'aspect') return { ...native }
  if (ax.kind === 'aspect') {
    const h = ay.kind === 'value' ? ay.px : native.h
    return { w: h * ratio, h }
  }
  if (ay.kind === 'aspect') {
    const w = ax.kind === 'value' ? ax.px : native.w
    return { w, h: ratio > 0 ? w / ratio : native.h }
  }
  return { w: ax.kind === 'value' ? ax.px : native.w, h: ay.kind === 'value' ? ay.px : native.h }
}

/** 画面（地図の領域）の中での、画像の配置。native は画像の元の寸法 */
export function screenOverlayLayout(o: ScreenOverlay, screen: Dim, native: Dim): ScreenLayout {
  const { w, h } = screenOverlaySize(o.size, screen, native)
  // 画像の点 O を、画面の点 S へ。画像の左下 = S − O（y は上向きの KML の座標）
  const O = point(o.overlayXY, w, h, [0, 1])
  const S = point(o.screenXY, screen.w, screen.h, [0, 1])
  const left = S[0] - O[0]
  const bottom = S[1] - O[1]
  const top = screen.h - bottom - h // CSS は上が原点
  // 回転の中心（画面に対する点）を、画像の左上を原点とする px へ
  const R = point(o.rotationXY, screen.w, screen.h, [0.5, 0.5])
  return {
    left,
    top,
    width: w,
    height: h,
    cssRotateDeg: -(o.rotation ?? 0),
    originX: R[0] - left,
    originY: screen.h - R[1] - top,
  }
}

export interface FoundScreenOverlay {
  /** 文書内の位置 */
  path: FeaturePath
  overlay: ScreenOverlay
  /** 自分と祖先の visibility がすべて 1 か */
  visible: boolean
}

/** 文書中の ScreenOverlay（出現順）。祖先に visibility=0 があれば visible=false */
export function screenOverlays(doc: KmlDocument): FoundScreenOverlay[] {
  const out: FoundScreenOverlay[] = []
  const walk = (f: Feature, path: FeaturePath, visible: boolean) => {
    const v = visible && f.visibility
    if (f.kind === 'ScreenOverlay') out.push({ path, overlay: f, visible: v })
    else childrenOf(f).forEach((c, i) => walk(c, [...path, i], v))
  }
  walk(doc.root, [], true)
  return out
}
