import { useEffect, useRef, useState } from 'react'
import { registerDebug } from '../debug'
import { fitVolumeToAspect } from '../kml/photo-geometry'
import { bearingTo, defaultFarM, destination, distanceM, newPhotoOverlay, wrap180, type PhotoGeo } from '../kml/photo-overlay'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { usePhotoDraft, type PhotoDraft } from '../store/photoDraftStore'
import { photoSources, PhotoView } from './PhotoViewer'
import { featureAtPath } from '../kml/target'
import { useKmlStore } from '../store/kmlStore'
import { t } from '../i18n'

type Pt = [number, number] | null
type LL = { lng: number; lat: number }

const isMapCanvas = (t: EventTarget | null): boolean => t instanceof HTMLCanvasElement && !!t.closest('.map-area')
const CLICK_MOVE_PX = 5
const CLICK_MS = 500
const mapRect = () => document.querySelector('.map-area')!.getBoundingClientRect()
const accessOf = () => useCameraStore.getState().access[useEngineStore.getState().engine]
const rad = (d: number) => (d * Math.PI) / 180

/** 視野の扇形の、中心線の長さ（m）: 矩形は、視点から写真の位置まで（近すぎるときは 10 m）。全周は、画面の幅の約 1/5 */
export function wedgeLengthM(g: PhotoGeo, anchor: { lat: number; widthDeg: number }): number {
  return g.shape === 'rectangle' ? Math.max(10, distanceM(g.camera, g.point)) : defaultFarM(anchor) * 0.6
}

/** 視野の端の点（視点から、方位 heading + fov。中心線の長さ L の位置に垂直な平面の上。遠くなりすぎないよう 4L まで） */
export function fovEnd(g: PhotoGeo, fov: number, lengthM: number): LL {
  const d = Math.min(lengthM / Math.max(0.2, Math.cos(rad(fov))), lengthM * 4)
  return destination(g.camera, g.camera.heading + fov, d)
}

type DragKind = 'point' | 'camera' | 'heading' | 'left' | 'right'
interface Drag {
  kind: DragKind
  start: PhotoGeo
  screen: [number, number]
  startHit: [number, number] | null
  offset: [number, number]
  moved: boolean
}

/** 下書きのプレビュー。編集中の写真が ImagePyramid のままなら、文書の値でタイルを読む */
function Preview({ draft }: { draft: PhotoDraft }) {
  const image = draft.image!
  const entry = useKmlStore((s) => (draft.target.kind === 'edit' ? s.entries.find((e) => e.id === (draft.target as { entryId: string }).entryId) : undefined))
  const original = image.kind === 'existing' && draft.target.kind === 'edit' && entry?.doc ? featureAtPath(entry.doc, draft.target.path) : undefined
  const pyramid = original?.kind === 'PhotoOverlay' && original.imagePyramid ? original : undefined
  const photo = newPhotoOverlay({ name: draft.name, description: '', href: pyramid?.href ?? image.url, geo: draft.geo })
  return (
    <PhotoView
      photo={{ ...photo, imagePyramid: pyramid?.imagePyramid }}
      url={image.url}
      tileUrl={pyramid && photoSources(pyramid.href, entry!).tileUrl}
      close={() => usePhotoDraft.getState().patch({ preview: false })}
    />
  )
}

/**
 * フォト オーバーレイの編集の層（地図の上に重ねる HTML / SVG。エンジンを問わず、同じ見た目・同じ操作）。
 * - 写真の位置（ピン）: ドラッグで移動。地図をクリックしても、そこへ置ける
 * - 視点（カメラ）: ドラッグで撮影位置を移動。扇形の中心線の先（向き）をドラッグで heading、扇形の左右の端をドラッグで左右の視野（矩形のみ）
 * 球・円筒は、視点 = 写真の位置（立って見回す）なので、ピンと向きだけ
 * ドラッグは、離すまで標高の取得を待たない fast の unproject で追従し、離したあと、正確な位置に直す
 */
