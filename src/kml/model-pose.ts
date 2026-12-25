// <Model> の向き・縮尺・高さ（3 エンジン共通）。規約は docs/model-profile.md。
//
// モデルの軸（KML）: x = 東、y = 北、z = 上。表示用の glTF は +Y が上・+Z が北（したがって +X は西）。
// 回転は roll（y 軸まわり）→ tilt（x 軸まわり）→ heading（z 軸まわり）の順で、正の角は、軸の正の側から原点を見て時計回り。
// heading は北から東へ。tilt・roll の向きは、KML の文章には定めがなく（図のみ）、実機の Google Earth Pro では未確認
import { toGroundMode } from './altitude-mode'
import type { ModelGeom } from './types'

export type Vec3 = [number, number, number]
const rad = (d: number) => (d * Math.PI) / 180

/** 東・北・上の座標のベクトルを、roll → tilt → heading の順に回す */
export function rotateModel([x, y, z]: Vec3, { heading, tilt, roll }: Pick<ModelGeom, 'heading' | 'tilt' | 'roll'>): Vec3 {
  const r = rad(-roll)
  ;[x, z] = [x * Math.cos(r) + z * Math.sin(r), -x * Math.sin(r) + z * Math.cos(r)]
  const t = rad(-tilt)
  ;[y, z] = [y * Math.cos(t) - z * Math.sin(t), y * Math.sin(t) + z * Math.cos(t)]
  const h = rad(-heading)
  ;[x, y] = [x * Math.cos(h) - y * Math.sin(h), x * Math.sin(h) + y * Math.cos(h)]
  return [x, y, z]
}

/** glTF の X・Y・Z の単位ベクトルが、縮尺と回転のあとで向く先（東・北・上）。行列の列として使う */
export function gltfAxesInEnu(g: Pick<ModelGeom, 'heading' | 'tilt' | 'roll' | 'scale'>): [Vec3, Vec3, Vec3] {
  const { x, y, z } = g.scale
  return [rotateModel([-x, 0, 0], g), rotateModel([0, 0, z], g), rotateModel([0, y, 0], g)]
}

export interface ModelHeights {
  /** 楕円体高（Navara・CesiumJS 用） */
  ellipsoid: number
  /** 標高（MapLibre 用。MapLibre の地形はジオイド基準） */
  msl: number
}

/**
 * モデルの原点の高さ。terrain は地表の楕円体高（地形を表示していないとき・取れないときは undefined）、geoid はジオイド高 N。
 * clampToGround は地表、relativeToGround は地表 + altitude、absolute は標高。地形を表示していないときの地表は 0
 */
export function modelHeights(g: ModelGeom, terrainOn: boolean, terrain: number | undefined, geoid: number): ModelHeights {
  const alt = g.coordinates[2]
  const mode = toGroundMode(g.altitudeMode)
  if (!terrainOn) {
    if (mode === 'absolute') return { ellipsoid: alt + geoid, msl: alt }
    const h = mode === 'clampToGround' ? 0 : alt
    return { ellipsoid: h, msl: h }
  }
  const ground = terrain ?? geoid
  const ellipsoid = mode === 'absolute' ? alt + geoid : mode === 'clampToGround' ? ground : ground + alt
  return { ellipsoid, msl: ellipsoid - geoid }
}
