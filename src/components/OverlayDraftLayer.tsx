import { useEffect, useRef, useState } from 'react'
import { imageMatrix3d, moveBox, quadToTopLeftFirst, rotateBox, scaleBoxCorner, scaleBoxEdge, type LngLat, type Quad } from '../kml/georef'
import { geomQuad, type OverlayGeom } from '../kml/image-overlay'
import { registerDebug } from '../debug'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { completeGcps, useOverlayDraft } from '../store/overlayDraftStore'
import OverlayImagePanel from './OverlayImagePanel'
import { t } from '../i18n'

type Pt = [number, number] | null

/** 地図のキャンバス（地図の領域の中）か。ボタン・ダイアログ・ハンドルなどは対象外 */
const isMapCanvas = (t: EventTarget | null): boolean => t instanceof HTMLCanvasElement && !!t.closest('.map-area')
const CLICK_MOVE_PX = 5
const CLICK_MS = 500
const mapRect = () => document.querySelector('.map-area')!.getBoundingClientRect()
const accessOf = () => useCameraStore.getState().access[useEngineStore.getState().engine]
/** 回転ハンドルを、上辺の中点から外へ離す距離（px） */
const ROTATE_OFFSET_PX = 32

type DragKind = 'corner' | 'edge' | 'center' | 'rotate' | 'gcp'
interface Drag {
  kind: DragKind
  index: number
  /** つかんだ時点の範囲（矩形か 4 隅） */
  start: OverlayGeom
  /** つかんだ点の画面位置（層の座標）。つかんだ地面の点を、unproject で求めるのに使う */
  screen: [number, number]
  /** つかんだ地面の点と、ハンドルの位置（経緯度）の差。ハンドルがポインターに飛ばないように保つ */
  startHit: LngLat | null
  offset: LngLat
  moved: boolean
}

const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const mean = (ps: [number, number][]): [number, number] => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length]

/**
 * イメージ オーバーレイの編集の層（地図の上に重ねる HTML。エンジンを問わず、同じ見た目・同じ操作）。
 * - プレビュー: 画像を、4 隅の画面位置から求めた射影変換（CSS の matrix3d）で貼る（台形・回転・拡大縮小）。画像自体は入力を受けない（地図のパン・回転を妨げない）
 * - ハンドル（Google Earth Pro 方式）: 4 隅（拡大縮小）・4 辺の中点（伸縮）・中心（移動）・回転。自由変形では、4 隅を個別に動かす
 * - コントロールポイント: 地図上の点のピン（ドラッグで微調整）。画像上の点を打ったあと、地図をクリックして、対応する点を決める
 * ドラッグは、離すまで、標高の取得を待たない fast の unproject で追従し、離したあと、正確な位置に直す（目印・パスのドラッグと同じ）。
 * 位置は、いまのエンジンの project で毎フレーム求める
 */
