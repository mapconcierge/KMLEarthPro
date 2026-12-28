import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import FloatingDialog from './FloatingDialog'
import { t } from '../i18n'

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
      heading={t('KML Earth Pro のバージョン情報')}
      storageKey="kmlearthpro.dialog.about"
      onSubmit={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <dl className="dialog-info">
        <dt>{t('バージョン')}</dt>
        <dd>KML Earth Pro v{__APP_VERSION__}</dd>
        <dt>{t('地図エンジン')}</dt>
        <dd>
          {t('MapLibre GL JS {0}・Navara {1}・CesiumJS {2}', __ENGINE_VERSIONS__.maplibre, __ENGINE_VERSIONS__.navara, __ENGINE_VERSIONS__.cesium)}
        </dd>
        <dt>{t('ライセンス')}</dt>
        <dd>{t('CC0 1.0（コード）')}</dd>
        <dt>{t('ソース')}</dt>
        <dd>
          <a href={REPO} target="_blank" rel="noopener noreferrer">{REPO}</a>
        </dd>
      </dl>
      <div className="dialog-buttons">
        <button type="submit" className="primary" autoFocus>{t('閉じる')}</button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
