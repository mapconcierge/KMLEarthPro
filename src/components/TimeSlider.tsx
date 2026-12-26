import { useEffect, useMemo, useState } from 'react'
import { docTimes, fitRange, formatTime, parseTimeInput, timeDomain, type Interval } from '../kml/time'
import { useEngineStore } from '../store/engineStore'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { inheritedTime } from '../store/shownFeatures'
import { useTimeStore } from '../store/timeStore'
import './TimeSlider.css'

/** つまみの目盛り数 */
const STEPS = 1000
const TICK_MS = 250
/** 再生で、全期間を進むのにかける回数（約 20 秒） */
const PLAY_TICKS = 80

/** 日時の手入力欄。Enter か、欄を離れたときに反映する。Esc で戻す */
function TimeInput({ label, value, side, onCommit }: { label: string; value: number; side: 'start' | 'end'; onCommit: (t: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && parseTimeInput(draft, side) === undefined
  const commit = () => {
    if (draft === null) return true
    const t = parseTimeInput(draft, side)
    if (t === undefined) return false
    setDraft(null)
    onCommit(t)
    return true
  }
  return (
    <input
      type="text"
      className="time-slider-input"
      aria-label={label}
      aria-invalid={invalid}
      title="YYYY-MM-DD HH:mm:ss（UTC）。年や年月日だけでも入力できます"
      spellCheck={false}
      value={draft ?? formatTime(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit() || setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        else if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

/** 時刻のある文書があるときに出る、表示する期間のつまみと再生（3 エンジン共通）。時刻は UTC で表示する */
export default function TimeSlider() {
  const entries = useKmlStore((s) => s.entries)
  const range = useTimeStore((s) => s.range)
  const setRange = useTimeStore((s) => s.setRange)
  const [playing, setPlaying] = useState(false)
  const cesium = useEngineStore((s) => s.engine === '3d-cesium')

  const [min, max] = useMemo(() => {
    const intervals: Interval[] = []
    for (const e of visibleEntries(entries)) {
      if (!e.doc) continue
      intervals.push(...docTimes(e.doc).values())
      const inherited = inheritedTime(entries, e)
      if (inherited) intervals.push(inherited)
    }
    return timeDomain(intervals) ?? [NaN, NaN]
  }, [entries])
  const shown = Number.isFinite(min) && max > min

  // 文書の削除・非表示などで範囲が変わったら、選んでいる期間も合わせる（画面の表示と、絞り込みを食い違わせない）。
  // 時刻のある文書が無くなったら、絞り込みをやめる
  useEffect(() => {
    if (!shown) setPlaying(false)
    const current = useTimeStore.getState().range
    const next = shown ? fitRange(current, [min, max]) : null
    if (next !== current) setRange(next)
  }, [shown, min, max, setRange])

  // 再生: 選んでいる幅（全期間なら 1/10）の窓を、終わりまで動かす
  useEffect(() => {
    if (!playing || !shown) return
    const step = (max - min) / PLAY_TICKS
    const timer = setInterval(() => {
      const [a, b] = useTimeStore.getState().range ?? [min, min + (max - min) / 10]
      const end = Math.min(b + step, max)
      setRange([a + (end - b), end])
      if (end >= max) setPlaying(false)
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [playing, shown, min, max, setRange])

  if (!shown) return null

  const span = max - min
  const clamp = (t: number) => Math.min(Math.max(t, min), max)
  const [start, end] = range ? [clamp(range[0]), clamp(range[1])] : [min, max]
  const toStep = (t: number) => Math.round(((t - min) / span) * STEPS)
  const fromStep = (v: number) => (v >= STEPS ? max : min + (span * v) / STEPS)
  const select = (a: number, b: number) => setRange(a <= min && b >= max ? null : [a, b])

  const play = () => {
    if (playing) return setPlaying(false)
    const width = range ? end - start : span / 10
    if (!range || end >= max) setRange([min, min + width])
    setPlaying(true)
  }

  return (
    <div className={`time-slider${cesium ? ' on-cesium' : ''}`} role="group" aria-label="時間">
      <button type="button" className="time-slider-play" onClick={play} aria-label={playing ? '一時停止' : '再生'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="time-slider-body">
        <div className="time-slider-label">
          {/* 範囲外の値は、範囲の端にする。開始と終了が逆になる入力は、相手を範囲の端へ */}
          <TimeInput label="開始の日時" value={start} side="start" onCommit={(t) => select(clamp(t), clamp(t) > end ? max : end)} />
          <span>〜</span>
          <TimeInput label="終了の日時" value={end} side="end" onCommit={(t) => select(clamp(t) < start ? min : start, clamp(t))} />
          <span>UTC</span>
        </div>
        <input type="range" min={0} max={STEPS} value={toStep(start)} aria-label="開始" onChange={(e) => select(Math.min(fromStep(+e.target.value), end), end)} />
        <input type="range" min={0} max={STEPS} value={toStep(end)} aria-label="終了" onChange={(e) => select(start, Math.max(fromStep(+e.target.value), start))} />
      </div>
      <button type="button" className="time-slider-all" disabled={!range} onClick={() => { setPlaying(false); setRange(null) }}>
        全期間
      </button>
    </div>
  )
}
