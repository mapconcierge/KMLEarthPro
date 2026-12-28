import { useKmlTourStore } from '../store/kmlTourStore'
import './TourPlayer.css'
import { useFloating } from './useFloating'
import { t } from '../i18n'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** KML のツアー（gx:Tour）の操作: 再生・一時停止・停止と、経過時間。時間スライダーと同じく、移動と最小化ができる */
export default function TourPlayer() {
  const { tour, status, time, duration, soundError, repeat, toggleRepeat, pause, resume, stop } = useKmlTourStore()
  const floating = useFloating('kmlearthpro.tourPlayer')
  if (!tour) return null
  const playing = status === 'playing'
  const minimized = floating.minimized
  return (
    <div
      ref={floating.ref}
      style={floating.style}
      onPointerDown={floating.onPointerDown}
      className={`tour-player${minimized ? ' minimized' : ''}`}
      role="group"
      aria-label={t('ツアー')}
    >
      <button type="button" className="tour-player-grip" aria-label={t('ツアーを移動')} title={t('ドラッグで移動（矢印キーでも）。ダブルクリックで元の位置へ')} {...floating.handleProps}>
        ⠿
      </button>
      <button type="button" aria-label={playing ? t('一時停止') : t('再生')} disabled={status === 'loading'} onClick={playing ? pause : resume}>
        {playing ? '❚❚' : '▶'}
      </button>
      <button type="button" aria-label={t('停止')} title={t('停止して閉じる')} onClick={stop}>■</button>
      {!minimized && (
        <button type="button" className="tour-player-repeat" aria-label={t('繰り返し再生')} aria-pressed={repeat} title={t('繰り返し再生: {0}', repeat ? t('オン') : t('オフ'))} onClick={toggleRepeat}>
          ↻
        </button>
      )}
      {!minimized && (
        <div className="tour-player-body">
          <span className="tour-player-name" title={tour.name}>{tour.name}</span>
          <progress value={time} max={duration || 1} aria-label={t('ツアーの進み')} />
          {soundError && (
            <span className="tour-player-error" role="status">
              {t('音声を再生できません')}
            </span>
          )}
        </div>
      )}
      <output title={minimized ? tour.name : undefined}>{status === 'loading' ? t('読み込み中…') : `${clock(time)} / ${clock(duration)}`}</output>
      {minimized ? (
        <button type="button" aria-label={t('ツアーを開く')} title={t('開く')} onClick={() => floating.setMinimized(false)}>▢</button>
      ) : (
        <button type="button" aria-label={t('ツアーを最小化')} title={t('最小化')} onClick={() => floating.setMinimized(true)}>—</button>
      )}
    </div>
  )
}
