import { useEffect, useRef, useState } from 'react'
import { iconPlacement } from '../kml/icon'
import { ICON_PRESETS, presetHref } from '../kml/placemark-style'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { usePlacemarkDraft } from '../store/placemarkDraftStore'
import { useIconSize, useTintedHref } from './TintedIcon'

/**
 * 目印の下書きのピン。エンジンの描画ではなく、地図の上に重ねる HTML の層（確定までは文書を触らず、3 エンジンで同じ見た目・同じ操作）。
 * 位置は、いまのエンジンの project で毎フレーム求める。ピンはドラッグで動かせる（unproject で経緯度に戻す）。
 */
export default function PlacemarkDraftLayer() {
  const draft = usePlacemarkDraft((s) => s.draft)
  const engine = useEngineStore((s) => s.engine)
  const layerRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<[number, number] | null>(null)
  const grab = useRef<{ dx: number; dy: number } | null>(null)
  const busy = useRef(false)
  const latest = useRef<[number, number] | null>(null)

  // ドラフトがある間、毎フレーム、画面位置を更新する（カメラの移動・エンジンの切替に追従）
  const active = !!draft
  useEffect(() => {
    if (!active) {
      setPos(null)
      return
    }
    let raf = 0
    const tick = () => {
      const d = usePlacemarkDraft.getState().draft
      const project = useCameraStore.getState().access[useEngineStore.getState().engine]?.project
      const p = d && project ? project(d.lng, d.lat, d.height) : null
      setPos((prev) => (prev === p || (prev && p && prev[0] === p[0] && prev[1] === p[1]) ? prev : p))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active, engine])

  const href = draft?.style.iconHref ?? presetHref(ICON_PRESETS[0].id)
  const src = useTintedHref(href, draft?.style.iconColor ?? '#ffffff', draft?.style.iconOpacity ?? 1)
  const natural = useIconSize(href)
  if (!draft || !pos) return <div ref={layerRef} className="draft-layer" />

  const preset = ICON_PRESETS.find((p) => presetHref(p.id) === href)
  const hotSpot = preset ? { x: preset.hotSpot.x, y: preset.hotSpot.y, xunits: 'fraction' as const, yunits: 'fraction' as const } : undefined
  const place = iconPlacement(natural ?? { width: 64, height: 64 }, draft.style.iconScale, hotSpot)
  // 画像の左上（ホットスポットを座標に合わせる）。fx/fy は、左端・下端からの割合
  const fx = hotSpot ? hotSpot.x : 0.5
  const fy = hotSpot ? hotSpot.y : 0.5
  const left = pos[0] - fx * place.displayWidth
  const top = pos[1] - (1 - fy) * place.displayHeight

  // ドラッグ: つかんだ位置のずれ（dx, dy）を保ち、目標の画面位置から unproject で経緯度に戻す。処理中は最新の目標だけ覚えて、終わったら続ける
  const run = async () => {
    if (busy.current) return
    busy.current = true
    try {
      while (latest.current) {
        const target = latest.current
        latest.current = null
        const d = usePlacemarkDraft.getState().draft
        const access = useCameraStore.getState().access[useEngineStore.getState().engine]
        const hit = d && access?.unproject ? await access.unproject(target[0], target[1], [d.lng, d.lat]) : null
        if (hit) usePlacemarkDraft.getState().patch({ lng: hit.lng, lat: hit.lat, height: hit.height })
      }
    } finally {
      busy.current = false
    }
  }

  return (
    <div ref={layerRef} className="draft-layer">
      <div
        className="draft-pin"
        data-testid="draft-pin"
        style={{ left, top, width: place.displayWidth, height: place.displayHeight }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          const r = layerRef.current!.getBoundingClientRect()
          grab.current = { dx: e.clientX - r.left - pos[0], dy: e.clientY - r.top - pos[1] }
          e.preventDefault()
        }}
        onPointerMove={(e) => {
          if (!grab.current) return
          const r = layerRef.current!.getBoundingClientRect()
          latest.current = [e.clientX - r.left - grab.current.dx, e.clientY - r.top - grab.current.dy]
          void run()
        }}
        onPointerUp={(e) => {
          grab.current = null
          e.currentTarget.releasePointerCapture(e.pointerId)
        }}
        onPointerCancel={() => (grab.current = null)}
      >
        <img src={src} alt="" draggable={false} style={{ width: '100%', height: '100%' }} />
        {draft.style.labelScale > 0 && (
          <span
            className="draft-label"
            style={{ color: draft.style.labelColor, opacity: draft.style.labelOpacity, fontSize: 12 * draft.style.labelScale, top: `calc(100% - ${(fy * place.displayHeight).toFixed(1)}px)` }}
          >
            {draft.name}
          </span>
        )}
      </div>
    </div>
  )
}
