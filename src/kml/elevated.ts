import { isClamp, toGroundMode } from './altitude-mode'
import { resolveStyle } from './style'
import { childrenOf, type Coord, type Feature, type Geometry, type KmlDocument, type Style } from './types'

/**
 * 高度つきの地物（altitudeMode が clampToGround / clampToSeaFloor 以外の Point・LineString・Polygon）の一覧。
 * MapLibre は高度を使えない（地表に貼る）ので、これを、重ねる層（maplibre-elevated.ts）と fill-extrusion で描く。
 * 海底系は、海底の標高データが無いので、対応する地表系として扱う（toGroundMode）。
 */
export type ElevatedKind = 'point' | 'line' | 'polygon'

export interface ElevatedItem {
  /** 文書内の位置（FeaturePath を '/' で連結。同じ Placemark の MultiGeometry の部品は、同じキー） */
  key: string
  kind: ElevatedKind
  mode: 'relativeToGround' | 'absolute'
  extrude: boolean
  /** 座標（経度・緯度・高度）。Point は [[c]]、LineString は [coords]、Polygon は [外周, ...内側の輪] */
  rings: Coord[][]
  name: string
  style: Style | undefined
}

/** 地面からの高さ（m）。relativeToGround は高度そのまま、absolute は、高度 − 地表の標高（海抜） */
export const heightAboveGround = (mode: ElevatedItem['mode'], altitude: number, terrainMsl: number): number => (mode === 'absolute' ? altitude - terrainMsl : altitude)

/** 文書中の高度つきの地物（visibility=0 の Placemark と、その配下は含めない） */
export function collectElevated(doc: KmlDocument): ElevatedItem[] {
  const out: ElevatedItem[] = []
  const leaves = (g: Geometry): Geometry[] => (g.type === 'MultiGeometry' ? g.geometries.flatMap(leaves) : [g])
  const walk = (f: Feature, path: number[]) => {
    if (!f.visibility) return
    if (f.kind === 'Placemark') {
      if (!f.geometry) return
      const style = resolveStyle(doc, f)
      for (const g of leaves(f.geometry)) {
        if (g.type === 'MultiGeometry' || g.type === 'Model' || isClamp(g.altitudeMode)) continue
        const mode = toGroundMode(g.altitudeMode) as ElevatedItem['mode']
        const base = { key: path.join('/'), mode, extrude: g.extrude, name: f.name ?? '', style }
        if (g.type === 'Point') out.push({ ...base, kind: 'point', rings: [[g.coordinates]] })
        else if (g.type === 'LineString') out.push({ ...base, kind: 'line', rings: [g.coordinates] })
        else out.push({ ...base, kind: 'polygon', rings: [g.outer, ...g.inner] })
      }
    } else {
      childrenOf(f).forEach((c, i) => walk(c, [...path, i]))
    }
  }
  walk(doc.root, [])
  return out
}
