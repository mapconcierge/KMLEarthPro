import { useEffect, useState } from 'react'
import { useEngineStore } from '../store/engineStore'
import { usePlaceStore, type Place } from '../store/placeStore'
import { watchNewerMove } from '../store/pendingFly'
import { placeGround } from '../store/tourVisit'
import { GEOLOCATION_OPTIONS, locateError, placeFromPosition } from '../store/locate'
import { t } from '../i18n'
import './LocateButton.css'

/** 失敗の知らせを出しておく時間 */
const MESSAGE_MS = 8000
/** 現在地の地表の高さを待つ時間。利用者が待っている操作なので、遅い回線も考えて長めにする */
const GROUND_TIMEOUT_MS = 8000
/** 切り替えた直後のエンジンの準備を待つ時間の上限と、確かめる間隔 */
const ENGINE_WAIT_MS = 60_000
const ENGINE_POLL_MS = 200

/**
 * 地表の高さを調べてから飛ぶ（楕円体高 0 m を地面とみなすと、高地ではカメラが地面より下になる）。
 * 待つ間に利用者が別の場所へ移動していたら（isCurrent が false）、飛ばない。飛べないまま時間切れになったら false
 */
async function flyTo(place: Place, isCurrent: () => boolean): Promise<boolean> {
  const deadline = Date.now() + ENGINE_WAIT_MS
  while (Date.now() < deadline) {
    if (!isCurrent()) return true
    const engine = useEngineStore.getState().engine
    // 切り替えた直後のエンジンは、準備ができるまで移動先の登録がない
    if (!usePlaceStore.getState().fliers[engine]) {
      await new Promise((resolve) => setTimeout(resolve, ENGINE_POLL_MS))
      continue
    }
    const { height: ground } = await placeGround(place, engine, GROUND_TIMEOUT_MS)
    // 高さを待つ間にエンジンが切り替わったら、そのエンジンで調べ直す（起伏の強調の基準が違う）
    if (useEngineStore.getState().engine !== engine) continue
    if (!isCurrent()) return true
    const places = usePlaceStore.getState()
    places.setCurrentId(null)
    places.fliers[engine]?.({ ...place, ground })
    return true
  }
  return false
}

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
    usePlaceStore.getState().setTouring(false) // 巡回中なら止める（待つ間や移動のあとに、次の都市へ移ってしまうため）
    const isCurrent = watchNewerMove()
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void flyTo(placeFromPosition(position.coords), isCurrent)
          .then((done) => {
            if (!done) setMessage(t('現在地を取得できませんでした'))
          })
          .finally(() => setBusy(false))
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
