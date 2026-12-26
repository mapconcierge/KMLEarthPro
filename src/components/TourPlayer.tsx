import { useKmlTourStore } from '../store/kmlTourStore'
import './TourPlayer.css'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** KML のツアー（gx:Tour）の操作: 再生・一時停止・停止と、経過時間 */
export default function TourPlayer() {
  const { tour, status, time, duration, pause, resume, stop } = useKmlTourStore()
  if (!tour) return null
  const playing = status === 'playing'
  return (
    <div className="tour-player" role="group" aria-label="ツアー">
      <button type="button" aria-label={playing ? '一時停止' : '再生'} disabled={status === 'loading'} onClick={playing ? pause : resume}>
        {playing ? '❚❚' : '▶'}
      </button>
      <button type="button" aria-label="停止" title="停止して閉じる" onClick={stop}>■</button>
      <div className="tour-player-body">
        <span className="tour-player-name" title={tour.name}>{tour.name}</span>
        <progress value={time} max={duration || 1} aria-label="ツアーの進み" />
      </div>
      <output>{status === 'loading' ? '読み込み中…' : `${clock(time)} / ${clock(duration)}`}</output>
    </div>
  )
}
