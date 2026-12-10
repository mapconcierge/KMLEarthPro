import { looksGeographic, toLngLatFn } from './crs'
import type { Quad } from './georef'
import { geomFromQuad, type OverlayGeom } from './image-overlay'
import { pixelSizes, worldFileCorners, type WorldParams } from './worldfile'

/**
 * 座標情報（ワールドファイル・GeoTIFF）から、画像の範囲を決める。
 * 座標系（crs）が決まらないうちは、位置を決めない（誤った座標系で、遠くに置かないため）。
 */
export interface Georef {
  source: 'worldfile' | 'geotiff'
  /** 出どころのファイル名（表示用） */
  fileName: string
  params: WorldParams
  /** 内蔵の座標系の EPSG。未定（利用者が選ぶ）は null */
  crs: number | null
  /** 画像の寸法（px）。ワールドファイルの画素は、この画像のもの */
  width: number
  height: number
  /** 利用者に伝えたいこと（内蔵に無い座標系など） */
  note?: string
}

/** 座標系が分からないときの既定: 値が度に見えるなら 4326、投影座標らしければ null（利用者に選ばせる） */
export function defaultCrs(params: WorldParams, width: number, height: number): number | null {
  const corners = worldFileCorners(params, width, height)
  const [sx, sy] = pixelSizes(params)
  return looksGeographic(corners, [sx, sy]) ? 4326 : null
}

/**
 * 画像の 4 隅の経緯度（左下・右下・右上・左上）から、範囲（長方形に収まれば box、そうでなければ quad）。
 * 座標系が未定・内蔵に無い・範囲外の値のときは null
 */
export async function georefGeom(g: Georef): Promise<OverlayGeom | null> {
  const conv = await toLngLatFn(g.crs)
  if (!conv) return null
  const [tl, tr, br, bl] = worldFileCorners(g.params, g.width, g.height).map(([x, y]) => conv(x, y))
  const quad: Quad = [bl, br, tr, tl]
  const ok = quad.every(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 85.06)
  return ok ? geomFromQuad(quad) : null
}
