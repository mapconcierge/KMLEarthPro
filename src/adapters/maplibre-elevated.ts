import type { Feature, FeatureCollection } from 'geojson'
import type { Map as MlMap } from 'maplibre-gl'
import type { CameraPose } from '../kml/camera'
import { collectElevated, heightAboveGround, type ElevatedItem } from '../kml/elevated'
import { liftOffset } from '../kml/pose-projection'
import { VERTICAL_FOV_DEG } from '../kml/camera'
import type { KmlDocument } from '../kml/types'
import { featureProps, LABEL_PX } from './maplibre-kml'
import { prepareIcons, type IconGroup } from './kml-icons'

/**
 * MapLibre で、高度つきの Point・LineString・Polygon の輪郭線を描く（重ねる層）。
 * MapLibre のスタイルには、点・線を空中に置くプロパティが無い（地表に貼る・標高に沿わせるだけ）ので、
 * 地図の上に、SVG（線・落とし線・壁）と HTML（アイコン・ラベル）の層を重ねる。目印ドラフトの層（PlacemarkDraftLayer）と同じ方式。
 * 位置: 地面の点は MapLibre 自身の map.project（地形込み）、持ち上げ分は、カメラの姿勢からの投影の差（kml/pose-projection.ts）。
 * 制限: 奥行きを判定しない（山の陰に入っても、手前に見える）。Polygon の塗り・壁は fill-extrusion（maplibre-kml.ts）が描く。
 */
export interface ElevatedDeps {
  /** いまのカメラの姿勢（地図が見えていないときは null） */
  pose: () => CameraPose | null
  /** 地点の地表の標高（海抜。地形が未取得なら null） */
  terrainMsl: (lng: number, lat: number) => number | null
  /** 楕円体高への換算（ジオイド高。m） */
  geoid: () => number
  /** アイコン・線のクリック（Placemark の選択）。key は文書内の位置（FeaturePath を '/' で連結） */
  onSelect: (entryId: string, key: string) => void
}

/** 重ねる項目の上限（DOM の数を抑える）。超えたら、先頭だけ */
export const MAX_ELEVATED_ITEMS = 500

const SVG_NS = 'http://www.w3.org/2000/svg'

interface Node {
  item: ElevatedItem
  /** 点: アイコン・ラベルを入れる要素（座標に置く） */
  pin?: HTMLDivElement
  /** 点: 画像の表示高さ（px）と、hotSpot の割合（左・下から）。ラベルを置く、座標からアイコン下端までの px */
  icon?: { height: number; fx: number; fy: number; below: number }
  /** 点の落とし線・線の折れ線・Polygon の輪 */
  svg: SVGElement[]
  /** 線の extrude の壁（地面の線との間） */
  wall?: SVGPolygonElement
}

interface Entry {
  version: number
  nodes: Node[]
  keys: Set<string> | null
  /** 上限を超える文書の、描き直し（表示する集合が変わったら、その中から上限まで描く） */
  render?: () => void
}

const svgEl = <K extends 'line' | 'polyline' | 'polygon'>(tag: K) => document.createElementNS(SVG_NS, tag)

