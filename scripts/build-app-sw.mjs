// public/app-sw.js（Service Worker）を生成する。
//
// 構成: [GroundOverlay のタイル中継（src/sw/tile-relay.js）] + [coi-serviceworker（third_party/、無改造）]
// - coi-serviceworker は、GitHub Pages がレスポンスヘッダーを付けられないので、Service Worker で COOP / COEP を付けて
//   crossOriginIsolated にする（Navara の WASM が要求）。SW は 1 スコープに 1 つなので、タイル中継をこれと同じファイルに合体させる。
// - 中継を先に置くのは、先に登録した fetch 処理が respondWith するため（オーバーレイの URL だけ中継し、他は coi が処理する）。
// - coi の window 側（script タグでの読み込み時の登録・リロード）も、同じファイルに入っているので無改造で動く。
//   index.html の script タグが指すのはこのファイル。coi の本文は書き換えない（tests/build-app-sw.test.ts が確認する）。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const HEADER = '// 生成物（scripts/build-app-sw.mjs）。編集しないこと。src/sw/tile-relay.js + third_party/coi-serviceworker.min.js\n'

/** 中継 → coi（無改造）の順に連結する */
export function assembleAppSw(relay, coi) {
  return `${HEADER}${relay.trimEnd()}\n\n${coi}`
}

export function buildAppSw() {
  const relay = readFileSync(join(root, 'src/sw/tile-relay.js'), 'utf-8')
  const coi = readFileSync(join(root, 'third_party/coi-serviceworker.min.js'), 'utf-8')
  mkdirSync(join(root, 'public'), { recursive: true })
  writeFileSync(join(root, 'public/app-sw.js'), assembleAppSw(relay, coi))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildAppSw()
