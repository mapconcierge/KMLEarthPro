import { create } from 'zustand'
import type { FeaturePath } from '../kml/target'
import type { TourEntry } from '../kml/tour-edit'
import type { Folder, Tour } from '../kml/types'

/** ツアーの下書き（「追加 ▸ ツアー」と、既存のツアーの編集）。OK までは文書に入れない */
export type TourTarget =
  /** KML レイヤー（entryId）の folderPath のフォルダの末尾へ。folder は、開いたときのフォルダ */
  | { kind: 'doc'; entryId: string; lineage: string; folderPath: FeaturePath; folder: Folder }
  /** パネルのフォルダの末尾へ（新しい KML レイヤーとして） */
  | { kind: 'panel'; folderId: string }
  /** 既存のツアーの編集。original は、開いたときの地物（OK のとき、これを探して置き換える） */
  | { kind: 'edit'; entryId: string; lineage: string; original: Tour }

export interface TourDraft {
  /** 下書きごとの番号（開き直したとき、ダイアログの状態を作り直す） */
  id: number
  target: TourTarget
  tag: Tour['tag']
  name: string
  description: string
  entries: TourEntry[]
  /** この下書きで選んだ音声ファイル（KMZ に同梱する）。パス → 中身 */
  files: Record<string, Uint8Array>
  /** パス → Blob URL */
  resources: Record<string, string>
}

interface State {
  draft: TourDraft | null
  start: (draft: Omit<TourDraft, 'id' | 'files' | 'resources'>) => void
  patch: (p: Partial<Pick<TourDraft, 'name' | 'description' | 'entries' | 'files' | 'resources'>>) => void
  /** 下書きを閉じる。keepResources は、反映して Blob URL を文書に渡したとき */
  cancel: (keepResources?: boolean) => void
}

let seq = 0

const release = (draft: TourDraft | null) => Object.values(draft?.resources ?? {}).forEach((u) => URL.revokeObjectURL(u))

export const useTourDraft = create<State>((set, get) => ({
  draft: null,
  start: (draft) => {
    release(get().draft)
    set({ draft: { ...draft, id: ++seq, files: {}, resources: {} } })
  },
  patch: (p) => set((s) => (s.draft ? { draft: { ...s.draft, ...p } } : s)),
  cancel: (keepResources) => {
    if (!keepResources) release(get().draft)
    set({ draft: null })
  },
}))
