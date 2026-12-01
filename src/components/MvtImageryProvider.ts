import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import {
  Credit,
  Event as CesiumEvent,
  Rectangle,
  WebMercatorTilingScheme,
  type ImageryProvider,
  type Request,
  type TileDiscardPolicy,
  type TilingScheme,
} from 'cesium'
import { VECTOR_LAYERS } from './cesiumVectorLayers'
import { batchPolygonRings, decimateRing } from './mvtGeometry'

const TILE_SIZE = 256

/**
 * 同時に処理するタイルの上限（取得 + パース + 描画）。超えたら requestImage は undefined を返し、Cesium が後でやり直す
 * （Cesium は、画面に必要なタイルを優先度順に再要求するので、不要になったタイルは要求されず、必要なものが先に処理される）。
 * 傾けた視点では地平線までのタイルが必要になり、制限が無いと数十タイルが同時に走って、メインスレッドを塞いでいた（計測: 12 秒に 94 タイル・長いタスク 17 回）
 */
export const MAX_INFLIGHT_TILES = 6
/** 1 回の fill / stroke に含める点の上限。密集地の building は 1 地物が十万点になり、1 回の fill で数百 ms かかる（計測） */
const MAX_POINTS_PER_FILL = 3000
/** 画面上（256 px のタイル）でこれ未満の間隔の点は間引く（px） */
const MIN_POINT_SPACING_PX = 0.5
/** 1 フレームあたり、パース + 描画に使ってよい時間（ms）。超えたら残りは次のフレームへ（最低 1 タイルは処理する） */
export const FRAME_BUDGET_MS = 8

/**
 * 取得が終わったタイルの、パース + 描画の待ち行列。1 タイルの描画を、地物ごとに区切った段階（ジェネレーター）として扱い、
 * 1 フレームに時間予算の範囲だけ進める。低いズームのタイルは、1 枚の描画だけで数百 ms かかることがあり（計測）、
 * 1 タイルを丸ごと処理するとフレームが止まるため。
 */
const renderQueue: { gen: Generator<void>; done: () => void; fail: (e: unknown) => void }[] = []
let pumping = false
function pump(): void {
  if (pumping) return
  pumping = true
  requestAnimationFrame(() => {
    pumping = false
    const t0 = performance.now()
    while (renderQueue.length > 0 && performance.now() - t0 < FRAME_BUDGET_MS) {
      const job = renderQueue[0]
      try {
        // 予算の中で、できるだけ進める（最低でも 1 段階は進む）
        let finished = false
        do {
          finished = !!job.gen.next().done
        } while (!finished && performance.now() - t0 < FRAME_BUDGET_MS)
        if (finished) {
          renderQueue.shift()
          job.done()
        }
      } catch (e) {
        renderQueue.shift()
        job.fail(e)
      }
    }
    if (renderQueue.length > 0) pump()
  })
}
/** 段階的な描画 gen を、フレームごとの時間予算の中で最後まで進める */
function inBudget(gen: Generator<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    renderQueue.push({ gen, done: resolve, fail: reject })
    pump()
  })
}

interface Options {
  /** {z}/{x}/{y} を含むタイル URL テンプレート */
  urlTemplate: string
  maximumLevel: number
  credit: string
}

/**
 * Cesium は MVT をネイティブに描画できないため、ベクタータイルを Canvas 2D に
 * 描いてイメージャリとして返す ImageryProvider。
 *
 * 1 タイルにつき pbf を 1 回だけパースし、VECTOR_LAYERS の全ソースレイヤーを
 * 定義順に描く。ソースレイヤーごとにプロバイダを分けるとタイルを層の数だけ
 * パースすることになるため、この方式にしている。
 */
