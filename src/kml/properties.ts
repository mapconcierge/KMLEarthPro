import type { KmlEntry } from '../store/kmlStore'
import { findInitialView } from './camera'
import { childrenOf, type AbstractView, type Feature, type KmlDocument } from './types'

/** 「プロパティ/情報を取得」に出す、読み込んだ KML の情報（読み取り専用の部分） */
export interface KmlProperties {
  /** 読み込み元（URL か、ローカルファイル名）と、KMZ（同梱ファイルあり）か */
  source: { kind: 'url'; url: string } | { kind: 'local'; fileName?: string }
  archive: boolean
  /** 同梱ファイルの数（KMZ・フォルダ。KML 単体は 0） */
  bundledFiles: number
  counts: { placemarks: number; folders: number; groundOverlays: number; screenOverlays: number; networkLinks: number }
  /** 文書の視点（LookAt / Camera）。無ければ undefined */
  view?: AbstractView
}

/** 文書内のフィーチャを種類ごとに数える（ルートの Document は含めない） */
export function countFeatures(doc: KmlDocument): KmlProperties['counts'] {
  const counts = { placemarks: 0, folders: 0, groundOverlays: 0, screenOverlays: 0, networkLinks: 0 }
  const visit = (f: Feature) => {
    switch (f.kind) {
      case 'Placemark': counts.placemarks++; break
      case 'GroundOverlay': counts.groundOverlays++; break
      case 'ScreenOverlay': counts.screenOverlays++; break
      case 'NetworkLink': counts.networkLinks++; break
      default: counts.folders++
    }
    for (const c of childrenOf(f)) visit(c)
  }
  for (const c of childrenOf(doc.root)) visit(c)
  return counts
}

export function kmlProperties(entry: KmlEntry): KmlProperties | null {
  if (!entry.doc) return null
  const bundledFiles = Object.keys(entry.files ?? {}).length
  return {
    source: entry.base?.url ? { kind: 'url', url: entry.base.url } : { kind: 'local', fileName: entry.file?.name },
    archive: bundledFiles > 0 || /\.kmz$/i.test(entry.file?.name ?? ''),
    bundledFiles,
    counts: countFeatures(entry.doc),
    view: findInitialView(entry.doc),
  }
}
