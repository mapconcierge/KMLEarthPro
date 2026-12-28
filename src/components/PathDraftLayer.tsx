import { useEffect, useRef, useState } from 'react'
import { midpoint } from '../kml/path'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { usePathDraft } from '../store/pathDraftStore'
import { t } from '../i18n'

type Pt = [number, number] | null

/** 地図のキャンバス（地図の領域の中）か。ボタン・ダイアログ・点のハンドルなどは対象外 */
const isMapCanvas = (t: EventTarget | null): boolean => t instanceof HTMLCanvasElement && !!t.closest('.map-area')

/** クリックとみなす、移動量（px）と時間（ms）の上限。これを超えたら、地図のドラッグ（パン・回転） */
const CLICK_MOVE_PX = 5
const CLICK_MS = 500

const mapRect = () => document.querySelector('.map-area')!.getBoundingClientRect()
const accessOf = () => useCameraStore.getState().access[useEngineStore.getState().engine]

/**
 * パスの編集の層（地図の上に重ねる SVG/HTML。エンジンを問わず、同じ見た目・同じ操作）。
 * - 地図をクリックすると、点を末尾に追加する（5 px 未満・500 ms 未満の動き＝クリック。それ以上は、地図のドラッグなので、点を足さない）
 * - 点はドラッグで動かせる（クリックで選択・右クリックで削除）。線分の中点のハンドルは、ドラッグ（またはクリック）で、そこに点を挿入する
 * 位置は、いまのエンジンの project で毎フレーム求める。層そのものは入力を受けず、点・中点のハンドルだけが入力を受ける（地図のパン・回転を妨げない）
 */
