import type { FeaturePath } from '../kml/target'
import { childrenOf, type Feature, type KmlDocument } from '../kml/types'

export interface LocalHit {
  path: FeaturePath
  name: string
  kind: Feature['kind']
}

export const MAX_LOCAL_HITS = 20

/**
 * 文書中のフィーチャ（Placemark / Folder / NetworkLink）の名前を、大文字小文字を区別せず部分一致で探す。
 * 文書自体（ルート）と、位置を持たない ScreenOverlay は含めない（PhotoOverlay は位置を持つので含める）。先に見つかった順に MAX_LOCAL_HITS 件まで
 */
export function searchDocument(doc: KmlDocument, query: string): LocalHit[] {
  const q = query.normalize('NFKC').trim().toLowerCase()
  const hits: LocalHit[] = []
  if (!q) return hits
  const walk = (f: Feature, path: FeaturePath) => {
    childrenOf(f).forEach((c, i) => {
      if (hits.length >= MAX_LOCAL_HITS) return
      const p = [...path, i]
      // ScreenOverlay は画面に固定で、地理的な位置が無い（選んでも飛べない）ので、結果に出さない
      if (c.kind !== 'ScreenOverlay' && c.name?.normalize('NFKC').toLowerCase().includes(q)) hits.push({ path: p, name: c.name, kind: c.kind })
      walk(c, p)
    })
  }
  walk(doc.root, [])
  return hits
}
