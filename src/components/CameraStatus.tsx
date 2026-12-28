import { useEffect, useState } from 'react'
import { geoidHeight, geoidHeightCached } from '../adapters/geoid'
import { currentLookAt } from '../store/cameraLookAt'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { formatLatLng, formatLength } from '../kml/format'
import { useSettings } from '../store/settingsStore'
import { t } from '../i18n'

/** カメラを読む間隔 */
const POLL_MS = 100
/** ジオイド高が取れなかった地点を、取り直すまでの間隔 */
const GEOID_RETRY_MS = 5000

interface Readout {
  /** 緯度・経度（設定の書式。度は「緯度,経度」で、検索欄や地図サービスにそのまま貼れる） */
  latLon: string
  /** 標高（楕円体高 − ジオイド高）。ジオイド高が無ければ「—」 */
  msl: string
  geoid: string
  height: string
  /** 地表を見下ろしていて、LookAt を作れる */
  looking: boolean
}

const EMPTY: Readout = { latLon: '—', msl: '—', geoid: '—', height: '—', looking: false }

/** 画面左下の、カメラの位置（緯度・経度・標高・楕円体高）と LookAt のコピー */
export default function CameraStatus() {
  const engine = useEngineStore((s) => s.engine)
  const [readout, setReadout] = useState<Readout>(EMPTY)
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null)
  const [lookAt, setLookAt] = useState('')
  const format = useSettings((s) => s.coordFormat)
  const units = useSettings((s) => s.units)
  const language = useSettings((s) => s.language)

  useEffect(() => {
    let requestedAt = 0
    let shown = ''
    const read = () => {
      const pose = useCameraStore.getState().access[engine]?.get()
      let next = EMPTY
      if (pose) {
        const n = geoidHeightCached(pose.lng, pose.lat)
        if (n === undefined && Date.now() - requestedAt > GEOID_RETRY_MS) {
          requestedAt = Date.now()
          void geoidHeight(pose.lng, pose.lat).then((v) => {
            if (v !== undefined) requestedAt = 0
          })
        }
        next = {
          latLon: formatLatLng(pose.lat, pose.lng, format),
          msl: n === undefined ? '—' : formatLength(pose.height - n, units),
          geoid: n === undefined ? '—' : formatLength(n, units),
          height: formatLength(pose.height, units),
          looking: pose.pitch < 0,
        }
      }
      // 値が変わったときだけ描き直す
      const key = JSON.stringify(next)
      if (key !== shown) {
        shown = key
        setReadout(next)
      }
    }
    read()
    const timer = setInterval(read, POLL_MS)
    return () => clearInterval(timer)
  }, [engine, format, units, language])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = () => {
    const text = currentLookAt().then((s) => {
      if (!s) throw new Error(t('注視点が求まりません'))
      setLookAt(s)
      return s
    })
    // Safari は、クリックのあとで待ってから writeText すると拒む。中身を後から渡せる ClipboardItem を使う
    const written =
      typeof ClipboardItem === 'undefined'
        ? text.then((s) => navigator.clipboard.writeText(s))
        : navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((s) => new Blob([s], { type: 'text/plain' })) })])
    written.then(
      () => setCopied('ok'),
      (err: unknown) => {
        console.warn('[LookAt] copy failed:', err)
        setCopied('error')
      },
    )
  }

  return (
    <>
      <span className="status-item" data-testid="camera-latlon" title={t('カメラの緯度,経度（WGS84）。値をクリックすると全体を選択します')}>
        {format === 'utm' ? 'UTM' : format === 'mgrs' ? 'MGRS' : 'Lat,Lon(°)'}: <span className="status-value">{readout.latLon}</span>
      </span>
      <span className="status-item" data-testid="camera-msl" title={t('カメラの標高（ジオイド基準）= 楕円体高 − ジオイド高 N')}>
        {t('標高: {0}（EGM2008 N={1}）', readout.msl, readout.geoid)}
      </span>
      <span className="status-item" data-testid="camera-height" title={t('カメラの楕円体高（WGS84）')}>{t('楕円体高: {0}', readout.height)}</span>
      <button
        type="button"
        className="status-copy"
        onClick={copy}
        disabled={!readout.looking}
        title={lookAt || t('画面の中心を注視点にした KML の LookAt をコピー')}
      >
        {copied === 'ok' ? t('コピーしました') : copied === 'error' ? t('コピーできません') : t('LookAt コピー')}
      </button>
    </>
  )
}
