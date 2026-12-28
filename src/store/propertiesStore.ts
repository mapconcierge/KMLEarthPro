// 開いているプロパティのダイアログ（右クリックと上部メニューで共通）

import { create } from 'zustand'
import type { FeaturePath } from '../kml/target'

export type PropertiesTarget = { kind: 'folder'; id: string } | { kind: 'layer'; entryId: string } | { kind: 'feature'; entryId: string; path: FeaturePath }

export const useProperties = create<{ target: PropertiesTarget | null; open: (t: PropertiesTarget) => void; close: () => void }>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}))
