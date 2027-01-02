import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { registerDebug } from '../debug'
import { clamp, dragStep, PANO_FOV_MAX, PANO_FOV_MIN, pyramidTopHref, rectAspect, resolveVolume, centerAzimuth, centerElevation, photoApproachView, photoCloseView, type FullVolume } from '../kml/photo-geometry'
import { fitTexture, PanoRenderer } from '../kml/photo-pano-gl'
import { pyramidOf, tileHref, type Pyramid } from '../kml/photo-pyramid'
import { composePyramid, PanoTiles, type TileUrl } from '../kml/photo-tiles'
import { resolveIconHref, upgradeInsecureUrl } from '../kml/style'
import { featureAtPath } from '../kml/target'
import type { PhotoOverlay } from '../kml/types'
import { useEngineStore } from '../store/engineStore'
import { useKmlStore, type KmlEntry, type KmlSelection } from '../store/kmlStore'
import { jumpDuration } from '../store/settingsStore'
import './PhotoViewer.css'
import { t } from '../i18n'

/**
 * PhotoOverlay の写真ビューアー。地図のマーカー（または、ツリーの項目）を選ぶと、視点（Camera）へ飛び、写真を、地図の領域の上に出す。
 * MapLibre だけは、視点（Camera）の代わりに、地点を真上から見たまま近づく（Issue #65）。
 * - rectangle: 写真を、視体積の縦横比で、領域に収まる大きさで重ねる（濃さを変えて、下の地図と見比べられる）。地図の遠近とは、一致させない
 * - sphere / cylinder: 全周写真を、ドラッグで見回し、ホイールで拡大縮小する（WebGL）。写真の中心の向きは、視体積の中心の方位
 * 写真は、視点への移動が終わってから、透明の状態から徐々に現れる。閉じる（× と Esc）と、地点を真上から見下ろす視点へ移る
 * 3 エンジン共通の HTML の層（エンジンのクリック処理は、いじらない。選択（selection）を購読する）
 */
export default function PhotoViewer() {
  const sel = useKmlStore((s) => s.selection)
  const entry = useKmlStore((s) => (sel ? s.entries.find((e) => e.id === sel.id) : undefined))
  const photo = useMemo<PhotoOverlay | null>(() => {
    const f = sel && entry?.doc ? featureAtPath(entry.doc, sel.path) : undefined
    return f?.kind === 'PhotoOverlay' ? f : null
  }, [sel, entry])

  const open = !!sel && !!photo
  // 閉じる = 選択を外して（選んだままだと、Navara などで、同じマーカーをもう一度クリックしたとき、選択が外れて、開き直せない）、地点を見下ろす
  const close = useCallback(() => {
    const view = photo && photoCloseView(photo)
    useKmlStore.getState().select(null)
    if (sel && view) void useKmlStore.getState().flyers[useEngineStore.getState().engine]?.(sel.id, sel.path, view)
  }, [sel, photo])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!sel || !photo || !entry) return null
  // 写真ごとに作り直す（移動のあとに現れる動きを、写真ごとに行う）
  return <SelectedPhoto key={`${sel.id}/${sel.path.join('/')}`} sel={sel} photo={photo} entry={entry} close={close} />
}

