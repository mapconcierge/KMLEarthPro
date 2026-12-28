import { useEffect, useRef, useState } from 'react'
import { registerDebug } from '../debug'
import { bearingTo, destination } from '../kml/photo-overlay'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { useModelDraft } from '../store/modelDraftStore'
import { t } from '../i18n'

type Pt = [number, number] | null
const isMapCanvas = (t: EventTarget | null): boolean => t instanceof HTMLCanvasElement && !!t.closest('.map-area')
const CLICK_MOVE_PX = 5
const CLICK_MS = 500
/** 向きのハンドルの、位置からの画面上の距離の目安（px） */
const HEADING_PX = 90
const accessOf = () => useCameraStore.getState().access[useEngineStore.getState().engine]

/**
 * 3D モデルの位置合わせの層（地図の上の HTML / SVG。3 エンジン共通）。
 * ◎（位置）をドラッグするか地図をクリックすると移動し、丸（向き）をドラッグすると heading が変わる
 */
export default function ModelDraftLayer() {
  const active = useModelDraft((s) => !!s.draft)
  const engine = useEngineStore((s) => s.engine)
  const layerRef = useRef<HTMLDivElement>(null)
  const [pts, setPts] = useState<{ point: Pt; head: Pt }>({ point: null, head: null })
  const ground = useRef(0)
  const headLength = useRef(100)
  useEffect(() => registerDebug('model-draft', () => ({ draft: useModelDraft.getState().draft, error: useModelDraft.getState().error })), [])

  useEffect(() => {
    if (!active) return
    let raf = 0
    const eq = (a: Pt, b: Pt) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1])
    const tick = () => {
      const d = useModelDraft.getState().draft
      const project = accessOf()?.project
      if (d && project) {
        const [lng, lat] = d.geom.coordinates
        // 描いたモデルの原点と同じ高さ（楕円体高）。まだ描いていなければ地表。MapLibre の project は高さを使わない
        const h = useModelDraft.getState().heights?.ellipsoid ?? ground.current
        const point = project(lng, lat, h)
        // ハンドルが画面上でほぼ一定の距離になる長さ（m）
        const n = destination({ lng, lat }, 90, headLength.current)
        const p2 = project(n.lng, n.lat, h)
        const px = point && p2 ? Math.hypot(p2[0] - point[0], p2[1] - point[1]) : 0
        if (px > 1) headLength.current = Math.min(2e6, Math.max(1, (headLength.current * HEADING_PX) / px))
        const e = destination({ lng, lat }, d.geom.heading, headLength.current)
        const next = { point, head: project(e.lng, e.lat, h) }
        setPts((prev) => (eq(prev.point, next.point) && eq(prev.head, next.head) ? prev : next))
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active, engine])

  const at = useModelDraft((s) => (s.draft ? `${s.draft.geom.coordinates[0].toFixed(5)},${s.draft.geom.coordinates[1].toFixed(5)}` : ''))
  useEffect(() => {
    if (!active) return
    const t = setTimeout(async () => {
      const d = useModelDraft.getState().draft
      const gh = accessOf()?.groundHeight
      if (d && gh) ground.current = await gh(d.geom.coordinates[0], d.geom.coordinates[1]).catch(() => 0)
    }, 250)
    return () => clearTimeout(t)
  }, [active, at, engine])

  const moveTo = (lng: number, lat: number) => {
    const d = useModelDraft.getState().draft
    return d && ([lng, lat, d.geom.coordinates[2]] as [number, number, number])
  }

  // 地図のクリック（ほとんど動かさずに離した）で、そこへ置く
  useEffect(() => {
    if (!active) return
    document.querySelector('.map-area')?.classList.add('path-editing')
    let down: { id: number; x: number; y: number; t: number } | null = null
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 && isMapCanvas(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null
    }
    const onUp = (e: PointerEvent) => {
      const d = down
      down = null
      if (!d || d.id !== e.pointerId || !isMapCanvas(e.target)) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_MOVE_PX || performance.now() - d.t > CLICK_MS) return
      const r = document.querySelector('.map-area')!.getBoundingClientRect()
      void accessOf()
        ?.unproject?.(e.clientX - r.left, e.clientY - r.top)
        .then((hit) => {
          const coordinates = hit && moveTo(hit.lng, hit.lat)
          if (coordinates) useModelDraft.getState().setGeom({ coordinates })
        })
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    return () => {
      document.querySelector('.map-area')?.classList.remove('path-editing')
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
    }
  }, [active])

  // ドラッグ。ハンドルは高さのある点に出るので、ポインターの下の地表の点は使えない。カメラからその地表の点への視線が、
  // ハンドルの高さを通る点を使う（MapLibre はハンドルが地表にあるので、そのまま）。unproject は非同期なので、処理中は最後の位置だけを覚える
  const atHandleHeight = (hit: { lng: number; lat: number; height: number }) => {
    const camera = accessOf()?.get()
    const h = useModelDraft.getState().heights?.ellipsoid
    if (useEngineStore.getState().engine === '2d-maplibre' || !camera || h === undefined) return hit
    const t = (camera.height - h) / (camera.height - hit.height)
    // ハンドルがカメラより高いときなど、視線が交わらないときは動かさない
    return t > 0 && Number.isFinite(t) ? { lng: camera.lng + (hit.lng - camera.lng) * t, lat: camera.lat + (hit.lat - camera.lat) * t } : null
  }
  // つかんだ位置とハンドルの中心の差は、最後まで保つ
  type Kind = 'point' | 'head'
  const drag = useRef<{ kind: Kind; start: [number, number]; offset: [number, number] | null; moved: boolean } | null>(null)
  const latest = useRef<{ drag: NonNullable<typeof drag.current>; p: [number, number]; final: boolean } | null>(null)
  const busy = useRef(false)
  const run = async () => {
    if (busy.current) return
    busy.current = true
    try {
      while (latest.current) {
        const { drag: dr, p, final } = latest.current
        latest.current = null
        const unproject = accessOf()?.unproject
        const d = useModelDraft.getState().draft
        if (!unproject || !d) continue
        if (!dr.offset) {
          const hit0 = await unproject(dr.start[0], dr.start[1], undefined, { fast: true })
          const at0 = hit0 && atHandleHeight(hit0)
          if (!at0) continue
          const [lng, lat] = d.geom.coordinates
          const from = dr.kind === 'point' ? { lng, lat } : destination({ lng, lat }, d.geom.heading, headLength.current)
          dr.offset = [from.lng - at0.lng, from.lat - at0.lat]
        }
        const hit = await unproject(p[0], p[1], undefined, { fast: !final })
        const cur = useModelDraft.getState().draft
        const at = hit && atHandleHeight(hit)
        if (!at || !cur) continue
        const to = { lng: at.lng + dr.offset[0], lat: at.lat + dr.offset[1] }
        if (dr.kind === 'point') useModelDraft.getState().dragGeom({ coordinates: moveTo(to.lng, to.lat)! })
        else {
          const [lng, lat] = cur.geom.coordinates
          useModelDraft.getState().dragGeom({ heading: Math.round(bearingTo({ lng, lat }, to) * 100) / 100 })
        }
      }
    } finally {
      busy.current = false
    }
  }
  const layerPoint = (e: React.PointerEvent): [number, number] => {
    const r = layerRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const handleProps = (kind: Kind) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      e.preventDefault()
      useModelDraft.getState().beginDrag()
      drag.current = { kind, start: layerPoint(e), offset: null, moved: false }
    },
    onPointerMove: (e: React.PointerEvent) => {
      const dr = drag.current
      if (!dr) return
      const p = layerPoint(e)
      if (!dr.moved && Math.hypot(p[0] - dr.start[0], p[1] - dr.start[1]) <= 2) return
      dr.moved = true
      latest.current = { drag: dr, p, final: false }
      void run()
    },
    onPointerUp: (e: React.PointerEvent) => {
      const dr = drag.current
      drag.current = null
      if (!dr) return
      useModelDraft.getState().endDrag(dr.moved)
      if (dr.moved) {
        latest.current = { drag: dr, p: layerPoint(e), final: true }
        void run()
      }
    },
  })

  if (!active) return <div ref={layerRef} className="draft-layer" />
  const { point, head } = pts
  return (
    <div ref={layerRef} className="draft-layer model-draft-layer">
      <svg className="path-svg" aria-hidden="true">
        {point && head && <line x1={point[0]} y1={point[1]} x2={head[0]} y2={head[1]} stroke="#7eb8f7" strokeWidth={2} />}
      </svg>
      {head && <div className="ov-handle ph-heading" data-testid="model-heading" style={{ left: head[0], top: head[1] }} title={t('ドラッグして、向き（heading）を変える')} {...handleProps('head')} />}
      {point && (
        <div className="ov-handle ph-point" data-testid="model-point" style={{ left: point[0], top: point[1] }} title={t('モデルの原点。ドラッグして移動（地図をクリックしても置けます）')} {...handleProps('point')}>
          ◎
        </div>
      )}
    </div>
  )
}
