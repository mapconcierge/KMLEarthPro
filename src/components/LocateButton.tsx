import { useEffect, useState } from 'react'
import { useEngineStore } from '../store/engineStore'
import { usePlaceStore } from '../store/placeStore'
import { GEOLOCATION_OPTIONS, locateError, placeFromPosition } from '../store/locate'
import { t } from '../i18n'
import './LocateButton.css'

/** 失敗の知らせを出しておく時間 */
const MESSAGE_MS = 8000

/** 地図の右上の「現在地」。Geolocation API で現在地を 1 回取得して、表示中のエンジンでそこへ飛ぶ */
export default function LocateButton() {
  const engine = useEngineStore((s) => s.engine)
  const ready = usePlaceStore((s) => s.fliers[engine] !== undefined)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), MESSAGE_MS)
    return () => clearTimeout(timer)
  }, [message])

  const locate = () => {
    setMessage(null)
    if (!navigator.geolocation) {
      setMessage(t('このブラウザーは現在地の取得に対応していません'))
      return
    }
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setBusy(false)
        const places = usePlaceStore.getState()
        places.setTouring(false) // 巡回中なら止める（次の都市へ移ってしまうため）
        places.setCurrentId(null)
        // 取得を待つ間にエンジンが切り替わることがあるので、届いた時点のエンジンで飛ぶ
        places.fliers[useEngineStore.getState().engine]?.(placeFromPosition(position.coords))
      },
      (error) => {
        setBusy(false)
        setMessage(locateError(error.code))
      },
      GEOLOCATION_OPTIONS,
    )
  }

  return (
    // MapLibre は右上にズーム・コンパス・Globe の操作があるので、その下に置く
    <div className={engine === '2d-maplibre' ? 'locate locate-below-controls' : 'locate'}>
      {message && (
        <p className="locate-message" role="alert">
          {message}
        </p>
      )}
      <button type="button" className="locate-button" aria-label={t('現在地へ移動')} title={t('現在地へ移動')} aria-busy={busy} disabled={busy || !ready} onClick={locate}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
          <path d="M12 1v4M12 19v4M1 12h4M19 12h4" />
        </svg>
      </button>
    </div>
  )
}
