import type { FeaturePath } from './target'
import type { Feature } from './types'

/** 文書の中の、地物の位置（地物そのもので探す）。無ければ null */
export function pathOf(root: Feature, target: Feature): FeaturePath | null {
  if (root === target) return []
  if (root.kind !== 'Folder' && root.kind !== 'Document') return null
  for (const [i, c] of root.children.entries()) {
    const hit = pathOf(c, target)
    if (hit) return [i, ...hit]
  }
  return null
}
