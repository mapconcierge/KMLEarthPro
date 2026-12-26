import { useEffect, useMemo, useRef, useState } from 'react'
import { screenOverlayLayout, screenOverlays, type Dim } from '../kml/screen-overlay'
import { resolveIconHref, upgradeInsecureUrl } from '../kml/style'
import type { ScreenOverlay } from '../kml/types'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { timeKeys } from '../store/shownFeatures'
import { useTimeStore } from '../store/timeStore'

// ScreenOverlay（画面に固定の画像。凡例・ロゴなど）を、地図の領域の上に HTML の <img> で描く。
// 3 エンジン共通の 1 つの層なので、エンジンを切り替えても同じ見た目になる（CesiumJS の KmlDataSource は
// screenOverlayContainer を渡さない限り描かないので、二重にならない）。配置の計算は kml/screen-overlay.ts。
// 地図のドラッグ・クリックを邪魔しないよう pointer-events: none。「画面」は、この地図の領域（サイドバーを除く）。

interface Item {
  key: string
  overlay: ScreenOverlay
  url: string
}

function ScreenOverlayImage({ item, screen, z }: { item: Item; screen: Dim; z: number }) {
  const [native, setNative] = useState<Dim | null>(null)
  const [failed, setFailed] = useState(false)
  // 外部画像は、まず通常の取得（CORS を使わない）で試し、失敗したら CORS（crossOrigin=anonymous）で 1 回だけ取り直す。
  // 本番（GitHub Pages）は COEP が require-corp になる環境（Firefox など）があり、CORS も Cross-Origin-Resource-Policy も
  // 持たない外部画像は、通常の取得だと遮断される。CORS を許可しているサーバーなら、取り直しで読める
  const [cors, setCors] = useState(false)
  useEffect(() => {
    setNative(null)
    setFailed(false)
    setCors(false)
  }, [item.url])
  if (failed) return null
  const { overlay } = item
  const layout = native && screen.w > 0 && screen.h > 0 ? screenOverlayLayout(overlay, screen, native) : null
  return (
    <img
      key={cors ? 'cors' : 'plain'} // 取り直しのときは要素ごと作り直す（属性の変更だけでは再取得されないことがあるため）
      className="screen-overlay"
      data-key={item.key}
      src={upgradeInsecureUrl(item.url, globalThis.location?.protocol)}
      alt={overlay.name ?? ''}
      crossOrigin={cors ? 'anonymous' : undefined}
      draggable={false}
      onLoad={(e) => setNative({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
      onError={() => {
        if (!cors) {
          setCors(true) // CORS で取り直す
          return
        }
        console.warn(`[ScreenOverlay] 画像を読み込めません: ${overlay.href}`, overlay.name ?? item.key)
        setFailed(true)
      }}
      style={
        layout
          ? {
              left: layout.left,
              top: layout.top,
              width: layout.width,
              height: layout.height,
              transformOrigin: `${layout.originX}px ${layout.originY}px`,
              transform: layout.cssRotateDeg ? `rotate(${layout.cssRotateDeg}deg)` : undefined,
              opacity: overlay.color?.opacity ?? 1,
              zIndex: z,
            }
          : { visibility: 'hidden' } // 元の寸法が分かるまで（読み込み前）は置かない
      }
    />
  )
}

export default function ScreenOverlays() {
  const allEntries = useKmlStore((s) => s.entries)
  const entries = useMemo(() => visibleEntries(allEntries), [allEntries])
  const range = useTimeStore((s) => s.range)
  const ref = useRef<HTMLDivElement>(null)
  const [screen, setScreen] = useState<Dim>({ w: 0, h: 0 })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setScreen({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 見える ScreenOverlay を、drawOrder の昇順（同じなら文書内の順）に。NetworkLink の派生文書も含む
  const items = useMemo(() => {
    const out: (Item & { drawOrder: number; order: number })[] = []
    for (const e of entries) {
      if (!e.doc) continue
      const keys = timeKeys(entries, e, range)
      for (const f of screenOverlays(e.doc)) {
        if (!f.visible || (keys && !keys.has(f.path.join('/')))) continue
        const url = resolveIconHref(f.overlay.href, e.resources, e.base?.url)
        if (!url) continue
        out.push({ key: `${e.id}/${f.path.join('/')}`, overlay: f.overlay, url, drawOrder: f.overlay.drawOrder ?? 0, order: out.length })
      }
    }
    return out.sort((a, b) => a.drawOrder - b.drawOrder || a.order - b.order)
  }, [entries, range])

  return (
    <div className="screen-overlays" ref={ref} aria-hidden="true">
      {items.map((item, i) => (
        <ScreenOverlayImage key={item.key} item={item} screen={screen} z={i} />
      ))}
    </div>
  )
}
