import type { KmlDataSource } from 'cesium'

/** この時間、アイコンの画像が届かなければ、代わりの丸を出す（届いたら、アイコンに戻す） */
const ICON_WAIT_MS = 5000

/**
 * アイコンの画像が読めないマーカーは、CesiumJS では何も見えないので、丸で代わりにする（MapLibre・Navara と同じ）。
 * 同じ画像は 1 回だけ確かめる
 */
export function fallbackMarkers(Cesium: typeof import('cesium'), ds: KmlDataSource): void {
  const byUrl = new Map<string, import('cesium').Entity[]>()
  for (const entity of ds.entities.values) {
    const image: unknown = entity.billboard?.image?.getValue(Cesium.JulianDate.now())
    const url = typeof image === 'string' ? image : (image as { url?: unknown } | undefined)?.url
    if (typeof url !== 'string') continue // 画像そのもの（canvas）は、読み込み済み
    const list = byUrl.get(url)
    if (list) list.push(entity)
    else byUrl.set(url, [entity])
  }
  for (const [url, entities] of byUrl) {
    let restore: (() => void)[] = []
    const useDot = () => {
      if (restore.length) return
      restore = entities.map((entity) => {
        const b = entity.billboard!
        const { image, width, height, scale, color } = b
        b.image = new Cesium.ConstantProperty(dot())
        b.width = b.height = new Cesium.ConstantProperty(DOT_PX)
        b.scale = new Cesium.ConstantProperty(1)
        b.color = new Cesium.ConstantProperty(Cesium.Color.WHITE)
        return () => Object.assign(b, { image, width, height, scale, color })
      })
    }
    const img = new Image()
    img.crossOrigin = 'anonymous' // CesiumJS のテクスチャは、CORS が必要
    const timer = setTimeout(useDot, ICON_WAIT_MS)
    img.onload = () => {
      clearTimeout(timer)
      for (const undo of restore) undo()
      restore = []
    }
    img.onerror = () => {
      clearTimeout(timer)
      useDot()
    }
    img.src = url
  }
}

const DOT_PX = 14
let dotImage: HTMLCanvasElement | undefined
/** 黄色い丸（黒の縁）。点（PointGraphics）は、地表に貼ると billboard と描画の枠を取り合うので、画像にする */
function dot(): HTMLCanvasElement {
  if (dotImage) return dotImage
  dotImage = document.createElement('canvas')
  dotImage.width = dotImage.height = DOT_PX * 2
  const g = dotImage.getContext('2d')!
  g.arc(DOT_PX, DOT_PX, DOT_PX - 2, 0, Math.PI * 2)
  g.fillStyle = '#ffff00'
  g.fill()
  g.lineWidth = 2
  g.strokeStyle = '#000000'
  g.stroke()
  return dotImage
}
