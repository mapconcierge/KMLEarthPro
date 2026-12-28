import { positionText } from './format'
import { useSettings } from '../store/settingsStore'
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
  counts: { placemarks: number; folders: number; groundOverlays: number; screenOverlays: number; photoOverlays: number; networkLinks: number; tours: number }
  /** 文書の視点（LookAt / Camera）。無ければ undefined */
  view?: AbstractView
}

/** 文書内のフィーチャを種類ごとに数える（ルートの Document は含めない） */
export function countFeatures(doc: KmlDocument): KmlProperties['counts'] {
  const counts = { placemarks: 0, folders: 0, groundOverlays: 0, screenOverlays: 0, photoOverlays: 0, networkLinks: 0, tours: 0 }
  const visit = (f: Feature) => {
    switch (f.kind) {
      case 'Placemark': counts.placemarks++; break
      case 'GroundOverlay': counts.groundOverlays++; break
      case 'ScreenOverlay': counts.screenOverlays++; break
      case 'PhotoOverlay': counts.photoOverlays++; break
      case 'NetworkLink': counts.networkLinks++; break
      case 'Tour': counts.tours++; break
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

const KIND_LABEL: Record<Feature['kind'], string> = {
  Placemark: 'Placemark',
  Folder: 'フォルダ',
  Document: 'ドキュメント',
  NetworkLink: 'ネットワークリンク',
  GroundOverlay: '地図画像（GroundOverlay）',
  ScreenOverlay: '画面オーバーレイ（ScreenOverlay）',
  PhotoOverlay: '写真（PhotoOverlay）',
  Tour: 'ツアー（gx:Tour）',
}

const GEOMETRY_LABEL = { Point: '点', LineString: '線', Polygon: '面', Model: '3Dモデル', MultiGeometry: '複合' } as const

/** ツリーの 1 項目（フォルダ・Placemark・NetworkLink・オーバーレイ）の、プロパティに出す読み取り専用の情報（[見出し, 値] の並び） */
export function featureInfo(f: Feature): [string, string][] {
  const rows: [string, string][] = [['種類', KIND_LABEL[f.kind]]]
  switch (f.kind) {
    case 'Placemark': {
      const g = f.geometry
      if (g) {
        rows.push(['形状', GEOMETRY_LABEL[g.type]])
        const first = g.type === 'Point' || g.type === 'Model' ? g.coordinates : g.type === 'LineString' ? g.coordinates[0] : g.type === 'Polygon' ? g.outer[0] : undefined
        if (first) rows.push(['座標', `${positionText(first[0], first[1], useSettings.getState().coordFormat, 6)}${g.type === 'Point' || g.type === 'Model' ? '' : '（最初の点）'}`])
        if (g.type === 'Model' && g.link?.href) rows.push(['モデル', g.link.href])
      }
      break
    }
    case 'Folder':
    case 'Document': {
      const c = countFeatures({ root: f, styles: {}, styleMaps: {}, warnings: [] })
      rows.push(['内容', `Placemark ${c.placemarks}・フォルダ ${c.folders}・地図画像 ${c.groundOverlays}・画面オーバーレイ ${c.screenOverlays}・写真 ${c.photoOverlays}・ネットワークリンク ${c.networkLinks}・ツアー ${c.tours}`])
      break
    }
    case 'NetworkLink':
      rows.push(['リンク先', f.link?.href ?? '（なし）'])
      break
    case 'GroundOverlay':
    case 'ScreenOverlay':
      rows.push(['画像', f.href ?? '（なし）'])
      break
    case 'Tour':
      rows.push(['内容', `飛行 ${f.items.filter((i) => i.type === 'flyTo').length}・待ち ${f.items.filter((i) => i.type === 'wait').length}・一時停止 ${f.items.filter((i) => i.type === 'pause').length}`])
      break
    case 'PhotoOverlay':
      rows.push(['画像', f.href ?? '（なし）'], ['形状', f.shape ?? 'rectangle'])
      if (f.point) rows.push(['写真の位置', positionText(f.point.coordinates[0], f.point.coordinates[1], useSettings.getState().coordFormat, 6)])
      break
  }
  if (f.view) rows.push(['視点', `${f.view.kind} ${positionText(f.view.longitude, f.view.latitude, useSettings.getState().coordFormat, 5)}`])
  return rows
}
