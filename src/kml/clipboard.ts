import { folderOf, type KmlEntry, type PanelFolder } from '../store/kmlStore'
import type { Clip } from '../store/clipboardStore'
import { referencedFiles } from './doc-edit'
import { buildMergeTree, documentAsFolder, mergeLayers } from './merge'
import { serializeKml } from './serialize'
import { featureAtPath, type FeaturePath } from './target'
import type { Feature, KmlDocument } from './types'

// 「コピー」: 要素（と、その下のすべての要素）を、1 つの Document に包んだ KML ソースにする（メモリのクリップボードへ）。
// 包みの直下の子（パス [0]）が、コピーした要素そのもの。貼り付けは、これを読み直して transplantFeature で持ち込む（entry-actions.ts）

const wrap = (child: Feature, doc: Pick<KmlDocument, 'styles' | 'styleMaps'>): KmlDocument => ({
  root: { kind: 'Document', name: child.name, visibility: true, open: true, children: [child] },
  styles: doc.styles,
  styleMaps: doc.styleMaps,
  warnings: [],
})

function clipOf(child: Feature, doc: Pick<KmlDocument, 'styles' | 'styleMaps'>, files: Record<string, Uint8Array> | undefined, kind: Clip['kind'], name: string): Clip {
  const kml = serializeKml(wrap(child, doc))
  return { kml, files: files && Object.keys(files).length > 0 ? referencedFiles(kml, files) : {}, name, kind }
}

/** ツリーの地物（と子孫）をコピーする */
export function clipFromFeature(entry: KmlEntry, path: FeaturePath): Clip | null {
  const f = entry.doc && featureAtPath(entry.doc, path)
  if (!entry.doc || !f || path.length === 0) return null
  return clipOf(f, entry.doc, entry.files, 'feature', f.name?.trim() || '(名称なし)')
}

/** KML レイヤー（ファイル）全体をコピーする */
export function clipFromLayer(entry: KmlEntry): Clip | null {
  if (!entry.doc) return null
  return clipOf(documentAsFolder(entry.doc.root, entry.name), entry.doc, entry.files, 'layer', entry.name)
}

/** パネルのフォルダ以下のすべてのレイヤーを、1 つにまとめてコピーする（スタイル・同梱パスの衝突は mergeLayers が避ける）。レイヤーが無ければ null */
export function clipFromPanelFolder(folderId: string, name: string, entries: KmlEntry[], folders: PanelFolder[]): Clip | null {
  const tree = buildMergeTree(folderId, name, entries, folders)
  const hasLayer = entries.some((e) => !e.parent && e.status === 'loaded' && e.doc && folderOf(e) === folderId) || folders.some((f) => f.parentId === folderId)
  if (!hasLayer) return null
  const merged = mergeLayers(tree)
  return clipOf(documentAsFolder(merged.doc.root, name), merged.doc, merged.files, 'folder', name)
}
