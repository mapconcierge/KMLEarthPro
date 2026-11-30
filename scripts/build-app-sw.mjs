// public/app-sw.js（Service Worker）を生成する。
//
// 構成: [GroundOverlay のタイル中継（src/sw/tile-relay.js）] + [coi-serviceworker（third_party/、無改造）] + [COEP の設定（下の COEP_TAIL）]
// - coi-serviceworker は、GitHub Pages がレスポンスヘッダーを付けられないので、Service Worker で COOP / COEP を付けて
//   crossOriginIsolated にする（Navara の WASM が要求）。SW は 1 スコープに 1 つなので、タイル中継をこれと同じファイルに合体させる。
// - 中継を先に置くのは、先に登録した fetch 処理が respondWith するため（オーバーレイの URL だけ中継し、他は coi が処理する）。
// - coi の window 側（script タグでの読み込み時の登録・リロード）も、同じファイルに入っているので無改造で動く。
//   index.html の script タグが指すのはこのファイル。coi の本文は書き換えない（tests/build-app-sw.test.ts が確認する）。
// - COEP は、Firefox 以外では credentialless にする（COEP_TAIL）。require-corp だと、CORS も Cross-Origin-Resource-Policy も無い
//   外部画像（ScreenOverlay の <img>、バルーンの画像など）が遮断される。開発サーバー（vite の headers）は最初から credentialless で、
//   本番だけ違う設定になっていたため、開発では出るのに本番で出ない不具合になった。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const HEADER = '// 生成物（scripts/build-app-sw.mjs）。編集しないこと。src/sw/tile-relay.js + third_party/coi-serviceworker.min.js\n'

/**
 * COEP の設定。coi-serviceworker は、COEP を credentialless にするかを、ページからのメッセージで受け取る（既定は require-corp）。
 * Service Worker は止まって再起動すると、その値を失う。再起動後の最初のページ読み込みでは、文書のヘッダーを付ける時点で値が無く、
 * require-corp になってしまうので、起動のたびに、coi 自身のメッセージ処理へ合成のメッセージを送って、値を入れておく。
 * ページ側（index.html の window.coi）の判定と同じ: Firefox 以外は credentialless。Firefox は、対応を確認できていないので従来どおり
 */
export const COEP_TAIL = `
// KML Earth Pro: coi-serviceworker の COEP を、Firefox 以外では credentialless にする（上の説明は scripts/build-app-sw.mjs）
if (typeof window === 'undefined') {
  self.dispatchEvent(new MessageEvent('message', { data: { type: 'coepCredentialless', value: !/Firefox\\//.test(self.navigator.userAgent) } }))
}
`

/** 中継 → coi（無改造）→ COEP の設定、の順に連結する */
export function assembleAppSw(relay, coi) {
  return `${HEADER}${relay.trimEnd()}\n\n${coi.trimEnd()}\n${COEP_TAIL}`
}

export function buildAppSw() {
  const relay = readFileSync(join(root, 'src/sw/tile-relay.js'), 'utf-8')
  const coi = readFileSync(join(root, 'third_party/coi-serviceworker.min.js'), 'utf-8')
  mkdirSync(join(root, 'public'), { recursive: true })
  writeFileSync(join(root, 'public/app-sw.js'), assembleAppSw(relay, coi))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildAppSw()
