import { useMemo } from 'react'
import { balloonContent } from '../kml/balloon'
import { featureAtPath } from '../kml/target'
import { useKmlStore } from '../store/kmlStore'
import './Balloon.css'
import { t } from '../i18n'
import { useSettings } from '../store/settingsStore'

/** 選択中のフィーチャの吹き出し（名前・説明・ExtendedData・時刻、または BalloonStyle の text）を地図の上に出す */
export default function Balloon() {
  const sel = useKmlStore((s) => s.selection)
  const entry = useKmlStore((s) => (sel ? s.entries.find((e) => e.id === sel.id) : undefined))
  const language = useSettings((s) => s.language)
  const content = useMemo(() => {
    if (!sel || !entry?.doc) return null
    const f = featureAtPath(entry.doc, sel.path)
    if (!f || f.kind === 'PhotoOverlay') return null // 写真は、ビューアー（PhotoViewer）で見る
    return balloonContent(entry.doc, f)
  }, [sel, entry, language])

  if (!content) return null
  return (
    <aside className="kml-balloon" role="dialog" aria-label={t('Placemark の情報')}>
      <button className="kml-balloon-close" aria-label={t('閉じる')} onClick={() => useKmlStore.getState().select(null)}>
        ×
      </button>
      <div className={`kml-balloon-body ${content.plain ? 'plain' : ''}`} dangerouslySetInnerHTML={{ __html: content.html }} />
    </aside>
  )
}
