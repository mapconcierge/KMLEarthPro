import { childrenOf, type Feature, type KmlDocument, type Region } from './types'
import type { FeaturePath } from './target'

// Region（LatLonAltBox + Lod）による表示切替の判定。エンジンに依存しない純関数。
// 簡略化: 高度（minAltitude / maxAltitude / altitudeMode）は無視し、地図上の範囲だけで判定する。
// フェード（minFadeExtent / maxFadeExtent）は適用しない。日付変更線をまたぐ範囲（west > east）は扱わない。

/** 現在の表示範囲（度）と、描画領域の大きさ（CSS px）。2D の地図の見え方を基準にする */
export interface RegionView {
  west: number
  south: number
  east: number
  north: number
  widthPx: number
  heightPx: number
  /**
   * 現在のカメラでの画面座標（CSS px。左上が原点）。傾いた視点では、表示範囲（地平線まで広がる）への割り付けでは Region の大きさを測れない
   * （手前を小さく、遠方を大きく見誤る）ので、あれば Region の範囲を実際に画面へ投影して判定する（手前は大きく、遠方は小さくなる）。
   * 投影できない（カメラの後ろ・地平線の向こうなど）ときは null
   */
  project?: (lng: number, lat: number) => [number, number] | null
}

const mercY = (latDeg: number) => {
  const lat = (Math.max(Math.min(latDeg, 85.0511), -85.0511) * Math.PI) / 180
  return Math.log(Math.tan(Math.PI / 4 + lat / 2))
}

/** 範囲が表示範囲と重なるか */
function intersects(b: Region['box'], v: RegionView): boolean {
  return b.west <= v.east && b.east >= v.west && b.south <= v.north && b.north >= v.south
}

/**
 * Region が画面上で占める大きさ（px）。範囲を画面へ投影した矩形の面積の平方根（正方形なら一辺）。
 * 仕様（12-007r2）は Lod を「画面上のピクセルでの計測値」としか定めていない。平方根面積という測り方は
 * Google の KML 資料に基づく解釈。矩形は表示範囲でクリップせず、投影した全体の大きさとする
 */
export function regionPixelSize(box: Region['box'], v: RegionView): number {
  const spanX = v.east - v.west
  const spanY = mercY(v.north) - mercY(v.south)
  if (!(spanX > 0) || !(spanY > 0)) return 0
  const w = ((box.east - box.west) / spanX) * v.widthPx
  const h = ((mercY(box.north) - mercY(box.south)) / spanY) * v.heightPx
  return Math.sqrt(Math.max(w, 0) * Math.max(h, 0))
}

/**
 * 範囲を画面へ投影した四角形の「画面と重なるか」と「大きさ（面積の平方根、px）」。投影できない・不正な値なら null（呼び出し側が従来の計算に戻す）。
 * 四隅の外接矩形で重なりを見る（大きな Region が画面を覆う場合も重なる）。投影の点は、遠方で極端に大きな値になりうるので、範囲を絞って不正値と見なす
 */
export function projectedRegion(box: Region['box'], v: RegionView): { onScreen: boolean; size: number } | null {
  if (!v.project) return null
  const pts = [
    v.project(box.west, box.north),
    v.project(box.east, box.north),
    v.project(box.east, box.south),
    v.project(box.west, box.south),
  ]
  if (pts.some((p) => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 1e7 || Math.abs(p[1]) > 1e7)) return null
  const q = pts as [number, number][]
  let area = 0
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i]
    const [x2, y2] = q[(i + 1) % 4]
    area += x1 * y2 - x2 * y1
  }
  const xs = q.map((p) => p[0])
  const ys = q.map((p) => p[1])
  const onScreen = Math.min(...xs) <= v.widthPx && Math.max(...xs) >= 0 && Math.min(...ys) <= v.heightPx && Math.max(...ys) >= 0
  return { onScreen, size: Math.sqrt(Math.abs(area) / 2) }
}

/**
 * Region が有効か。範囲が表示範囲と重なり、Lod があれば minLodPixels ≤ 大きさ < maxLodPixels
 * （maxLodPixels = -1 は上限なし）。Lod が無ければ、範囲が重なれば有効
 */
export function regionActive(region: Region, v: RegionView): boolean {
  // 画面への投影が使えれば、それで判定する（傾いた視点でも、手前は細かく・遠方は粗くなる）。使えなければ表示範囲への割り付け
  const proj = projectedRegion(region.box, v)
  if (proj ? !proj.onScreen : !intersects(region.box, v)) return false
  const lod = region.lod
  if (!lod) return true
  const size = proj ? proj.size : regionPixelSize(region.box, v)
  if (size < lod.minLodPixels) return false
  return lod.maxLodPixels < 0 || size < lod.maxLodPixels
}

/** 文書に Region が 1 つでもあるか（無ければ表示切替は不要） */
export function hasRegions(doc: KmlDocument): boolean {
  const walk = (f: Feature): boolean => !!f.region || childrenOf(f).some(walk)
  return walk(doc.root)
}

/**
 * 現在の表示で見える Placemark・GroundOverlay・PhotoOverlay の kmlPath（'0/2/1' 形式）の集合。
 * Region は子孫に及ぶ（祖先のどれかの Region が無効なら、その配下は表示しない）。visibility=0 も除く。
 * view が無ければ Region は見ない
 */
export function visiblePlacemarkKeys(doc: KmlDocument, view: RegionView | null): Set<string> {
  const out = new Set<string>()
  const walk = (f: Feature, path: FeaturePath) => {
    if (!f.visibility) return
    if (view && f.region && !regionActive(f.region, view)) return
    if (f.kind === 'Placemark' || f.kind === 'GroundOverlay' || f.kind === 'PhotoOverlay') {
      out.add(path.join('/'))
      return
    }
    childrenOf(f).forEach((c, i) => walk(c, [...path, i]))
  }
  walk(doc.root, [])
  return out
}
