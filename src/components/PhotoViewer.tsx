import { useEffect, useMemo, useRef, useState } from 'react'
import { registerDebug } from '../debug'
import { clamp, dragStep, PANO_FOV_MAX, PANO_FOV_MIN, pyramidTopHref, rectAspect, resolveVolume, centerAzimuth, centerElevation, type FullVolume } from '../kml/photo-geometry'
import { fitTexture, PanoRenderer } from '../kml/photo-pano-gl'
import { resolveIconHref, upgradeInsecureUrl } from '../kml/style'
import { featureAtPath } from '../kml/target'
import type { PhotoOverlay } from '../kml/types'
import { useEngineStore } from '../store/engineStore'
import { useKmlStore } from '../store/kmlStore'
import './PhotoViewer.css'
import { t } from '../i18n'

/**
 * PhotoOverlay の写真ビューアー。地図のマーカー（または、ツリーの項目）を選ぶと、視点（Camera）へ飛び、写真を、地図の領域の上に出す。
 * - rectangle: 写真を、視体積の縦横比で、領域に収まる大きさで重ねる（濃さを変えて、下の地図と見比べられる）。地図の遠近とは、一致させない
 * - sphere / cylinder: 全周写真を、ドラッグで見回し、ホイールで拡大縮小する（WebGL）。写真の中心の向きは、視体積の中心の方位
 * 3 エンジン共通の HTML の層（エンジンのクリック処理は、いじらない。選択（selection）を購読する）
 */