export default function PathDraftLayer() {
  const draft = usePathDraft((s) => s.draft)
  const engine = useEngineStore((s) => s.engine)
  const layerRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Pt[]>([])
  const active = !!draft

  // 編集中だけ、地図の上で十字のカーソルにする
  useEffect(() => {
    if (!active) return
    const area = document.querySelector('.map-area')
    area?.classList.add('path-editing')
    return () => area?.classList.remove('path-editing')
  }, [active])

  // 毎フレーム、点の画面位置を求める（カメラの移動・エンジンの切替に追従）
  useEffect(() => {
    if (!active) {
      setPos([])
      return
    }
    let raf = 0
    const tick = () => {
      const d = usePathDraft.getState().draft
      const project = accessOf()?.project
      const next: Pt[] = d && project ? d.points.map((p) => project(p.lng, p.lat, p.height)) : []
      setPos((prev) => (prev.length === next.length && prev.every((q, i) => (q === next[i]) || (q && next[i] && q[0] === next[i]![0] && q[1] === next[i]![1])) ? prev : next))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active, engine])

  // 地図のクリック（キャンバス上で、ほとんど動かさずに離した）で、点を追加する。ドラッグは、そのまま地図の操作
  useEffect(() => {
    if (!active) return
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
      const last = usePathDraft.getState().draft?.points.at(-1)
      void accessOf()
        ?.unproject?.(e.clientX - r.left, e.clientY - r.top, last ? [last.lng, last.lat] : undefined)
        .then((hit) => hit && usePathDraft.getState().addPoint({ lng: hit.lng, lat: hit.lat, height: hit.height }))
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
    }
  }, [active])

  // 点のドラッグ（つかんだ位置のずれを保つ。処理中は最新の目標だけ覚えて、終わったら続ける）
  const drag = useRef<{ index: number; dx: number; dy: number; sx: number; sy: number; moved: boolean; begun: boolean } | null>(null)
  // 最後につかんだ点（離したあとも、取得中の位置を、その点へ反映し終えるまで覚えておく）
  const dragIndex = useRef(0)
  const busy = useRef(false)
  const latest = useRef<[number, number] | null>(null)
  // 離したあとに、正確な位置へ直す（ドラッグ中は、標高の取得を待たない fast で追従する）
  const lastTarget = useRef<[number, number] | null>(null)
  const needSettle = useRef(false)
  const run = async () => {
    if (busy.current) return
    busy.current = true
    try {
      while (latest.current) {
        const target = latest.current
        latest.current = null
        const d = usePathDraft.getState().draft
        const i = dragIndex.current
        const p = d?.points[i]
        const hit = p ? await accessOf()?.unproject?.(target[0], target[1], [p.lng, p.lat], { fast: true }) : null
        if (hit) usePathDraft.getState().movePoint(i, { lng: hit.lng, lat: hit.lat, height: hit.height })
      }
      // 離したあと: 最後の位置を、標高の取得を待って正確に直す（動かし直されていたら、やめる）
      if (!drag.current && needSettle.current && lastTarget.current) {
        needSettle.current = false
        const i = dragIndex.current
        const p = usePathDraft.getState().draft?.points[i]
        const hit = p ? await accessOf()?.unproject?.(lastTarget.current[0], lastTarget.current[1], [p.lng, p.lat]) : null
        if (hit && !drag.current && !latest.current) usePathDraft.getState().movePoint(i, { lng: hit.lng, lat: hit.lat, height: hit.height })
      }
    } finally {
      busy.current = false
    }
  }
  const startDrag = (e: React.PointerEvent, index: number, begun: boolean) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = layerRef.current!.getBoundingClientRect()
    const p = pos[index]
    dragIndex.current = index
    drag.current = { index, dx: p ? e.clientX - r.left - p[0] : 0, dy: p ? e.clientY - r.top - p[1] : 0, sx: e.clientX, sy: e.clientY, moved: false, begun }
    e.preventDefault()
  }

  if (!draft) return <div ref={layerRef} className="draft-layer" />
  const style = draft.style
  const pts = pos.map((p, i) => (p ? ([i, p] as const) : null)).filter((x): x is readonly [number, [number, number]] => !!x)
  const poly = pts.map(([, p]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  // ポリゴンは、3 点以上で閉じる（最後の点と最初の点がつながる）。塗りと輪郭は、スタイルのオン/オフに従う
  const closed = draft.shape === 'polygon' && pts.length >= 3 && pts.length === draft.points.length
  const n = draft.points.length

  return (
    <div ref={layerRef} className="draft-layer path-layer">
      <svg className="path-svg" aria-hidden="true">
        {closed && style.fill && <polygon points={poly} fill={style.fillColor} fillOpacity={style.fillOpacity} stroke="none" data-testid="path-fill" />}
        {pts.length >= 2 && (closed ? (style.outline ? <polygon points={poly} fill="none" stroke="#000" strokeOpacity={0.45} strokeWidth={style.width + 2} strokeLinejoin="round" /> : null) : <polyline points={poly} fill="none" stroke="#000" strokeOpacity={0.45} strokeWidth={style.width + 2} strokeLinejoin="round" strokeLinecap="round" />)}
        {pts.length >= 2 &&
          (closed ? (
            style.outline ? <polygon points={poly} fill="none" stroke={style.color} strokeOpacity={style.opacity} strokeWidth={style.width} strokeLinejoin="round" data-testid="path-line" /> : null
          ) : (
            <polyline points={poly} fill="none" stroke={style.color} strokeOpacity={style.opacity} strokeWidth={style.width} strokeLinejoin="round" strokeLinecap="round" data-testid="path-line" />
          ))}
      </svg>
      {/* 中点（挿入のハンドル）。ドラッグ（またはクリック）で、そこに点を入れる */}
      {draft.points.slice(0, closed ? n : -1).map((a, i) => {
        const next = (i + 1) % n // ポリゴンの最後の辺は、最後の点から最初の点へ（挿入は、末尾の位置）
        const p = pos[i]
        const q = pos[next]
        if (!p || !q) return null
        return (
          <div
            key={`m${i}`}
            className="path-mid"
            data-testid="path-mid"
            title={t('ドラッグして点を挿入')}
            style={{ left: (p[0] + q[0]) / 2, top: (p[1] + q[1]) / 2 }}
            onPointerDown={(e) => {
              const at = i + 1 // 次の点の手前（ポリゴンの最後の辺なら、末尾）
              usePathDraft.getState().insertPoint(at, midpoint(a, draft.points[next]))
              startDrag(e, at, true)
            }}
            onPointerMove={(e) => onMove(e)}
            onPointerUp={(e) => onUp(e)}
            onPointerCancel={() => (drag.current = null)}
          />
        )
      })}
      {/* 点（頂点）。ドラッグで移動・クリックで選択・右クリックで削除 */}
      {pts.map(([i, p]) => (
        <div
          key={`v${i}`}
          className={`path-vertex${draft.selected === i ? ' selected' : ''}${i === 0 ? ' first' : ''}${draft.shape === 'line' && i === draft.points.length - 1 && i > 0 ? ' last' : ''}`}
          data-testid="path-vertex"
          title={t('点 {0}（ドラッグで移動・右クリックで削除）', i + 1)}
          style={{ left: p[0], top: p[1] }}
          onPointerDown={(e) => {
            usePathDraft.getState().select(i)
            usePathDraft.getState().beginMove()
            startDrag(e, i, false)
          }}
          onPointerMove={(e) => onMove(e)}
          onPointerUp={(e) => onUp(e)}
          onPointerCancel={() => (drag.current = null)}
          onContextMenu={(e) => {
            e.preventDefault()
            usePathDraft.getState().deletePoint(i)
          }}
        />
      ))}
    </div>
  )

  function onMove(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true
    if (!d.moved) return
    const r = layerRef.current!.getBoundingClientRect()
    latest.current = [e.clientX - r.left - d.dx, e.clientY - r.top - d.dy]
    lastTarget.current = latest.current
    needSettle.current = true
    void run()
  }

  function onUp(e: React.PointerEvent) {
    const d = drag.current
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    // 点のつかみ（begun=false）は、動かさなかったら、積んだ 1 手を取り消す（クリックで選択しただけ）。中点の挿入は、挿入の 1 手を残す
    if (d && !d.begun) usePathDraft.getState().endMove(d.moved)
    if (d?.moved) void run() // 離したあと、正確な位置へ直す（処理中なら、終わったあとに）
  }
}
