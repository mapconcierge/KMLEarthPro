import { useKmlTourStore } from '../store/kmlTourStore'
import './TourPlayer.css'
import { useFloating } from './useFloating'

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
      aria-label="ツアー"
    >
      <button type="button" className="tour-player-grip" aria-label="ツアーを移動" title="ドラッグで移動（矢印キーでも）。ダブルクリックで元の位置へ" {...floating.handleProps}>
        ⠿
      </button>
      <button type="button" aria-label={playing ? '一時停止' : '再生'} disabled={status === 'loading'} onClick={playing ? pause : resume}>
        {playing ? '❚❚' : '▶'}
      </button>
      <button type="button" aria-label="停止" title="停止して閉じる" onClick={stop}>■</button>
      {!minimized && (
        <button type="button" className="tour-player-repeat" aria-label="繰り返し再生" aria-pressed={repeat} title={`繰り返し再生: ${repeat ? 'オン' : 'オフ'}`} onClick={toggleRepeat}>
          ↻
        </button>
      )}
      {!minimized && (
        <div className="tour-player-body">
          <span className="tour-player-name" title={tour.name}>{tour.name}</span>
          <progress value={time} max={duration || 1} aria-label="ツアーの進み" />
          {soundError && (
            <span className="tour-player-error" role="status">
              音声を再生できません
            </span>
          )}
        </div>
      )}
      <output title={minimized ? tour.name : undefined}>{status === 'loading' ? '読み込み中…' : `${clock(time)} / ${clock(duration)}`}</output>
      {minimized ? (
        <button type="button" aria-label="ツアーを開く" title="開く" onClick={() => floating.setMinimized(false)}>▢</button>
      ) : (
        <button type="button" aria-label="ツアーを最小化" title="最小化" onClick={() => floating.setMinimized(true)}>—</button>
      )}
    </div>
  )
}