export class MvtImageryProvider implements ImageryProvider {
  readonly tileWidth = TILE_SIZE
  readonly tileHeight = TILE_SIZE
  readonly minimumLevel = 0
  readonly maximumLevel: number
  readonly tilingScheme: TilingScheme = new WebMercatorTilingScheme()
  readonly rectangle: Rectangle
  readonly errorEvent = new CesiumEvent()
  readonly credit: Credit
  readonly hasAlphaChannel = true
  readonly tileDiscardPolicy = undefined as unknown as TileDiscardPolicy
  readonly proxy = undefined as unknown as ImageryProvider['proxy']
  readonly defaultAlpha = undefined
  readonly defaultNightAlpha = undefined
  readonly defaultDayAlpha = undefined
  readonly defaultBrightness = undefined
  readonly defaultContrast = undefined
  readonly defaultHue = undefined
  readonly defaultSaturation = undefined
  readonly defaultGamma = undefined
  readonly defaultMinificationFilter = undefined
  readonly defaultMagnificationFilter = undefined
  readonly ready = true
  readonly readyPromise = Promise.resolve(true)

  private readonly urlTemplate: string

  constructor(options: Options) {
    this.urlTemplate = options.urlTemplate
    this.maximumLevel = options.maximumLevel
    this.credit = new Credit(options.credit, true)
    this.rectangle = this.tilingScheme.rectangle
  }

  getTileCredits(): Credit[] {
    return []
  }

  pickFeatures(): undefined {
    return undefined
  }

  private inflight = 0

  /** 上限に達しているときは undefined（Cesium が後でやり直す）。それ以外は、取得 → 予算内でパース・描画 */
  requestImage(x: number, y: number, level: number, _request?: Request): Promise<HTMLCanvasElement> | undefined {
    if (this.inflight >= MAX_INFLIGHT_TILES) return undefined
    this.inflight++
    return this.render(x, y, level).finally(() => {
      this.inflight--
    })
  }

  private async render(x: number, y: number, level: number): Promise<HTMLCanvasElement> {
    const url = this.urlTemplate
      .replace('{z}', String(level))
      .replace('{x}', String(x))
      .replace('{y}', String(y))

    const canvas = document.createElement('canvas')
    canvas.width = TILE_SIZE
    canvas.height = TILE_SIZE
    const ctx = canvas.getContext('2d')

    const response = await fetch(url)
    // データのないタイルは 404 を返す。透明なタイルとして扱う
    if (!ctx || !response.ok) return canvas

    const buf = await response.arrayBuffer()
    // パースと描画は 1 タイルを 1 まとまりにして、フレームの時間予算の中で行う
    await inBudget(this.draw(ctx, buf, level))
    return canvas
  }

  /** 地物 1 つを描くたびに yield する（呼び出し側が、フレームの時間予算で区切る） */
  private *draw(ctx: CanvasRenderingContext2D, buf: ArrayBuffer, level: number): Generator<void> {
    const tile = new VectorTile(new PbfReader(buf))

    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'

    for (const spec of VECTOR_LAYERS) {
      if (level < spec.minZoom) continue
      const layer = tile.layers[spec.sourceLayer]
      if (!layer) continue

      const scale = TILE_SIZE / layer.extent
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i)
        const style = spec.style(feature.properties)
        if (!style.fillStyle && !style.strokeStyle) continue

        const geometry = feature.loadGeometry()
        // ポリゴンは外環ごとに塊へ分け（1 回の fill を小さくして、塊の間でフレームを譲れる）、それ以外は全体で 1 塊
        const batches = feature.type === 3 ? batchPolygonRings(geometry, MAX_POINTS_PER_FILL) : [geometry]
        for (const rings of batches) {
          ctx.beginPath()
          for (const ring of rings) {
            // 画面上で 0.5 px に満たない間隔の点は間引く（見た目は変わらず、点が大きく減る）
            const pts = decimateRing(ring, scale, MIN_POINT_SPACING_PX, feature.type === 3)
            pts.forEach(([px, py], index) => {
              if (index === 0) ctx.moveTo(px, py)
              else ctx.lineTo(px, py)
            })
            // ポリゴンはリングを閉じる（MVT の geometry type 3）
            if (feature.type === 3 && pts.length > 0) ctx.closePath()
          }
          if (style.fillStyle) {
            ctx.fillStyle = style.fillStyle
            ctx.fill()
          }
          if (style.strokeStyle) {
            ctx.strokeStyle = style.strokeStyle
            ctx.lineWidth = style.lineWidth ?? 1
            ctx.stroke()
          }
          yield
        }
      }
    }
  }
}
