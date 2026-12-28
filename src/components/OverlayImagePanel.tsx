import { useEffect, useRef, useState } from 'react'
import { useOverlayDraft } from '../store/overlayDraftStore'
import { t } from '../i18n'

/** パネルの大きさ（CSS の .overlay-image-panel と合わせる） */
const VIEW_W = 380
const VIEW_H = 300

/**
 * コントロールポイント用の画像ビュー（地図の左上）。画像を表示し、クリックで、画像上の点（画素）を打つ。
 * 画像上の点を打ったあと、地図をクリックして、対応する地図上の点を決める（OverlayDraftLayer）。
 * 拡大・縮小（ホイール・ボタン）とドラッグでの移動ができる（細かい点を打つため）。ピンはドラッグで微調整・右クリックで削除
 */
export default function OverlayImagePanel() {
  const draft = useOverlayDraft((s) => s.draft)
  const viewRef = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [view, setView] = useState({ scale: 1, tx: 0, ty: 0 })
  const imgUrl = draft?.image?.url
  const W = draft?.image?.width || natural?.w || 0
  const H = draft?.image?.height || natural?.h || 0

  /** 画像全体が収まる倍率・位置 */
  const fit = (w = W, h = H) => {
    if (!w || !h) return
    const scale = Math.min(VIEW_W / w, VIEW_H / h)
    setView({ scale, tx: (VIEW_W - w * scale) / 2, ty: (VIEW_H - h * scale) / 2 })
  }
  useEffect(() => {
    setNatural(null)
  }, [imgUrl])
  useEffect(() => {
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imgUrl, W, H])

  // ホイールで、カーソルを中心に拡大・縮小（ページのスクロールにしない。passive: false が要る）
  useEffect(() => {
    const el = viewRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const cx = e.clientX - r.left
      const cy = e.clientY - r.top
      setView((v) => {
        const scale = Math.min(Math.max(v.scale * Math.exp(-e.deltaY * 0.0015), 0.02), 40)
        const k = scale / v.scale
        return { scale, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [draft?.mode])

  const zoomBy = (f: number) =>
    setView((v) => {
      const scale = Math.min(Math.max(v.scale * f, 0.02), 40)
      const k = scale / v.scale
      const cx = VIEW_W / 2
      const cy = VIEW_H / 2
      return { scale, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k }
    })

  // 空き地のドラッグ = 画像の移動、ほとんど動かさずに離す = 画像上の点を打つ
  const pan = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null)
  const pinDrag = useRef<{ index: number } | null>(null)

  const toImage = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = viewRef.current!.getBoundingClientRect()
    return [(e.clientX - r.left - view.tx) / view.scale, (e.clientY - r.top - view.ty) / view.scale]
  }

  if (!draft?.image) return null
  const complete = draft.gcps.filter((g) => g.lng !== undefined).length
  return (
    <div className="overlay-image-panel" data-testid="overlay-image-panel" role="group" aria-label={t('画像（コントロールポイント）')}>
      <div className="oip-head">
        <span>{t('画像上の点を打ち、地図上の対応する点をクリック（{0} 組）', complete)}</span>
        <span className="oip-zoom">
          <button type="button" aria-label={t('画像を拡大')} onClick={() => zoomBy(1.5)}>＋</button>
          <button type="button" aria-label={t('画像を縮小')} onClick={() => zoomBy(1 / 1.5)}>－</button>
          <button type="button" aria-label={t('画像全体を表示')} onClick={() => fit()}>{t('全体')}</button>
        </span>
      </div>
      <div
        ref={viewRef}
        className="oip-view"
        data-testid="overlay-image-view"
        style={{ width: VIEW_W, height: VIEW_H }}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest('.oip-pin')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          pan.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false }
        }}
        onPointerMove={(e) => {
          const p = pan.current
          if (!p) return
          if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) p.moved = true
          if (p.moved) setView((v) => ({ ...v, tx: p.tx + e.clientX - p.x, ty: p.ty + e.clientY - p.y }))
        }}
        onPointerUp={(e) => {
          const p = pan.current
          pan.current = null
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
          if (!p || p.moved) return
          const [u, v] = toImage(e)
          if (u >= 0 && v >= 0 && u <= W && v <= H) useOverlayDraft.getState().addImagePoint(u, v)
        }}
      >
        <img
          className="oip-img"
          src={draft.image.url}
          alt=""
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={{ left: view.tx, top: view.ty, width: W * view.scale, height: H * view.scale }}
        />
        {draft.gcps.map((g, i) => (
          <div
            key={i}
            className={`oip-pin${g.lng === undefined ? ' pending' : ''}`}
            data-testid="overlay-image-pin"
            style={{ left: view.tx + g.u * view.scale, top: view.ty + g.v * view.scale }}
            title={g.lng === undefined ? t('地図上の対応する点をクリックしてください') : t('コントロールポイント {0}（ドラッグで微調整・右クリックで削除）', i + 1)}
            onPointerDown={(e) => {
              e.stopPropagation()
              e.currentTarget.setPointerCapture(e.pointerId)
              pinDrag.current = { index: i }
            }}
            onPointerMove={(e) => {
              if (!pinDrag.current) return
              const [u, v] = toImage(e)
              useOverlayDraft.getState().moveGcpImage(pinDrag.current.index, Math.min(Math.max(u, 0), W), Math.min(Math.max(v, 0), H))
            }}
            onPointerUp={(e) => {
              pinDrag.current = null
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              useOverlayDraft.getState().removeGcp(i)
            }}
          >
            {i + 1}
          </div>
        ))}
      </div>
    </div>
  )
}