export default function PhotoDraftLayer() {
  const draft = usePhotoDraft((s) => s.draft)
  const engine = useEngineStore((s) => s.engine)
  const layerRef = useRef<HTMLDivElement>(null)
  const [pts, setPts] = useState<{ point: Pt; camera: Pt; left: Pt; right: Pt; head: Pt }>({ point: null, camera: null, left: null, right: null, head: null })
  const heights = useRef({ point: 0, camera: 0 })
  const active = !!draft
  // E2E の確認用（開発時だけ）: 下書きの状態
  useEffect(() => registerDebug('photo-draft', () => usePhotoDraft.getState().draft), [])

  // 位置の画面座標を、毎フレーム求める（カメラの移動・エンジンの切替に追従）
  useEffect(() => {
    if (!active) return
    let raf = 0
    const eq = (a: Pt, b: Pt) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1])
    const tick = () => {
      const d = usePhotoDraft.getState().draft
      const project = accessOf()?.project
      if (d && project) {
        const g = d.geo
        const L = wedgeLengthM(g, d.anchor)
        const hp = heights.current.point
        const hc = heights.current.camera
        const rect = g.shape === 'rectangle'
        const next = {
          point: project(g.point.lng, g.point.lat, hp),
          camera: rect ? project(g.camera.lng, g.camera.lat, hc) : null,
          left: rect ? (() => { const p = fovEnd(g, g.volume.leftFov, L); return project(p.lng, p.lat, hc) })() : null,
          right: rect ? (() => { const p = fovEnd(g, g.volume.rightFov, L); return project(p.lng, p.lat, hc) })() : null,
          // 向きのハンドルは、写真の位置のピンと重ならないよう、中心線を、少し延ばした先に置く
          head: (() => { const p = destination(rect ? g.camera : g.point, g.camera.heading, rect ? L * 1.3 : L); return project(p.lng, p.lat, rect ? hc : hp) })(),
        }
        setPts((prev) => (eq(prev.point, next.point) && eq(prev.camera, next.camera) && eq(prev.left, next.left) && eq(prev.right, next.right) && eq(prev.head, next.head) ? prev : next))
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active, engine])

  // 写真の位置・視点の地表の高さ（project 用）。動いたら、少し待って取り直す（MapLibre は 0 のまま）
  const geoKey = draft ? `${draft.geo.point.lng.toFixed(5)},${draft.geo.point.lat.toFixed(5)}|${draft.geo.camera.lng.toFixed(5)},${draft.geo.camera.lat.toFixed(5)}` : ''
  useEffect(() => {
    if (!active) return
    const t = setTimeout(async () => {
      const d = usePhotoDraft.getState().draft
      const gh = accessOf()?.groundHeight
      if (!d || !gh) return
      const [hp, hc] = await Promise.all([gh(d.geo.point.lng, d.geo.point.lat).catch(() => 0), gh(d.geo.camera.lng, d.geo.camera.lat).catch(() => 0)])
      heights.current = { point: hp, camera: hc }
    }, 250)
    return () => clearTimeout(t)
  }, [active, geoKey, engine])

  // 地図のクリック（ほとんど動かさずに離した）で、写真の位置をそこへ置く
  useEffect(() => {
    if (!active) return
    document.querySelector('.map-area')?.classList.add('path-editing') // 十字のカーソル
    let down: { id: number; x: number; y: number; t: number } | null = null
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 && isMapCanvas(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null
    }
    const onUp = (e: PointerEvent) => {
      const d = down
      down = null
      if (!d || d.id !== e.pointerId || e.button !== 0 || !isMapCanvas(e.target)) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_MOVE_PX || performance.now() - d.t > CLICK_MS) return
      const r = mapRect()
      void accessOf()
        ?.unproject?.(e.clientX - r.left, e.clientY - r.top)
        .then((hit) => {
          const cur = usePhotoDraft.getState().draft
          if (!hit || !cur) return
          const point = { lng: hit.lng, lat: hit.lat }
          usePhotoDraft.getState().setGeo({ ...cur.geo, point, ...(cur.geo.shape !== 'rectangle' ? { camera: { ...cur.geo.camera, lng: hit.lng, lat: hit.lat } } : {}) })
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

  // ---- ドラッグ ----
  const drag = useRef<Drag | null>(null)
  const lastDrag = useRef<Drag | null>(null)
  const busy = useRef(false)
  const latest = useRef<[number, number] | null>(null)
  const lastTarget = useRef<[number, number] | null>(null)
  const needSettle = useRef(false)

  /** つかんだ時点（start）の下書きを、ポインターの地面の点（hit）に合わせて動かした位置・視点・視体積 */
  const apply = (dr: Drag, hit: [number, number], lockAspect: boolean, aspect: number | null): PhotoGeo => {
    const g = dr.start
    const target = { lng: hit[0] + dr.offset[0], lat: hit[1] + dr.offset[1] }
    if (dr.kind === 'point') return { ...g, point: target, ...(g.shape !== 'rectangle' ? { camera: { ...g.camera, lng: target.lng, lat: target.lat } } : {}) }
    if (dr.kind === 'camera') return { ...g, camera: { ...g.camera, lng: target.lng, lat: target.lat } }
    const from = g.shape === 'rectangle' ? g.camera : g.point
    const bearing = bearingTo(from, { lng: hit[0], lat: hit[1] })
    if (dr.kind === 'heading') return { ...g, camera: { ...g.camera, heading: Math.round(bearing * 100) / 100 } }
    const angle = wrap180(bearing - g.camera.heading)
    const volume = dr.kind === 'left' ? { ...g.volume, leftFov: Math.round(Math.min(-1, Math.max(-89, angle)) * 100) / 100 } : { ...g.volume, rightFov: Math.round(Math.min(89, Math.max(1, angle)) * 100) / 100 }
    return { ...g, volume: lockAspect && aspect ? fitVolumeToAspect(volume, aspect) : volume }
  }
  const aspectOf = () => {
    const img = usePhotoDraft.getState().draft?.image
    return img && img.height > 0 ? img.width / img.height : null
  }
  const anchorLL = (dr: Drag): [number, number] => (dr.kind === 'point' ? [dr.start.point.lng, dr.start.point.lat] : dr.kind === 'camera' ? [dr.start.camera.lng, dr.start.camera.lat] : [0, 0])

  const run = async () => {
    if (busy.current) return
    busy.current = true
    try {
      for (;;) {
        const dr = drag.current
        const access = accessOf()
        const d = usePhotoDraft.getState().draft
        if (!dr || !access?.unproject || !d) break
        if (!dr.startHit) {
          const h0 = await access.unproject(dr.screen[0], dr.screen[1], undefined, { fast: true })
          if (!h0) break
          dr.startHit = [h0.lng, h0.lat]
          if (dr.kind === 'point' || dr.kind === 'camera') {
            const a = anchorLL(dr)
            dr.offset = [a[0] - h0.lng, a[1] - h0.lat]
          }
        }
        const target = latest.current
        if (!target) break
        latest.current = null
        const hit = await access.unproject(target[0], target[1], [dr.startHit[0], dr.startHit[1]], { fast: true })
        if (hit && drag.current === dr) usePhotoDraft.getState().dragGeo(apply(dr, [hit.lng, hit.lat], d.lockAspect, aspectOf()))
      }
      // 離したあと: 最後の位置を、標高の取得を待って正確に直す（動かし直されていたら、やめる）
      const dr = lastDrag.current
      if (!drag.current && needSettle.current && lastTarget.current && dr?.startHit) {
        needSettle.current = false
        const d = usePhotoDraft.getState().draft
        const hit = await accessOf()?.unproject?.(lastTarget.current[0], lastTarget.current[1], [dr.startHit[0], dr.startHit[1]])
        if (hit && d && !drag.current && !latest.current) usePhotoDraft.getState().dragGeo(apply(dr, [hit.lng, hit.lat], d.lockAspect, aspectOf()))
      }
    } finally {
      busy.current = false
    }
  }

  const layerPoint = (e: React.PointerEvent): [number, number] => {
    const r = layerRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const startDrag = (e: React.PointerEvent, kind: DragKind) => {
    const d = usePhotoDraft.getState().draft
    if (!d) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.preventDefault()
    usePhotoDraft.getState().beginDrag()
    drag.current = { kind, start: d.geo, screen: layerPoint(e), startHit: null, offset: [0, 0], moved: false }
    lastDrag.current = drag.current
    latest.current = null
    needSettle.current = false
  }
  const onMove = (e: React.PointerEvent) => {
    const dr = drag.current
    if (!dr) return
    const p = layerPoint(e)
    if (!dr.moved && Math.hypot(p[0] - dr.screen[0], p[1] - dr.screen[1]) > 2) dr.moved = true
    if (!dr.moved) return
    latest.current = p
    lastTarget.current = p
    needSettle.current = true
    void run()
  }
  const onUp = (e: React.PointerEvent) => {
    const dr = drag.current
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!dr) return
    usePhotoDraft.getState().endDrag(dr.moved)
    if (dr.moved) void run()
  }
  const handleProps = (kind: DragKind) => ({ onPointerDown: (e: React.PointerEvent) => startDrag(e, kind), onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: () => (drag.current = null) })

  if (!draft) return <div ref={layerRef} className="draft-layer" />
  const g = draft.geo
  const rect = g.shape === 'rectangle'
  const { point, camera, left, right, head } = pts
  const origin = rect ? camera : point
  const wedge = rect && camera && left && right ? `${camera[0]},${camera[1]} ${left[0]},${left[1]} ${right[0]},${right[1]}` : ''
  return (
    <div ref={layerRef} className="draft-layer photo-draft-layer">
      <svg className="path-svg" aria-hidden="true">
        {wedge && <polygon points={wedge} fill="rgba(126,184,247,0.22)" stroke="#7eb8f7" strokeWidth={1.5} strokeLinejoin="round" data-testid="photo-wedge" />}
        {origin && head && <line x1={origin[0]} y1={origin[1]} x2={head[0]} y2={head[1]} stroke="#7eb8f7" strokeWidth={2} />}
        {rect && camera && point && <line x1={camera[0]} y1={camera[1]} x2={point[0]} y2={point[1]} stroke="#fff" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="4 4" />}
      </svg>
      {rect && left && <div className="ov-handle ph-fov" data-testid="photo-fov-left" style={{ left: left[0], top: left[1] }} title={t('ドラッグして、左の視野を変える')} {...handleProps('left')} />}
      {rect && right && <div className="ov-handle ph-fov" data-testid="photo-fov-right" style={{ left: right[0], top: right[1] }} title={t('ドラッグして、右の視野を変える')} {...handleProps('right')} />}
      {head && <div className="ov-handle ph-heading" data-testid="photo-heading" style={{ left: head[0], top: head[1] }} title={t('ドラッグして、向き（heading）を変える')} {...handleProps('heading')} />}
      {rect && camera && (
        <div className="ov-handle ph-camera" data-testid="photo-camera" style={{ left: camera[0], top: camera[1] }} title={t('撮影位置（視点）。ドラッグして移動')} {...handleProps('camera')}>
          📷
        </div>
      )}
      {point && (
        <div className="ov-handle ph-point" data-testid="photo-point" style={{ left: point[0], top: point[1] }} title={t('写真の位置。ドラッグして移動（地図をクリックしても置けます）')} {...handleProps('point')}>
          ◎
        </div>
      )}
      {draft.preview && draft.image && <Preview draft={draft} />}
    </div>
  )
}
