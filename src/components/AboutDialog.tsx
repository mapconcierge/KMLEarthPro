import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import FloatingDialog from './FloatingDialog'

const REPO = 'https://github.com/mapconcierge/KMLEarthPro'

/** 「KML Earth Pro のバージョン情報」 */
export default function AboutDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <FloatingDialog
      className="dialog about-dialog"
      heading="KML Earth Pro のバージョン情報"
      storageKey="kmlearthpro.dialog.about"
      onSubmit={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <dl className="dialog-info">
        <dt>バージョン</dt>
        <dd>KML Earth Pro v{__APP_VERSION__}</dd>
        <dt>地図エンジン</dt>
        <dd>
          MapLibre GL JS {__ENGINE_VERSIONS__.maplibre}・Navara {__ENGINE_VERSIONS__.navara}・CesiumJS {__ENGINE_VERSIONS__.cesium}
        </dd>
        <dt>ライセンス</dt>
        <dd>CC0 1.0（コード）</dd>
        <dt>ソース</dt>
        <dd>
          <a href={REPO} target="_blank" rel="noopener noreferrer">{REPO}</a>
        </dd>
      </dl>
      <div className="dialog-buttons">
        <button type="submit" className="primary" autoFocus>閉じる</button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
