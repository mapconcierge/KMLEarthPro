// Service Worker（public/app-sw.js。scripts/build-app-sw.mjs が生成）の登録と、GroundOverlay のタイル要求の受け口。
//
// SW は 2 つの役目を持つ: ① coi-serviceworker（GitHub Pages でクロスオリジン分離にする）、
// ② Navara の raster-tile への GroundOverlay のタイル中継（src/sw/tile-relay.js）。
// ① は本番の初回だけ index.html の script タグから登録される。開発サーバーは HTTP ヘッダーで最初から分離されるので、
// ① は登録されず、② のためにここで登録する（本番では登録済みの同じ SW なので無害）。

const BASE = import.meta.env.BASE_URL

/** オーバーレイのタイルの URL（SW が横取りする）。{z}/{x}/{y} は Navara が埋める */
export const overlayTileUrl = (id: string) => `${location.origin}${BASE}__ov/${encodeURIComponent(id)}/{z}/{x}/{y}.png`

/** タイル（PNG の ArrayBuffer）を返す。持ち主ではない・描く必要が無いときは null */
export type TileHandler = (tile: { z: number; x: number; y: number }) => Promise<ArrayBuffer | null>

const owners = new Map<string, TileHandler>()

/** この id のタイル要求に応える持ち主になる。戻り値は解除する関数 */
export function registerOverlayOwner(id: string, handler: TileHandler): () => void {
  owners.set(id, handler)
  return () => void owners.delete(id)
}

/** SW からのタイル要求（`{ type: 'ov-tile', id, z, x, y }` と MessageChannel のポート）に応える */
function onMessage(e: MessageEvent): void {
  const m = e.data as { type?: string; id?: string; z?: number; x?: number; y?: number } | null
  if (m?.type !== 'ov-tile' || !e.ports[0]) return
  const port = e.ports[0]
  const handler = m.id !== undefined ? owners.get(m.id) : undefined
  if (!handler) {
    port.postMessage(null) // 持ち主ではない（他のタブの id）
    return
  }
  handler({ z: m.z!, x: m.x!, y: m.y! }).then(
    (buf) => (buf ? port.postMessage(buf, [buf]) : port.postMessage(null)),
    () => port.postMessage(null),
  )
}

/** SW の準備を待つ時間の上限（ms）。有効にならない環境（登録がブロックされる等）では `ready` が永遠に解決されない。その間、Navara の KML 全体の描画を止めないための歯止め */
export const SW_TIMEOUT_MS = 10_000

let ready: Promise<boolean> | undefined

/**
 * SW を登録して、タイルを横取りできる状態になるまで待つ。戻り値は使えるか（false なら、Navara のオーバーレイは諦める）。
 * 使えない場合: SW 非対応・セキュアでないコンテキスト（HTTPS か localhost 以外）・登録の失敗・ブロック・横取りされない。
 * 起動の確認は、`__ov/ping/0/0/0.png` を取得して PNG が返る（SW が横取りした）ことで行う
 */
export function ensureAppServiceWorker(timeoutMs = SW_TIMEOUT_MS): Promise<boolean> {
  ready ??= withTimeout(setup(), timeoutMs)
  return ready
}

function withTimeout(p: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[SW] Service Worker が ${ms / 1000} 秒以内に使える状態になりませんでした（登録がブロックされている可能性があります）`)
      resolve(false)
    }, ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

async function setup(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return false
  try {
    navigator.serviceWorker.addEventListener('message', onMessage)
    await navigator.serviceWorker.register(`${BASE}app-sw.js`, { scope: BASE })
    await navigator.serviceWorker.ready
    // 初回は、有効になってもページがまだ制御下に入っていないことがある（clients.claim() の完了待ち）
    if (!navigator.serviceWorker.controller) {
      await Promise.race([
        new Promise<void>((r) => navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true })),
        new Promise<void>((r) => setTimeout(r, 4000)),
      ])
    }
    const res = await fetch(`${BASE}__ov/ping/0/0/0.png`, { cache: 'no-store' })
    return res.ok && (res.headers.get('content-type') ?? '').startsWith('image/png')
  } catch (err) {
    console.warn('[SW] Service Worker を使えません:', err)
    return false
  }
}