export function createElevatedLayer(map: MlMap, container: HTMLElement, deps: ElevatedDeps) {
  const root = document.createElement('div')
  root.className = 'map-elevated'
  root.setAttribute('aria-hidden', 'true')
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'map-elevated-svg')
  root.append(svg)
  container.append(root)

  const entries = new Map<string, Entry>()
  let frame = 0

  const color = (hex: string, opacity: number) => {
    const n = parseInt(hex.slice(1), 16)
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${opacity})`
  }

  /** 経緯度の、地面の画面位置と、持ち上げた画面位置（カメラの後ろなら null） */
  const place = (pose: CameraPose, w: number, h: number, lng: number, lat: number, altitude: number, mode: ElevatedItem['mode']) => {
    const g = map.project([lng, lat])
    const msl = deps.terrainMsl(lng, lat) ?? 0
    const off = liftOffset(pose, lng, lat, msl + deps.geoid(), heightAboveGround(mode, altitude, msl), w, h, VERTICAL_FOV_DEG)
    return { ground: [g.x, g.y] as [number, number], top: off ? ([g.x + off.dx, g.y + off.dy] as [number, number]) : null }
  }

  const draw = () => {
    frame = 0
    const pose = deps.pose()
    const w = container.clientWidth
    const h = container.clientHeight
    if (!pose || w === 0 || h === 0 || entries.size === 0) {
      root.style.display = 'none'
      return
    }
    root.style.display = ''
    svg.setAttribute('width', String(w))
    svg.setAttribute('height', String(h))
    for (const entry of entries.values()) {
      for (const node of entry.nodes) {
        const { item } = node
        const hidden = entry.keys ? !entry.keys.has(item.key) : false
        const pts = item.rings.map((ring) => ring.map((c) => place(pose, w, h, c[0], c[1], c[2] ?? 0, item.mode)))
        if (item.kind === 'point') {
          const p = pts[0][0]
          const pin = node.pin!
          if (hidden || !p.top) {
            pin.style.display = 'none'
            node.svg.forEach((e) => e.setAttribute('visibility', 'hidden'))
            continue
          }
          pin.style.display = ''
          pin.style.transform = `translate(${p.top[0].toFixed(1)}px, ${p.top[1].toFixed(1)}px)`
          for (const e of node.svg) {
            e.setAttribute('visibility', 'visible')
            e.setAttribute('x1', p.ground[0].toFixed(1))
            e.setAttribute('y1', p.ground[1].toFixed(1))
            e.setAttribute('x2', p.top[0].toFixed(1))
            e.setAttribute('y2', p.top[1].toFixed(1))
          }
        } else {
          const shown = !hidden && pts.every((r) => r.every((q) => q.top))
          node.svg.forEach((e, i) => {
            e.setAttribute('visibility', shown ? 'visible' : 'hidden')
            if (shown) e.setAttribute('points', pts[i].map((q) => `${q.top![0].toFixed(1)},${q.top![1].toFixed(1)}`).join(' '))
          })
          if (node.wall) {
            node.wall.setAttribute('visibility', shown ? 'visible' : 'hidden')
            if (shown) {
              // 持ち上げた線と、地面の線（逆順）で囲んだ帯
              const up = pts[0].map((q) => q.top!)
              const down = pts[0].map((q) => q.ground).reverse()
              node.wall.setAttribute('points', [...up, ...down].map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' '))
            }
          }
        }
      }
    }
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  map.on('render', schedule)
  map.on('resize', schedule)

  const clear = (entry: Entry) => {
    for (const node of entry.nodes) {
      node.pin?.remove()
      node.svg.forEach((e) => e.remove())
      node.wall?.remove()
    }
    entry.nodes = []
  }

  const select = (entryId: string, key: string) => (e: Event) => {
    e.stopPropagation()
    deps.onSelect(entryId, key)
  }

  return {
    /** 文書の高度つきの地物を、重ねる層へ（既存の分は置き換える）。アイコン画像の読み込みを待つので非同期 */
    async set(entryId: string, doc: KmlDocument, resources?: Record<string, string>, baseUrl?: string, onLateIcon?: () => void): Promise<void> {
      const entry = entries.get(entryId) ?? { version: 0, nodes: [], keys: null }
      const version = ++entry.version
      entries.set(entryId, entry)
      const items = collectElevated(doc)
      const over = items.length > MAX_ELEVATED_ITEMS
      if (over) console.warn(`[MapLibre] 高度つきの地物が ${items.length} 件あります。表示する中の先頭の ${MAX_ELEVATED_ITEMS} 件だけを描きます`)
      // 点のアイコン: 画像の大きさ・hotSpot・着色は、地表のレイヤーと同じ（prepareIcons）
      const pointFeatures: Feature[] = items
        .filter((it) => it.kind === 'point')
        .map((it) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.rings[0][0][0], it.rings[0][0][1]] }, properties: featureProps(it.name, it.style, resources, it.key, baseUrl) }))
      const fc: FeatureCollection = { type: 'FeatureCollection', features: pointFeatures }
      const groups = await prepareIcons(fc, onLateIcon)
      if (version !== entry.version) return // 読み込み中に、置き換え・削除された
      const pointOf = new Map(items.filter((it) => it.kind === 'point').map((it, i) => [it, pointFeatures[i]]))
      const render = () => {
        clear(entry)
        const keys = entry.keys
        const drawn = over ? items.filter((it) => !keys || keys.has(it.key)).slice(0, MAX_ELEVATED_ITEMS) : items
        for (const item of drawn) {
          const node: Node = { item, svg: [] }
          const style = item.style
          const lineHex = style?.line?.color?.hex ?? '#ffffff'
          const lineOp = style?.line?.color?.opacity ?? 1
          if (item.kind === 'point') {
            const p = pointOf.get(item)!.properties as ReturnType<typeof featureProps> & { iconGroup?: string; iconDisplayHeight?: number }
            const pin = document.createElement('div')
            pin.className = 'elev-pin'
            pin.dataset.testid = 'elevated-pin'
            pin.dataset.key = item.key
            const g: IconGroup | undefined = p.iconGroup ? groups.get(p.iconGroup) : undefined
            let below = 8
            if (p.iconHref && g && p.iconDisplayHeight) {
              const img = document.createElement('img')
              img.className = 'elev-icon'
              img.src = p.iconHref
              img.alt = ''
              img.draggable = false
              img.style.height = `${p.iconDisplayHeight}px`
              // hotSpot（座標に合わせる点）を、座標（pin の原点）に置く
              img.style.transform = `translate(${(-(g.anchorX + 0.5) * 100).toFixed(2)}%, ${(-(1 - (g.anchorY + 0.5)) * 100).toFixed(2)}%)`
              img.addEventListener('click', select(entryId, item.key))
              pin.append(img)
              below = g.belowPx
            } else {
              const dot = document.createElement('span')
              dot.className = 'elev-dot'
              dot.style.background = p.pointColor
              dot.addEventListener('click', select(entryId, item.key))
              pin.append(dot)
            }
            if (p.name) {
              const label = document.createElement('span')
              label.className = 'elev-label'
              label.textContent = p.name
              label.style.top = `${below + 3}px`
              label.style.fontSize = `${LABEL_PX * p.labelScale}px`
              label.style.color = p.labelColor
              label.style.opacity = String(p.labelOpacity)
              const halo = p.labelHalo
              label.style.textShadow = `-1px -1px 0 ${halo}, 1px -1px 0 ${halo}, -1px 1px 0 ${halo}, 1px 1px 0 ${halo}`
              label.addEventListener('click', select(entryId, item.key))
              pin.append(label)
            }
            root.append(pin)
            node.pin = pin
            if (item.extrude) {
              const drop = svgEl('line')
              drop.setAttribute('stroke', 'rgba(255,255,255,0.85)')
              drop.setAttribute('stroke-width', '1')
              drop.setAttribute('class', 'elev-drop')
              svg.append(drop)
              node.svg.push(drop)
            }
          } else {
            // 線・Polygon の輪: 持ち上げた折れ線（Polygon は閉じた輪）。extrude の線は、地面との間を帯で塗る
            if (item.kind === 'line' && item.extrude) {
              const wall = svgEl('polygon')
              wall.setAttribute('fill', color(lineHex, Math.min(lineOp, 1) * 0.3))
              wall.setAttribute('stroke', 'none')
              svg.append(wall)
              node.wall = wall
            }
            for (const _ring of item.rings) {
              const el = item.kind === 'polygon' ? svgEl('polygon') : svgEl('polyline')
              const outline = item.kind !== 'polygon' || style?.poly?.outline !== false
              el.setAttribute('fill', 'none')
              el.setAttribute('stroke', outline ? color(lineHex, lineOp) : 'none')
              el.setAttribute('stroke-width', String(style?.line?.width ?? 1))
              el.setAttribute('stroke-linejoin', 'round')
              el.setAttribute('class', 'elev-line')
              el.dataset.key = item.key
              el.addEventListener('click', select(entryId, item.key))
              svg.append(el)
              node.svg.push(el)
            }
          }
          entry.nodes.push(node)
        }
      }
      entry.render = over ? render : undefined
      render()
      schedule()
    },
    /** 文書を外す（読み込み中のものは、読み込み後に捨てる） */
    remove(entryId: string): void {
      const entry = entries.get(entryId)
      if (!entry) return
      entry.version++
      clear(entry)
      entries.delete(entryId)
      schedule()
    },
    /** Region（Lod）で、表示する Placemark の集合。null なら、すべて表示 */
    setVisibleKeys(entryId: string, keys: Set<string> | null): void {
      const entry = entries.get(entryId)
      if (!entry) return
      entry.keys = keys
      entry.render?.()
      schedule()
    },
    /** 描画中の項目数（E2E 用） */
    count(): number {
      return [...entries.values()].reduce((n, e) => n + e.nodes.length, 0)
    },
    redraw: schedule,
    dispose(): void {
      cancelAnimationFrame(frame)
      map.off('render', schedule)
      map.off('resize', schedule)
      for (const e of entries.values()) clear(e)
      entries.clear()
      root.remove()
    },
  }
}

export type ElevatedLayer = ReturnType<typeof createElevatedLayer>
