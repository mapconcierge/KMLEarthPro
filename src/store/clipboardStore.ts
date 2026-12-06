import { create } from 'zustand'

/**
 * アプリ内のクリップボード（メモリ）。コピーした要素（と、その下にぶら下がるすべての要素）を、KML のソースとして持つ。
 * OS のクリップボードには書かない・読まない（手元のクリップボードを勝手に触らないため）
 */
export interface Clip {
  /** コピーした要素を 1 つの Document に包んだ KML ソース。包みの直下の子（パス [0]）が、コピーした要素そのもの。スタイルも入る */
  kml: string
  /** KMZ の同梱ファイル（コピーした要素が参照するもの。KML のソースだけでは、相対パスの画像が失われるため一緒に持つ） */
  files: Record<string, Uint8Array>
  /** コピーした要素の名前（貼り付けで、新しいレイヤーやフォルダの名前になる） */
  name: string
  kind: 'feature' | 'layer' | 'folder'
}

interface ClipboardState {
  clip: Clip | null
  setClip: (clip: Clip | null) => void
}

export const useClipboard = create<ClipboardState>((set) => ({
  clip: null,
  setClip: (clip) => set({ clip }),
}))

/** コピー: 作れたときだけ、クリップボードを置き換える（作れなかったとき、前のコピーを消さない） */
export function copyToClipboard(clip: Clip | null): void {
  if (clip) useClipboard.getState().setClip(clip)
}
