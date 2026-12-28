import { useEffect, useMemo, useState } from 'react'
import { DAY, docTimes, formatTime, parseTimeInput, playFrame, timeDomain, zoneOffset, type Interval } from '../kml/time'
import { useEngineStore } from '../store/engineStore'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { inheritedTime } from '../store/shownFeatures'
import { useTimeStore, zoneName, type ZoneMode } from '../store/timeStore'
import './TimeSlider.css'
import { useFloating } from './useFloating'
import { t } from '../i18n'

/** つまみの目盛り数 */
const STEPS = 1000
const TICK_MS = 250
/** 再生で全期間を進む秒数。速さ 0 で 120 秒、100 で 5 秒 */
const passSeconds = (speed: number) => 120 * (5 / 120) ** (speed / 100)

/** 日時の手入力欄。Enter か、欄を離れたときに反映する。Esc で戻す */
function TimeInput({ label, value, side, zone, onCommit }: { label: string; value: number; side: 'start' | 'end'; zone: string; onCommit: (t: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && parseTimeInput(draft, side, zone) === undefined
  const commit = () => {
    if (draft === null) return true
    const t = parseTimeInput(draft, side, zone)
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
      title={t('YYYY-MM-DD HH:mm:ss。年や年月日だけでも入力できます')}
      spellCheck={false}
      value={draft ?? formatTime(value, zone)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit() || setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        else if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

const ZONES: string[] = Intl.supportedValuesOf('timeZone')

const offsetText = (ms: number) => {
  const m = Math.round(Math.abs(ms) / 60_000)
  return `UTC${ms < 0 ? '−' : '+'}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** 「日付と時間のオプション」（時間の表示・アニメーション速度・繰り返し再生） */
function TimeOptions({ below, onClose }: { below: boolean; onClose: () => void }) {
  const { zoneMode, customZone, speed, loop, setOptions } = useTimeStore()
  const radio = (mode: ZoneMode, label: string) => (
    <label>
      <input type="radio" name="time-zone-mode" checked={zoneMode === mode} onChange={() => setOptions({ zoneMode: mode })} />
      {label}
    </label>
  )
  return (
    <div className={`time-options${below ? ' below' : ''}`} role="dialog" aria-label={t('日付と時間のオプション')} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <fieldset>
        <legend>{t('時間の表示')}</legend>
        {radio('utc', t('UTC（協定世界時）'))}
        {radio('local', t('コンピュータ上のタイムゾーン'))}
        {radio('custom', t('特定のタイムゾーン'))}
        <select aria-label={t('タイムゾーン')} value={customZone} disabled={zoneMode !== 'custom'} onChange={(e) => setOptions({ customZone: e.target.value })}>
          {ZONES.map((z) => (
            <option key={z} value={z}>{z}</option>
          ))}
        </select>
      </fieldset>
      <label className="time-options-speed">
        {t('アニメーション速度: 低速')}
        <input type="range" min={0} max={100} value={speed} aria-label={t('アニメーション速度')} onChange={(e) => setOptions({ speed: +e.target.value })} />
        {t('高速')}
      </label>
      <label>
        <input type="checkbox" checked={loop} onChange={(e) => setOptions({ loop: e.target.checked })} />
        {t('繰り返し再生')}
      </label>
      <button type="button" className="time-options-ok" onClick={onClose}>OK</button>
    </div>
  )
}

/** 時刻のある文書があるときに出る、表示する期間のつまみと再生（3 エンジン共通） */
export default function TimeSlider() {
  const entries = useKmlStore((s) => s.entries)
  const range = useTimeStore((s) => s.range)
  const setRange = useTimeStore((s) => s.setRange)
  const applyDomain = useTimeStore((s) => s.applyDomain)
  const zone = useTimeStore(zoneName)
  const [playing, setPlaying] = useState(false)
  const [options, setOptions] = useState(false)
  const cesium = useEngineStore((s) => s.engine === '3d-cesium')
  const floating = useFloating('kmlearthpro.timeSlider')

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

  // 文書の追加・削除・非表示で範囲が変わったら、期間（既定・選んだもの）を合わせる。
  // 時刻のある文書が無くなったら、絞り込みをやめる
  useEffect(() => {
    if (!shown) {
      setPlaying(false)
      setOptions(false)
    }
    applyDomain(shown ? [min, max] : undefined)
  }, [shown, min, max, applyDomain])

  // 再生: 選んでいる幅（全期間なら 1 日か、範囲の 1/10）の窓を、終わりまで動かす。1 回の移動が幅より大きいときは、
  // その間の地物を飛ばさないように、再生中だけ窓を移動の幅まで広げる
  useEffect(() => {
    if (!playing || !shown) return
    const span = max - min
    const current = useTimeStore.getState().range
    const width = current ? current[1] - current[0] : Math.min(span / 10, DAY - 1)
    const stepNow = () => (span * TICK_MS) / (passSeconds(useTimeStore.getState().speed) * 1000)
    let step = stepNow()
    let frame: Interval
    const show = (at: number) => {
      frame = playFrame(at, width, step, [min, max])
      setRange(frame)
    }
    show(current && current[1] < max ? current[0] : min)
    const timer = setInterval(() => {
      let at = frame[0] + step
      if (frame[1] >= max) {
        if (!useTimeStore.getState().loop) return setPlaying(false)
        at = min
      }
      step = stepNow()
      show(at)
    }, TICK_MS)
    return () => {
      clearInterval(timer)
      // 広げた窓を、元の幅に戻す
      const r = useTimeStore.getState().range
      if (r && r[1] - r[0] > width) setRange([Math.max(min, r[1] - width), r[1]])
    }
  }, [playing, shown, min, max, setRange])

  if (!shown) return null

  const span = max - min
  const clamp = (t: number) => Math.min(Math.max(t, min), max)
  const [start, end] = range ? [clamp(range[0]), clamp(range[1])] : [min, max]
  const width = end - start
  const toStep = (t: number) => Math.round(((t - min) / span) * STEPS)
  const fromStep = (v: number) => (v >= STEPS ? max : min + (span * v) / STEPS)
  const select = (a: number, b: number) => setRange(a <= min && b >= max ? null : [a, b])
  // 開始・終了が相手を越えたら、幅を保って窓ごと動かす（狭い窓でも、つまみで移動できる）
  const moveStart = (a: number) => select(a, a > end ? Math.min(a + width, max) : end)
  const moveEnd = (b: number) => select(b < start ? Math.max(b - width, min) : start, b)
  /** 窓の幅だけ、前後の期間へ */
  const shift = (direction: 1 | -1) => {
    const a = Math.min(Math.max(start + direction * (width + 1), min), Math.max(max - width, min))
    select(a, Math.min(a + width, max))
  }

  const grip = (
    <button type="button" className="time-slider-grip" aria-label={t('時間スライダーを移動')} title={t('ドラッグで移動（矢印キーでも）。ダブルクリックで元の位置へ')} {...floating.handleProps}>
      ⠿
    </button>
  )
  const playButton = (
    <button type="button" className="time-slider-play" onClick={() => setPlaying(!playing)} aria-label={playing ? t('一時停止') : t('再生')}>
      {playing ? '❚❚' : '▶'}
    </button>
  )
  const panel = {
    ref: floating.ref,
    style: floating.style,
    onPointerDown: floating.onPointerDown,
    className: `time-slider${cesium ? ' on-cesium' : ''}${floating.minimized ? ' minimized' : ''}`,
    role: 'group',
    'aria-label': t('時間'),
  }

  if (floating.minimized) {
    return (
      <div {...panel}>
        {grip}
        {playButton}
        <output title={t('{0} 〜 {1}', formatTime(start, zone), formatTime(end, zone))}>{formatTime(start, zone).slice(0, -9)}</output>
        <button type="button" aria-label={t('時間スライダーを開く')} title={t('開く')} onClick={() => floating.setMinimized(false)}>▢</button>
      </div>
    )
  }

  return (
    <div {...panel}>
      {options && <TimeOptions below={floating.openBelow} onClose={() => setOptions(false)} />}
      {grip}
      <div className="time-slider-buttons">
        <button type="button" aria-label={t('前の期間')} disabled={!range || playing} onClick={() => shift(-1)}>‹</button>
        {playButton}
        <button type="button" aria-label={t('次の期間')} disabled={!range || playing} onClick={() => shift(1)}>›</button>
      </div>
      <div className="time-slider-body">
        <div className="time-slider-label">
          {/* 範囲外の値は、範囲の端にする。開始と終了が逆になる入力は、幅を保って窓ごと動かす */}
          <TimeInput label={t('開始の日時')} value={start} side="start" zone={zone} onCommit={(t) => moveStart(clamp(t))} />
          <span>{t('〜')}</span>
          <TimeInput label={t('終了の日時')} value={end} side="end" zone={zone} onCommit={(t) => moveEnd(clamp(t))} />
          <span title={zone}>{zone === 'UTC' ? 'UTC' : offsetText(zoneOffset(start, zone))}</span>
        </div>
        <input type="range" min={0} max={STEPS} value={toStep(start)} aria-label={t('開始')} onChange={(e) => moveStart(fromStep(+e.target.value))} />
        <input type="range" min={0} max={STEPS} value={toStep(end)} aria-label={t('終了')} onChange={(e) => moveEnd(fromStep(+e.target.value))} />
      </div>
      <div className="time-slider-buttons">
        <button type="button" className="time-slider-all" disabled={!range} onClick={() => { setPlaying(false); setRange(null) }}>
          {t('全期間')}
        </button>
        <button type="button" aria-label={t('日付と時間のオプション')} aria-expanded={options} onClick={() => setOptions(!options)}>⚙</button>
        <button type="button" aria-label={t('時間スライダーを最小化')} title={t('最小化')} onClick={() => { setOptions(false); floating.setMinimized(true) }}>—</button>
      </div>
    </div>
  )
}
