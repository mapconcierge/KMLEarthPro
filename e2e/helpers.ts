import { expect, type Page } from '@playwright/test'

// Navara のオーバーレイの E2E 用の共通処理（groundoverlay.e2e.ts と同じ考え方。画面座標とスクリーンショットの色で確かめる）

export type Pt = [number, number]
export type Corners = [Pt, Pt, Pt, Pt] // 左上・右上・右下・左下（経度, 緯度）

export const poseOf = (page: Page, engine: string) =>
  page.evaluate((e) => (window as any).__kmlEarthPro.camera.getState().access[e]?.get() ?? null, engine)

export const setPose = (page: Page, engine: string, pose: Record<string, number>) =>
  page.evaluate(([e, p]) => (window as any).__kmlEarthPro.camera.getState().access[e].set(p), [engine, pose] as const)

export async function dropText(page: Page, name: string, text: string) {
  await page.evaluate(([n, t]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([t], n))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, [name, text])
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
}

export async function dropBytes(page: Page, name: string, bytes: Buffer) {
  await page.evaluate(([n, b]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n))
    document.querySelector('.map-view')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, [name, bytes.toString('base64')])
  await expect(page.locator('.kml-entry').first()).toBeVisible({ timeout: 30_000 })
}

/** MapLibre がカメラを置き終えるのを待つ（姿勢が 1 秒以上動かない） */
export async function settle(page: Page, engine: string) {
  let prev = ''
  await expect
    .poll(async () => {
      const cur = JSON.stringify(await poseOf(page, engine))
      const stable = cur === prev
      prev = cur
      await page.waitForTimeout(1000)
      return stable
    }, { timeout: 60_000 })
    .toBe(true)
}

/** MapLibre の姿勢を引き継いだ状態で、別のエンジンへ切り替え、姿勢が揃うのを待つ */
export async function switchEngine(page: Page, id: string, label: string, wait = 6000) {
  const ref = await poseOf(page, '2d-maplibre')
  await page.getByText(label, { exact: false }).first().click()
  await expect
    .poll(async () => {
      const p = await poseOf(page, id)
      return p && Math.abs(p.lng - ref.lng) < 1e-3 && Math.abs(p.lat - ref.lat) < 1e-3 && Math.abs(p.height - ref.height) / ref.height < 0.01
    }, { timeout: 90_000, intervals: [1000] })
    .toBe(true)
  await page.waitForTimeout(wait)
}

export type RGB = [number, number, number]
/** Navara は描画全体で色がくすむ（純赤 255,0,0 → 221,92,73 など）ので、色相の優勢で判定する */
export const isRedish = (c: number[] | null) => !!c && c[0] > c[1] + 50 && c[0] > c[2] + 50
export const isBluish = (c: number[] | null) => !!c && c[2] > c[0] + 50 && c[2] > c[1] + 30
export const isGreenish = (c: number[] | null) => !!c && c[1] > c[0] + 30 && c[1] > c[2] + 40

/** 4 隅の画面座標と、その内側の (u, v) 点の画面の色（スクリーンショットから）。u: 左→右、v: 上→下 */
export async function sampleOverlay(page: Page, engine: string, corners: Corners, uv: [number, number][], groundHeight = 40) {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ({ engine, corners, uv, shot, h }) => {
      const access = (window as any).__kmlEarthPro.camera.getState().access[engine]
      const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
      const rect = canvas.getBoundingClientRect()
      const px: ([number, number] | null)[] = corners.map(([lng, lat]: [number, number]) => access.project(lng, lat, h))
      if (px.some((p) => !p)) return { corners: px, colors: [] as (number[] | null)[], inside: 0 }
      const img = new Image()
      img.src = 'data:image/png;base64,' + shot
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const k = img.width / window.innerWidth
      let inside = 0
      const colors = uv.map(([u, v]: [number, number]) => {
        const [tl, tr, br, bl] = px as [number, number][]
        const x = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0])
        const y = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1])
        const sx = (rect.left + x) * k, sy = (rect.top + y) * k
        if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) return null
        inside++
        return Array.from(ctx.getImageData(Math.round(sx), Math.round(sy), 1, 1).data.slice(0, 3))
      })
      return { corners: px, colors, inside }
    },
    { engine, corners, uv, shot, h: groundHeight },
  )
}