export default function PhotoViewer() {
  const sel = useKmlStore((s) => s.selection)
  const entry = useKmlStore((s) => (sel ? s.entries.find((e) => e.id === sel.id) : undefined))
  const engine = useEngineStore((s) => s.engine)
  const photo = useMemo<PhotoOverlay | null>(() => {
    const f = sel && entry?.doc ? featureAtPath(entry.doc, sel.path) : undefined
    return f?.kind === 'PhotoOverlay' ? f : null
  }, [sel, entry])

  // 選んだ（マーカーをクリックした）とき、写真の視点へ飛ぶ。選び直すたびに（閉じたあとも）開く
  useEffect(() => {
    if (!sel || !photo) return
    useKmlStore.getState().flyers[engine]?.(sel.id, sel.path)
    // engine を依存に入れない（エンジンを切り替えただけで、飛び直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, photo?.kind])

  const open = !!sel && !!photo
  // 閉じる = 選択を外す（選んだままだと、Navara などで、同じマーカーをもう一度クリックしたとき、選択が外れて、開き直せない）
  const close = () => useKmlStore.getState().select(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useKmlStore.getState().select(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open || !photo || !entry) return null
  const href = photo.href ? resolveIconHref(pyramidTopHref(photo.href), entry.resources, entry.base?.url) : undefined
  return <PhotoView photo={photo} url={href ? upgradeInsecureUrl(href, globalThis.location?.protocol) : undefined} close={close} />
}

/** 写真の表示（矩形は重ねて・全周は見回す）。選んだ PhotoOverlay のビューアーと、作成ツールのプレビューが、共用する。url は、解決済みの画像の URL */
export function PhotoView({ photo, url, close }: { photo: PhotoOverlay; url: string | undefined; close: () => void }) {
  const shape = photo.shape ?? 'rectangle'
  const volume = resolveVolume(shape, photo.viewVolume)
  return (
    <div className="photo-viewer" role="dialog" aria-label={t('写真')} data-testid="photo-viewer" data-shape={shape}>
      {!url ? (
        <PhotoMessage photo={photo} close={close} text={t('この写真には、画像（Icon の href）がありません')} />
      ) : shape === 'rectangle' ? (
        <RectPhoto photo={photo} url={url} volume={volume} close={close} />
      ) : (
        <PanoPhoto key={`${url}|${shape}|${JSON.stringify(volume)}`} photo={photo} url={url} shape={shape} volume={volume} close={close} />
      )}
    </div>
  )
}

function Header({ photo, close, children }: { photo: PhotoOverlay; close: () => void; children?: React.ReactNode }) {
  return (
    <header className="photo-viewer-head">
      <strong className="photo-viewer-title">{photo.name || t('写真')}</strong>
      <span className="photo-viewer-tools">{children}</span>
      <button type="button" className="photo-viewer-close" aria-label={t('閉じる')} onClick={close}>
        ×
      </button>
    </header>
  )
}

function PhotoMessage({ photo, close, text }: { photo: PhotoOverlay; close: () => void; text: string }) {
  return (
    <div className="photo-viewer-box">
      <Header photo={photo} close={close} />
      <p className="photo-viewer-error" role="alert">
        {text}
      </p>
    </div>
  )
}

function RectPhoto({ photo, url, volume, close }: { photo: PhotoOverlay; url: string; volume: FullVolume; close: () => void }) {
  const [opacity, setOpacity] = useState(1)
  const [failed, setFailed] = useState(false)
  const aspect = rectAspect(volume)
  useEffect(() => setFailed(false), [url])
  if (failed) return <PhotoMessage photo={photo} close={close} text={t('写真を読み込めません: {0}', photo.href)} />
  return (
    <div className="photo-viewer-stage">
      <Header photo={photo} close={close}>
        <label>
          {t('写真の濃さ')}
          <input type="range" min={0.1} max={1} step={0.05} value={opacity} aria-label={t('写真の濃さ')} onChange={(e) => setOpacity(Number(e.target.value))} />
        </label>
      </Header>
      <div className="photo-viewer-frame">
        <img
          className="photo-viewer-image"
          data-testid="photo-image"
          src={url}
          alt={photo.name ?? ''}
          draggable={false}
          onError={() => setFailed(true)}
          style={{
            // 領域（frame）に収まる最大の大きさ（縦横比は、視体積のもの）
            aspectRatio: aspect ? String(aspect) : undefined,
            width: aspect ? `min(100cqw, calc(100cqh * ${aspect}))` : undefined,
            height: aspect ? 'auto' : undefined,
            opacity,
            // rotation は、写真の回転（反時計回りと仮定。Google Earth との一致は未確認）
            transform: photo.rotation ? `rotate(${-photo.rotation}deg)` : undefined,
          }}
        />
      </div>
    </div>
  )
}

function PanoPhoto({ photo, url, shape, volume, close }: { photo: PhotoOverlay; url: string; shape: 'sphere' | 'cylinder'; volume: FullVolume; close: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState('')
  const view = useRef({ yaw: centerAzimuth(volume), pitch: centerElevation(volume), fov: 70 })
  const rendererRef = useRef<PanoRenderer | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let disposed = false
    let ro: ResizeObserver | undefined
    const img = new Image()
    img.crossOrigin = 'anonymous' // WebGL のテクスチャにするには、CORS が必要（同梱・data・blob は、そのまま読める）
    img.onload = () => {
      if (disposed) return
      try {
        const r = new PanoRenderer(canvas, fitTexture(img, PanoRenderer.maxTextureSize()), shape, volume)
        rendererRef.current = r
        const draw = () => {
          r.yaw = view.current.yaw
          r.pitch = view.current.pitch
          r.fovY = view.current.fov
          r.render()
        }
        draw()
        ro = new ResizeObserver(draw)
        ro.observe(canvas)
        redraw.current = draw
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }
    img.onerror = () => !disposed && setError(t('写真を読み込めません（外部の画像は、CORS の許可が必要です）: {0}', photo.href))
    img.src = url
    return () => {
      disposed = true
      ro?.disconnect()
      rendererRef.current?.dispose()
      rendererRef.current = null
      redraw.current = () => undefined
    }
    // volume・shape・url が変わるときは、key で作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const redraw = useRef<() => void>(() => undefined)

  // E2E の確認用（開発時だけ）: 見回しの状態
  useEffect(() => registerDebug('photo-viewer', () => ({ ...view.current, shape })), [shape])

  const drag = useRef<{ x: number; y: number } | null>(null)
  const set = (patch: Partial<typeof view.current>) => {
    view.current = { ...view.current, ...patch }
    redraw.current()
  }
  return (
    <div className="photo-viewer-pano">
      <Header photo={photo} close={close}>
        <span className="photo-viewer-hint">{t('ドラッグで見回す・ホイールで拡大縮小')}</span>
      </Header>
      <canvas
        ref={canvasRef}
        className="photo-viewer-canvas"
        data-testid="photo-pano"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const { dyaw, dpitch } = dragStep(e.clientX - drag.current.x, e.clientY - drag.current.y, e.currentTarget.clientHeight, view.current.fov)
          drag.current = { x: e.clientX, y: e.clientY }
          set({ yaw: view.current.yaw + dyaw, pitch: clamp(view.current.pitch + dpitch, -89, 89) })
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={(e) => set({ fov: clamp(view.current.fov * (e.deltaY > 0 ? 1.1 : 1 / 1.1), PANO_FOV_MIN, PANO_FOV_MAX) })}
      />
      {error && (
        <p className="photo-viewer-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
