import { create } from 'zustand'
import type { Interval } from '../kml/time'

interface TimeState {
  /** 表示する期間。null は全期間（何も隠さない） */
  range: Interval | null
  setRange: (range: Interval | null) => void
}

export const useTimeStore = create<TimeState>((set) => ({
  range: null,
  setRange: (range) => set({ range }),
}))