export default function OverlayDraftLayer() {
  const draft = useOverlayDraft((s) => s.draft)
  const engine = useEngineStore((s) => s.engine)
  const layerRef = useRef<HTMLDivElement>(null)
  const [corners, setCorners] = useState<Pt[]>([])
  const [pins, setPins] = useState<Pt[]>([])
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const active = !!draft
  // E2E の確認用（開発時だけ）: 下書きの状態
  useEffect(() => registerDebug('overlay-draft', () => useOverlayDraft.getState().draft), [])

  // 毎フレーム、4 隅とコントロールポイントの画面位置を求める（カメラの移動・エンジンの切替に追従）
  useEffect(() => {
    if (!active) {
      setCorners([])
      setPins([])
      return
    }
    let raf = 0
    const same = (a: Pt[], b: Pt[]) => a.length === b.length && a.every((q, i) => q === b[i] || (q && b[i] && q[0] === b[i]![0] && q[1] === b[i]![1]))
    const tick = () => {
      const d = useOverlayDraft.getState().draft
      const project = accessOf()?.project
      if (d && project) {
        const q = d.geom ? geomQuad(d.geom) : null
        const nc: Pt[] = q ? q.map((p, i) => project(p[0], p[1], d.heights[i])) : []
        const h = (d.heights[0] + d.heights[1] + d.heights[2] + d.heights[3]) / 4
        const np: Pt[] = completeGcps(d.gcps).map((g) => project(g.lng, g.lat, h))
        setCorners((prev) => (same(prev, nc) ? prev : nc))
        setPins((prev) => (same(prev, np) ? prev : np))
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active, engine])

  // 4 隅の地表の高さ（project 用）。範囲が変わったら、少し待って取り直す（MapLibre は 0 のまま）
  const geomKey = draft?.geom ? JSON.stringify(geomQuad(draft.geom).map((p) => [Math.round(p[0] * 1e5), Math.round(p[1] * 1e5)])) : ''
  useEffect(() => {
    if (!active || !geomKey) return
    const t = setTimeout(async () => {
      const d = useOverlayDraft.getState().draft
      const access = accessOf()
      if (!d?.geom || !access?.groundHeight) return
      const q = geomQuad(d.geom)
      const hs = (await Promise.all(q.map((p) => access.groundHeight!(p[0], p[1]).catch(() => 0)))) as [number, number, number, number]
      const cur = useOverlayDraft.getState().draft
      if (cur && hs.some((h, i) => Math.abs(h - cur.heights[i]) > 0.5)) useOverlayDraft.getState().patch({ heights: hs })
    }, 250)
    return () => clearTimeout(t)
  }, [active, geomKey, engine])

  // 画像の自然な寸法（既存の GroundOverlay などで、寸法が分からないとき用）
  const imgUrl = draft?.image?.url
  useEffect(() => setNatural(null), [imgUrl])

  // コントロールポイントのモードで、未完の組（画像の点だけ）があるとき、地図のクリック（ほとんど動かさずに離した）で、地図上の点を決める
  const awaitingMap = !!draft && draft.mode === 'control-points' && draft.gcps.some((g) => g.lng === undefined)
  useEffect(() => {
    if (!awaitingMap) return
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
      const last = completeGcps(useOverlayDraft.getState().draft?.gcps ?? []).at(-1)
      void accessOf()
        ?.unproject?.(e.clientX - r.left, e.clientY - r.top, last ? [last.lng, last.lat] : undefined)
        .then((hit) => hit && useOverlayDraft.getState().setPendingMapPoint(hit.lng, hit.lat))
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    return () => {
      document.querySelector('.map-area')?.classList.remove('path-editing')
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
    }
  }, [awaitingMap])

  // ---- ドラッグ ----
  const drag = useRef<Drag | null>(null)
  const busy = useRef(false)
  const latest = useRef<[number, number] | null>(null)
  const lastTarget = useRef<[number, number] | null>(null)
  const needSettle = useRef(false)

  /** つかんだ範囲（start）を、ポインターの地面の点（hit）に合わせて動かした新しい範囲 */
  const apply = (dr: Drag, hit: LngLat, free: boolean, lockAspect: boolean): OverlayGeom | null => {
    const target: LngLat = [hit[0] + dr.offset[0], hit[1] + dr.offset[1]]
    const startQuad: Quad = geomQuad(dr.start)
    if (dr.kind === 'center') {
      const base = dr.startHit ?? hit
      const dLng = hit[0] - base[0]
      const dLat = hit[1] - base[1]
      if (dr.start.kind === 'box') return { kind: 'box', box: moveBox(dr.start.box, dLng, dLat) }
      return { kind: 'quad', quad: startQuad.map((p) => [p[0] + dLng, p[1] + dLat]) as Quad }
    }
    if (dr.kind === 'corner') {
      if (free || dr.start.kind === 'quad') {
        const q = startQuad.map((p) => [...p]) as Quad
        q[dr.index] = target
        return { kind: 'quad', quad: q }
      }
      return { kind: 'box', box: scaleBoxCorner(dr.start.box, dr.index as 0 | 1 | 2 | 3, target, lockAspect) }
    }
    if (dr.start.kind !== 'box') return null
    if (dr.kind === 'edge') return { kind: 'box', box: scaleBoxEdge(dr.start.box, dr.index as 0 | 1 | 2 | 3, target) }
    return { kind: 'box', box: rotateBox(dr.start.box, hit) }
  }

  const run = async () => {
    if (busy.current) return
    busy.current = true
    try {
      for (;;) {
        const dr = drag.current
        const access = accessOf()
        const d = useOverlayDraft.getState().draft
        if (!dr || !access?.unproject || !d) break
        // つかんだ地面の点を、最初に 1 度だけ求める（ハンドルがポインターに飛ばないよう、差を保つ）
        if (!dr.startHit) {
          const h0 = await access.unproject(dr.screen[0], dr.screen[1], undefined, { fast: true })
          if (!h0) break
          dr.startHit = [h0.lng, h0.lat]
          const q = geomQuad(dr.start)
          const anchor: LngLat =
            dr.kind === 'corner' ? q[dr.index] : dr.kind === 'edge' ? ([(q[dr.index][0] + q[(dr.index + 1) % 4][0]) / 2, (q[dr.index][1] + q[(dr.index + 1) % 4][1]) / 2] as LngLat) : dr.startHit
          dr.offset = [anchor[0] - dr.startHit[0], anchor[1] - dr.startHit[1]]
        }
        const target = latest.current
        if (!target) break
        latest.current = null
        const hit = await access.unproject(target[0], target[1], [dr.startHit[0], dr.startHit[1]], { fast: true })
        if (hit && drag.current === dr) {
          const g = apply(dr, [hit.lng, hit.lat], d.free || d.geom?.kind === 'quad', d.lockAspect)
          if (g) useOverlayDraft.getState().dragGeom(g)
        }
      }
      // 離したあと: 最後の位置を、標高の取得を待って正確に直す（動かし直されていたら、やめる）
      const dr = lastDrag.current
      if (!drag.current && needSettle.current && lastTarget.current && dr?.startHit) {
        needSettle.current = false
        const d = useOverlayDraft.getState().draft
        const hit = await accessOf()?.unproject?.(lastTarget.current[0], lastTarget.current[1], [dr.startHit[0], dr.startHit[1]])
        if (hit && d && !drag.current && !latest.current) {
          const g = apply(dr, [hit.lng, hit.lat], d.free || d.geom?.kind === 'quad', d.lockAspect)
          if (g) useOverlayDraft.getState().dragGeom(g)
        }
      }
    } finally {
      busy.current = false
    }
  }
  /** 直前にドラッグしていたもの（離したあとの、正確な位置への直しに使う） */
  const lastDrag = useRef<Drag | null>(null)

  const layerPoint = (e: React.PointerEvent): [number, number] => {
    const r = layerRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const startDrag = (e: React.PointerEvent, kind: DragKind, index = 0) => {
    const d = useOverlayDraft.getState().draft
    if (!d?.geom) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.preventDefault()
    useOverlayDraft.getState().beginDrag()
    drag.current = { kind, index, start: d.geom, screen: layerPoint(e), startHit: null, offset: [0, 0], moved: false }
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
    useOverlayDraft.getState().endDrag(dr.moved)
    if (dr.moved) void run() // 処理中なら、終わったあとに、正確な位置へ直す
  }

  // コントロールポイントのピン（地図上）のドラッグ
  const gcpDrag = useRef<{ index: number; moved: boolean; sx: number; sy: number } | null>(null)
  const gcpBusy = useRef(false)
  const gcpLatest = useRef<[number, number] | null>(null)
  const moveGcp = async () => {
    if (gcpBusy.current) return
    gcpBusy.current = true
    try {
      while (gcpLatest.current && gcpDrag.current) {
        const t = gcpLatest.current
        gcpLatest.current = null
        const i = gcpDrag.current.index
        const g = completeGcps(useOverlayDraft.getState().draft?.gcps ?? [])[i]
        const hit = g ? await accessOf()?.unproject?.(t[0], t[1], [g.lng, g.lat], { fast: true }) : null
        if (hit) useOverlayDraft.getState().moveGcpMap(i, hit.lng, hit.lat)
      }
    } finally {
      gcpBusy.current = false
    }
  }

  if (!draft) return <div ref={layerRef} className="draft-layer" />
  const geom = draft.geom
  const free = draft.free || geom?.kind === 'quad'
  const ok = geom && corners.length === 4 && corners.every((c) => c)
  const c = corners as [number, number][]
  const imgW = draft.image?.width || natural?.w || 0
  const imgH = draft.image?.height || natural?.h || 0
  const matrix = ok && imgW > 0 && imgH > 0 ? imageMatrix3d(imgW, imgH, quadToTopLeftFirst(c as [[number, number], [number, number], [number, number], [number, number]])) : null
  const center = ok ? mean(c) : null
  const topMid = ok ? mid(c[2], c[3]) : null
  const rotPos = center && topMid ? (() => {
    const dx = topMid[0] - center[0]
    const dy = topMid[1] - center[1]
    const len = Math.hypot(dx, dy) || 1
    return [topMid[0] + (dx / len) * ROTATE_OFFSET_PX, topMid[1] + (dy / len) * ROTATE_OFFSET_PX] as [number, number]
  })() : null
  const handles = draft.mode === 'handles' && ok
  const poly = ok ? c.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ') : ''
  const edgeMid = (i: number) => mid(c[i], c[(i + 1) % 4])

  return (
    <div ref={layerRef} className="draft-layer overlay-layer">
      {matrix && draft.image && (
        <img
          className="overlay-preview"
          data-testid="overlay-preview"
          src={draft.image.url}
          alt=""
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={{ width: imgW, height: imgH, transform: matrix, opacity: draft.opacity }}
        />
      )}
      {!matrix && draft.image && <img src={draft.image.url} alt="" style={{ display: 'none' }} onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />}
      {ok && (
        <svg className="path-svg" aria-hidden="true">
          <polygon points={poly} fill="none" stroke="#000" strokeOpacity={0.5} strokeWidth={3} strokeLinejoin="round" />
          <polygon points={poly} fill="none" stroke="#7eb8f7" strokeWidth={1.5} strokeLinejoin="round" data-testid="overlay-outline" />
          {handles && !free && rotPos && topMid && <line x1={topMid[0]} y1={topMid[1]} x2={rotPos[0]} y2={rotPos[1]} stroke="#7eb8f7" strokeWidth={1.5} />}
        </svg>
      )}
      {handles && (
        <>
          {c.map((p, i) => (
            <div key={`c${i}`} className="ov-handle ov-corner" data-testid="overlay-corner" data-index={i} style={{ left: p[0], top: p[1] }} title={free ? t('4 隅の 1 つをドラッグして変形') : t('隅をドラッグして拡大縮小')} onPointerDown={(e) => startDrag(e, 'corner', i)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />
          ))}
          {!free &&
            [0, 1, 2, 3].map((i) => {
              const m = edgeMid(i)
              return <div key={`e${i}`} className="ov-handle ov-edge" data-testid="overlay-edge" data-index={i} style={{ left: m[0], top: m[1] }} title={t('辺をドラッグして伸縮')} onPointerDown={(e) => startDrag(e, 'edge', i)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />
            })}
          {center && <div className="ov-handle ov-center" data-testid="overlay-center" style={{ left: center[0], top: center[1] }} title={t('ドラッグして移動')} onPointerDown={(e) => startDrag(e, 'center')} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />}
          {!free && rotPos && <div className="ov-handle ov-rotate" data-testid="overlay-rotate" style={{ left: rotPos[0], top: rotPos[1] }} title={t('ドラッグして回転')} onPointerDown={(e) => startDrag(e, 'rotate')} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />}
        </>
      )}
      {draft.mode === 'control-points' &&
        completeGcps(draft.gcps).map((_, i) => {
          const p = pins[i]
          if (!p) return null
          return (
            <div
              key={`g${i}`}
              className="ov-gcp"
              data-testid="overlay-gcp-pin"
              style={{ left: p[0], top: p[1] }}
              title={t('コントロールポイント {0}（ドラッグで微調整・右クリックで削除）', i + 1)}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                e.preventDefault()
                gcpDrag.current = { index: i, moved: false, sx: e.clientX, sy: e.clientY }
              }}
              onPointerMove={(e) => {
                const g = gcpDrag.current
                if (!g) return
                if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 2) g.moved = true
                if (!g.moved) return
                gcpLatest.current = layerPoint(e)
                void moveGcp()
              }}
              onPointerUp={(e) => {
                gcpDrag.current = null
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                useOverlayDraft.getState().removeGcp(i) // 未完の組は、いつも最後の 1 つなので、完成した組の番号は、そのまま全体の番号
              }}
            >
              {i + 1}
            </div>
          )
        })}
      {draft.mode === 'control-points' && <OverlayImagePanel />}
    </div>
  )
}

