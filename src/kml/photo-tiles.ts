import { baseLevel, levelForView, levelSize, levelTiles, tileContent, tileVolume, visibleTiles, type PanoView, type Pyramid, type Tile } from './photo-pyramid'
import type { PanoRenderer } from './photo-pano-gl'
import type { FullVolume } from './photo-geometry'

/** ImagePyramid のタイルの読み込み（ブラウザ専用）。url は、タイルの番号から、解決済みの URL を返す */
export type TileUrl = (tile: Tile) => string | undefined

/** 同時に読むタイルの数、GPU に残すタイルの数、1 画面で読むタイルの数の上限 */
const PARALLEL = 8
const KEEP = 256
const PER_VIEW = 160
/** 矩形の写真を 1 枚にまとめるときの、長い辺の上限（px） */
const COMPOSE_MAX = 4096

const keyOf = (t: Tile) => `${t.level}/${t.x}/${t.y}`

/**
 * タイル 1 枚を読み、写真が入っている部分だけを切り出す（余白が、端に黒くにじまないように）。
 * cors は、WebGL のテクスチャにするとき。矩形の写真は 2D の canvas に描くだけなので、CORS を許可しないサーバーでも表示できる
 */
function loadTile(p: Pyramid, tile: Tile, url: string, cors: boolean): Promise<HTMLCanvasElement | HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    if (cors) img.crossOrigin = 'anonymous'
    img.onerror = () => reject(new Error(url))
    img.onload = () => {
      const c = tileContent(p, tile)
      // 端のタイルが、余白を付けずに小さく作られている場合は、そのまま使う
      const w = Math.min(Math.max(1, Math.floor(c.width)), img.naturalWidth)
      const h = Math.min(Math.max(1, Math.floor(c.height)), img.naturalHeight)
      if (w === img.naturalWidth && h === img.naturalHeight) return resolve(img)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')!.drawImage(img, 0, p.origin === 'upperLeft' ? 0 : img.naturalHeight - h, w, h, 0, 0, w, h)
      resolve(canvas)
    }
    img.src = url
  })
}

/** 全周写真の、見ている範囲のタイルを読んで、レンダラーに貼る */
export class PanoTiles {
  private loaded = new Map<string, Tile>() // 古い順（使うたびに末尾へ）
  private loading = new Set<string>()
  private failed = new Set<string>()
  private queue: Tile[] = []
  private wanted = new Set<string>()
  private disposed = false
  level = 0

  constructor(
    private renderer: PanoRenderer,
    private pyramid: Pyramid,
    private shape: 'sphere' | 'cylinder',
    private volume: FullVolume,
    private url: TileUrl,
    private changed: () => void,
    private unreadable: () => void,
  ) {}

  /** 見回し・拡大・画面の大きさが変わったら呼ぶ。読む順番は、全体（粗いレベル）→ 画面の中心に近いタイル */
  update(view: PanoView): void {
    const { pyramid: p, shape, volume } = this
    const base = baseLevel(p)
    let level = levelForView(p, volume, view)
    let near = visibleTiles(p, level, shape, volume, view)
    while (near.length > PER_VIEW && level > base) near = visibleTiles(p, --level, shape, volume, view)
    this.level = level
    const tiles = [...levelTiles(p, base), ...(level > base ? near : [])]
    this.wanted = new Set(tiles.map(keyOf))
    for (const k of this.wanted) {
      const t = this.loaded.get(k)
      if (t) {
        this.loaded.delete(k)
        this.loaded.set(k, t)
      }
    }
    this.queue = tiles.filter((t) => !this.loaded.has(keyOf(t)) && !this.loading.has(keyOf(t)) && !this.failed.has(keyOf(t)))
    this.pump()
  }

  get count(): number {
    return this.loaded.size
  }

  private pump(): void {
    while (!this.disposed && this.loading.size < PARALLEL && this.queue.length) {
      const tile = this.queue.shift()!
      const key = keyOf(tile)
      const url = this.url(tile)
      if (!url) {
        this.fail(key)
        continue
      }
      this.loading.add(key)
      loadTile(this.pyramid, tile, url, true)
        .then((image) => {
          if (this.disposed) return
          this.renderer.addPatch(key, image, tileVolume(this.pyramid, tile, this.shape, this.volume), tile.level)
          this.loaded.set(key, tile)
          this.evict()
          this.changed()
        })
        .catch(() => !this.disposed && this.fail(key))
        .finally(() => {
          this.loading.delete(key)
          this.pump()
        })
    }
  }

  /** 全体のレベルが 1 枚も読めないときは、知らせる（途中のタイルの欠けは、粗いレベルが見える） */
  private fail(key: string): void {
    this.failed.add(key)
    const base = levelTiles(this.pyramid, baseLevel(this.pyramid))
    if (base.every((t) => this.failed.has(keyOf(t)))) this.unreadable()
  }

  private evict(): void {
    const base = baseLevel(this.pyramid)
    for (const [key, tile] of this.loaded) {
      if (this.loaded.size <= KEEP) break
      if (tile.level === base || this.wanted.has(key)) continue
      this.loaded.delete(key)
      this.renderer.removePatch(key)
    }
  }

  dispose(): void {
    this.disposed = true
    this.queue = []
  }
}

/** 矩形の写真: 長い辺が上限以内の、いちばん細かいレベルのタイルを、1 枚にまとめる。1 枚も読めなければ Error */
export async function composePyramid(p: Pyramid, url: TileUrl, canvas: HTMLCanvasElement, alive: () => boolean): Promise<void> {
  let level = p.maxLevel
  while (level > 0 && Math.max(levelSize(p, level).width, levelSize(p, level).height) > COMPOSE_MAX) level--
  const size = levelSize(p, level)
  canvas.width = Math.max(1, Math.floor(size.width))
  canvas.height = Math.max(1, Math.floor(size.height))
  const ctx = canvas.getContext('2d')!
  const queue = levelTiles(p, level)
  let drawn = 0
  const worker = async () => {
    for (let tile = queue.shift(); tile && alive(); tile = queue.shift()) {
      const href = url(tile)
      const image = href ? await loadTile(p, tile, href, false).catch(() => null) : null
      if (!image || !alive()) continue
      const c = tileContent(p, tile)
      ctx.drawImage(image, Math.round(c.u0 * size.width), Math.round(c.v0 * size.height))
      drawn++
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  if (!drawn && alive()) throw new Error('no tiles')
}
