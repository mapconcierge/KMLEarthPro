import { childrenOf, type Feature, type GroundOverlay, type KmlDocument, type Region } from './types'
import type { Bounds, FeaturePath } from './target'

// GroundOverlay（地図画像）を地表へ貼るための幾何。エンジンに依存しない純関数。座標は WGS84（EPSG:4326）の度。

/** 地図画像の 4 隅（経度, 緯度）。左上・右上・右下・左下の順（画像の上辺が北のとき。MapLibre の image ソースと同じ順） */
export type Corners = [[number, number], [number, number], [number, number], [number, number]]

/**
 * 画像の 4 隅。LatLonBox は中心まわりに rotation（反時計回り・度）だけ回す。
 * 経度 1° の長さは緯度で変わるので、中心緯度の cos(lat) で等方な座標に直して回してから経緯度へ戻す
 * （度のまま回すと、高緯度で画像が平行四辺形にゆがむ）。
 * gx:LatLonQuad は左下・右下・右上・左上の順で与えられるので、並べ替えるだけ。範囲が無ければ undefined
 */
export function overlayCorners(o: GroundOverlay): Corners | undefined {
  if (o.quad) {
    const [ll, lr, ur, ul] = o.quad
    return [
      [ul[0], ul[1]],
      [ur[0], ur[1]],
      [lr[0], lr[1]],
      [ll[0], ll[1]],
    ]
  }
  const b = o.box
  if (!b) return undefined
  // 回転なしは範囲の値をそのまま（三角関数の端数を混ぜない）
  if (!b.rotation) return [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south]]
  const cx = (b.east + b.west) / 2
  const cy = (b.north + b.south) / 2
  const k = Math.cos((cy * Math.PI) / 180)
  const hw = ((b.east - b.west) / 2) * k // 等方な座標での半幅・半高
  const hh = (b.north - b.south) / 2
  const t = ((b.rotation ?? 0) * Math.PI) / 180
  const cos = Math.cos(t)
  const sin = Math.sin(t)
  const at = (x: number, y: number): [number, number] => [cx + (x * cos - y * sin) / k, cy + (x * sin + y * cos)]
  return [at(-hw, hh), at(hw, hh), at(hw, -hh), at(-hw, -hh)]
}

/** 画像が占める範囲 [west, south, east, north]。範囲が無ければ undefined */
export function overlayBounds(o: GroundOverlay): Bounds | undefined {
  const c = overlayCorners(o)
  if (!c) return undefined
  const xs = c.map((p) => p[0])
  const ys = c.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export interface FoundOverlay {
  /** 文書内の位置（FeaturePath） */
  path: FeaturePath
  overlay: GroundOverlay
  /** 自分と祖先の visibility がすべて 1 か（Region は含めない。regionVisibleKeys が別に判定する） */
  visible: boolean
  /** 自分と祖先（文書・フォルダ）の Region。すべてが有効なときだけ見える（Region は子孫に及ぶ） */
  regions: Region[]
}

/** 文書中の GroundOverlay（出現順）。祖先に visibility=0 があれば visible=false */
export function groundOverlays(doc: KmlDocument): FoundOverlay[] {
  const out: FoundOverlay[] = []
  const walk = (f: Feature, path: FeaturePath, visible: boolean, regions: Region[]) => {
    const v = visible && f.visibility
    const rs = f.region ? [...regions, f.region] : regions
    if (f.kind === 'GroundOverlay') out.push({ path, overlay: f, visible: v, regions: rs })
    else childrenOf(f).forEach((c, i) => walk(c, [...path, i], v, rs))
  }
  walk(doc.root, [], true, [])
  return out
}