// 画像内の点。左半分（u<0.5）は赤、右半分は青、左上（u<0.25, v<0.25）は緑（fixtures の画像）
export const RED_UV: [number, number][] = [0.1, 0.2, 0.3, 0.4].flatMap((u) => [0.4, 0.6, 0.8].map((v) => [u, v] as [number, number]))
export const BLUE_UV: [number, number][] = [0.6, 0.7, 0.8, 0.9].flatMap((u) => [0.2, 0.4, 0.6, 0.8].map((v) => [u, v] as [number, number]))
export const GREEN_UV: [number, number][] = [[0.08, 0.08], [0.15, 0.1], [0.1, 0.18], [0.2, 0.15]]

/** 画像内の赤・青・緑の点が、期待の色（色相）で画面に出ているかを数える */
export async function countColors(page: Page, engine: string, corners: Corners) {
  const r = await sampleOverlay(page, engine, corners, [...RED_UV, ...BLUE_UV, ...GREEN_UV])
  const red = r.colors.slice(0, RED_UV.length).filter(isRedish).length
  const blue = r.colors.slice(RED_UV.length, RED_UV.length + BLUE_UV.length).filter(isBluish).length
  const green = r.colors.slice(RED_UV.length + BLUE_UV.length).filter(isGreenish).length
  return { corners: r.corners, red, blue, green, redN: RED_UV.length, blueN: BLUE_UV.length, greenN: GREEN_UV.length }
}

/**
 * 画面の中のオーバーレイ（赤・青・緑っぽい画素）の「穴」の割合。画素のある行ごとに、いちばん左と右の画像色の画素の間（スパン）を見て、
 * そこ（縁のぼけを除いた内側）にある画像色でない画素の割合を返す。地形に貼れていなければ（地形が画像を突き抜けると）穴だらけになる。
 * overlayPixels は画像色の画素の総数（描かれているかの確認用）
 */
export async function overlayHoles(page: Page, yRange: [number, number] = [0, 1]): Promise<{ overlayPixels: number; holeFraction: number }> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async ([shot, yRange]) => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const r = canvas.getBoundingClientRect()
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const k = img.width / window.innerWidth
    const fullH = Math.round((r.height - 80) * k)
    // 見る帯（画面の高さの割合）。遠景の地形（茶色など彩度の高いもの）や空を含めると、行のスパンが画面全体に広がって誤る
    const x0 = Math.round(r.left * k), y0 = Math.round(r.top * k + fullH * (yRange as number[])[0]), w = Math.round(r.width * k), h = Math.round(fullH * ((yRange as number[])[1] - (yRange as number[])[0]))
    const d = ctx.getImageData(x0, y0, w, h).data
    // 画像の色は彩度が高い（赤・青・緑と、その境目の紫）。基図や地形（淡いベージュ・灰色）は彩度が低い。
    // 色相ではなく彩度で見るのは、粗い画像の赤と青の境目が数 px ぼけて、中間の紫が赤・青の判定から外れるため
    const colored = (i: number) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) >= 40
    let overlayPixels = 0, span = 0, holes = 0
    for (let y = 0; y < h; y++) {
      let left = -1, right = -1
      for (let x = 0; x < w; x++) if (colored((y * w + x) * 4)) { if (left < 0) left = x; right = x; overlayPixels++ }
      // 縁は、見ているズームのタイルの解像度でぼやける（ぼけた画素は画像色に数えられない）ので、縁から 12 px 内側だけを数える
      if (left < 0 || right - left < 30) continue
      for (let x = left + 12; x <= right - 12; x++) { span++; if (!colored((y * w + x) * 4)) holes++ }
    }
    return { overlayPixels, holeFraction: span ? holes / span : 1 }
  }, [shot, yRange] as const)
}

/** 画面の地図の領域にある、画像色（赤っぽい・青っぽい・緑っぽい）の画素数。開発用の窓口（カメラ）が無い本番ビルドの確認用 */
export async function countOverlayPixels(page: Page): Promise<{ red: number; blue: number; green: number; yellow: number }> {
  const shot = (await page.screenshot()).toString('base64')
  return page.evaluate(async (shot) => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 0)!
    const r = canvas.getBoundingClientRect()
    const img = new Image()
    img.src = 'data:image/png;base64,' + shot
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const k = img.width / window.innerWidth
    const d = ctx.getImageData(Math.round(r.left * k), Math.round(r.top * k), Math.round(r.width * k), Math.round((r.height - 80) * k)).data
    let red = 0, blue = 0, green = 0, yellow = 0
    for (let i = 0; i < d.length; i += 4) {
      const R = d[i], G = d[i + 1], B = d[i + 2]
      if (R > 200 && G > 200 && B < 80) yellow++
      if (R > G + 50 && R > B + 50) red++
      else if (B > R + 50 && B > G + 30) blue++
      else if (G > R + 30 && G > B + 40) green++
    }
    return { red, blue, green, yellow }
  }, shot)
}