/** 選んだ写真。写真の視点へ飛び、着くまでは透明のまま読み込んでおく */
function SelectedPhoto({ sel, photo, entry, close }: { sel: KmlSelection; photo: PhotoOverlay; entry: KmlEntry; close: () => void }) {
  const [arrived, setArrived] = useState(false)

  // 選んだ（マーカーをクリックした）とき、写真の視点へ飛ぶ。選び直すたびに飛ぶ。エンジンを切り替えただけでは、飛び直さない
  useEffect(() => {
    let alive = true
    const done = () => alive && setArrived(true)
    const engine = useEngineStore.getState().engine
    // MapLibre だけは、写真の Camera ではなく、地点を真上から見たまま近づく（理由は photoApproachView）
    const view = engine === '2d-maplibre' ? photoApproachView(photo) : undefined
    const flight = useKmlStore.getState().flyers[engine]?.(sel.id, sel.path, view)
    void Promise.resolve(flight).then(done, done)
    // 移動の途中でエンジンを切り替えたなど、終わりが分からない場合も、写真は出す
    const timer = setTimeout(done, jumpDuration(3000) + 5000)
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // 写真の編集（文書の差し替え）では、飛び直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel])

  return <PhotoView photo={photo} {...photoSources(photo.href, entry)} close={close} phase={arrived ? 'shown' : 'flying'} />
}

/** 文書の中の href から、画像の URL と、タイルの URL を引く関数を作る */
export function photoSources(href: string | undefined, entry: Pick<KmlEntry, 'resources' | 'base'>): { url: string | undefined; tileUrl: TileUrl | undefined } {
  const resolve = (h: string) => {
    const url = resolveIconHref(h, entry.resources, entry.base?.url)
    return url ? upgradeInsecureUrl(url, globalThis.location?.protocol) : undefined
  }
  return { url: href ? resolve(pyramidTopHref(href)) : undefined, tileUrl: href ? (tile) => resolve(tileHref(href, tile)) : undefined }
}

/** ImagePyramid の写真。タイルの番号から URL を引く */
type Tiled = { pyramid: Pyramid; url: TileUrl }

/**
 * 写真の表示（矩形は重ねて・全周は見回す）。選んだ PhotoOverlay のビューアーと、作成ツールのプレビューが、共用する。
 * url は、解決済みの画像の URL。ImagePyramid の写真は、tileUrl でタイルを読む
 */
export function PhotoView({ photo, url, tileUrl, close, phase }: { photo: PhotoOverlay; url: string | undefined; tileUrl?: TileUrl; close: () => void; phase?: 'flying' | 'shown' }) {
  const pyramid = tileUrl ? pyramidOf(photo.imagePyramid, photo.href) : null
  const tiled = pyramid && tileUrl ? { pyramid, url: tileUrl } : undefined
  const shape = photo.shape ?? 'rectangle'
  const volume = resolveVolume(shape, photo.viewVolume)
  return (
    <div className="photo-viewer" role="dialog" aria-label={t('写真')} data-testid="photo-viewer" data-shape={shape} data-phase={phase} inert={phase === 'flying'}>
      {!url ? (
        <PhotoMessage photo={photo} close={close} text={t('この写真には、画像（Icon の href）がありません')} />
      ) : shape === 'rectangle' ? (
        // 写真ごとに作り直す（読み込みの失敗を、次の写真に持ち越さない）
        <RectPhoto key={`${url}|${JSON.stringify(tiled?.pyramid)}`} photo={photo} url={url} tiled={tiled} volume={volume} close={close} />
      ) : (
        <PanoPhoto key={`${url}|${shape}|${JSON.stringify([volume, tiled?.pyramid])}`} photo={photo} url={url} tiled={tiled} shape={shape} volume={volume} close={close} />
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

function RectPhoto({ photo, url, tiled, volume, close }: { photo: PhotoOverlay; url: string; tiled: Tiled | undefined; volume: FullVolume; close: () => void }) {
  const [opacity, setOpacity] = useState(1)
  const [failed, setFailed] = useState(false)
  const aspect = rectAspect(volume)
  // ImagePyramid は、タイルを 1 枚の canvas にまとめる
  const composed = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = composed.current
    if (!tiled || !canvas) return
    let alive = true
    composePyramid(tiled.pyramid, tiled.url, canvas, () => alive).catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
    // 写真が変わるときは、key で作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const style: React.CSSProperties = {
    // 領域（frame）に収まる最大の大きさ（縦横比は、視体積のもの）
    aspectRatio: aspect ? String(aspect) : undefined,
    width: aspect ? `min(100cqw, calc(100cqh * ${aspect}))` : undefined,
    height: aspect ? 'auto' : undefined,
    opacity,
    // rotation は、写真の回転（反時計回りと仮定。Google Earth との一致は未確認）
    transform: photo.rotation ? `rotate(${-photo.rotation}deg)` : undefined,
  }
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
        {tiled ? (
          <canvas ref={composed} className="photo-viewer-image" data-testid="photo-image" role="img" aria-label={photo.name ?? ''} style={style} />
        ) : (
          <img className="photo-viewer-image" data-testid="photo-image" src={url} alt={photo.name ?? ''} draggable={false} onError={() => setFailed(true)} style={style} />
        )}
      </div>
    </div>
  )
}

function PanoPhoto({ photo, url, tiled, shape, volume, close }: { photo: PhotoOverlay; url: string; tiled: Tiled | undefined; shape: 'sphere' | 'cylinder'; volume: FullVolume; close: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState('')
  const view = useRef({ yaw: centerAzimuth(volume), pitch: centerElevation(volume), fov: 70 })
  const rendererRef = useRef<PanoRenderer | null>(null)
  const tilesRef = useRef<PanoTiles | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let disposed = false
    let ro: ResizeObserver | undefined
    let frame = 0
    const unreadable = () => !disposed && setError(t('写真を読み込めません（外部の画像は、CORS の許可が必要です）: {0}', photo.href))
    /** レンダラーを作り、見回し・大きさの変化で描き直す。update は、描く前に呼ぶ（タイルの読み込み） */
    const start = (update: (r: PanoRenderer) => void) => {
      const r = rendererRef.current!
      const draw = () => {
        r.yaw = view.current.yaw
        r.pitch = view.current.pitch
        r.fovY = view.current.fov
        update(r)
        r.render()
      }
      draw()
      ro = new ResizeObserver(draw)
      ro.observe(canvas)
      redraw.current = draw
    }
    const create = () => {
      try {
        rendererRef.current = new PanoRenderer(canvas, shape)
        return rendererRef.current
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return null
      }
    }
    /* dispose は WebGL のコンテキストを手放すので、開発時の 2 回実行で同じ canvas に作り直さないように、作るのは 1 拍あとにする */
    const startTiled = () => {
      const r = disposed || !tiled ? null : create()
      if (r && tiled) {
        // タイルが届くたびの描き直しは、1 フレームに 1 回にまとめる
        const tiles = new PanoTiles(
          r,
          tiled.pyramid,
          shape,
          volume,
          tiled.url,
          () => {
            frame ||= requestAnimationFrame(() => {
              frame = 0
              r.render()
            })
          },
          unreadable,
        )
        tilesRef.current = tiles
        const dpr = () => window.devicePixelRatio || 1
        start(() => tiles.update({ ...view.current, width: canvas.clientWidth * dpr(), height: canvas.clientHeight * dpr() }))
      }
    }
    if (tiled) {
      queueMicrotask(startTiled)
    } else {
      const img = new Image()
      img.crossOrigin = 'anonymous' // WebGL のテクスチャにするには、CORS が必要（同梱・data・blob は、そのまま読める）
      img.onload = () => {
        if (disposed) return
        const r = create()
        if (!r) return
        r.addPatch('image', fitTexture(img, PanoRenderer.maxTextureSize()), volume)
        start(() => undefined)
      }
      img.onerror = unreadable
      img.src = url
    }
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      ro?.disconnect()
      tilesRef.current?.dispose()
      tilesRef.current = null
      rendererRef.current?.dispose()
      rendererRef.current = null
      redraw.current = () => undefined
    }
    // volume・shape・url・tiled が変わるときは、key で作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const redraw = useRef<() => void>(() => undefined)

  // E2E の確認用（開発時だけ）: 見回しの状態
  useEffect(() => registerDebug('photo-viewer', () => ({ ...view.current, shape, level: tilesRef.current?.level, tiles: tilesRef.current?.count })), [shape])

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
