import { create } from 'zustand'
import { resolveRange, type Interval, type TimeSelection } from '../kml/time'

/** 時間の表示: UTC・コンピュータのタイムゾーン・指定のタイムゾーン */
export type ZoneMode = 'utc' | 'local' | 'custom'

interface TimeState {
  /** いま絞り込んでいる期間。null は全期間（何も隠さない） */
  range: Interval | null
  selected: TimeSelection
  zoneMode: ZoneMode
  customZone: string
  /** 再生の速さ 0（低速）〜 100（高速） */
  speed: number
  loop: boolean
  /** 利用者が期間を選ぶ（null は全期間） */
  setRange: (range: Interval | null) => void
  /** データの時刻の範囲が変わった（無くなったら undefined）。選んだ期間・既定の期間を合わせる */
  applyDomain: (domain: Interval | undefined) => void
  setOptions: (options: Partial<Pick<TimeState, 'zoneMode' | 'customZone' | 'speed' | 'loop'>>) => void
}

const same = (a: Interval | null, b: Interval | null) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1])

export const useTimeStore = create<TimeState>((set) => ({
  range: null,
  selected: { mode: 'default' },
  zoneMode: 'utc',
  customZone: 'Asia/Tokyo',
  speed: 55,
  loop: false,
  setRange: (range) => set((s) => ({ selected: { mode: 'user', range }, range: same(s.range, range) ? s.range : range })),
  applyDomain: (domain) =>
    set((s) => {
      if (!domain) return { selected: { mode: 'default' }, range: null }
      const range = resolveRange(s.selected, domain)
      return same(s.range, range) ? {} : { range }
    }),
  setOptions: (options) => set(options),
}))

/** 表示に使うタイムゾーン（IANA 名か 'UTC'） */
export const zoneName = (s: Pick<TimeState, 'zoneMode' | 'customZone'>): string =>
  s.zoneMode === 'utc' ? 'UTC' : s.zoneMode === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : s.customZone
