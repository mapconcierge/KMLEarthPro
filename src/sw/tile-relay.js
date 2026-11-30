// KML Earth Pro: GroundOverlay のタイル中継（Service Worker の中で動く）。
//
// Navara には、範囲を指定して 1 枚の画像を貼る手段が無い（raster-tile は URL テンプレートのみ）。そこで、
// 画像のタイルを `…/__ov/{id}/{z}/{x}/{y}.png` から取らせ、その要求をここで横取りして、ページ（タブ）へ「このタイルを描いて」と
// 頼み、返ってきた PNG をそのまま返す。タイルの生成（写像・縮小・PNG 化）はページ側（src/kml/overlay-tiles.ts と
// src/adapters/navara-overlay.ts。型付き・単体テストあり）に置き、ここは小さな中継だけにする。
//
// - 持ち主は id で決まる（複数タブでも、その id を持つタブだけが応える）。誰も持っていない・時間切れなら透明な PNG
// - SW は止まって再起動すると状態を失うので、ここには状態を持たない（毎回ウィンドウへ問い合わせる）
// - このファイルは scripts/build-app-sw.mjs が coi-serviceworker（クロスオリジン分離）の「前」に連結して public/app-sw.js にする。
//   先に登録した fetch 処理が respondWith するため、オーバーレイの URL だけここで扱い、それ以外は coi の処理になる
// - window（script タグでの読み込み）では何もしない
;(function () {
  'use strict'
  if (typeof window !== 'undefined') return

  var PATTERN = /\/__ov\/([^/]+)\/(\d+)\/(\d+)\/(\d+)\.png$/
  /** ページが応えるまで待つ時間（ms） */
  var TIMEOUT_MS = 8000
  /** 1×1 の完全に透明な PNG（RGBA = 0,0,0,0。tests/tile-relay.test.ts が画素までデコードして確かめる） */
  var TRANSPARENT_PNG = (function () {
    var b = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=')
    var a = new Uint8Array(b.length)
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i)
    return a
  })()

  /** 1 つのウィンドウへ頼む。持ち主なら PNG の ArrayBuffer、そうでなければ（null の応答・時間切れ）reject */
  function ask(client, msg) {
    return new Promise(function (resolve, reject) {
      var channel = new MessageChannel()
      var timer = setTimeout(reject, TIMEOUT_MS)
      channel.port1.onmessage = function (e) {
        clearTimeout(timer)
        if (e.data) resolve(e.data)
        else reject()
      }
      client.postMessage(msg, [channel.port2])
    })
  }

  function relay(id, z, x, y) {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      var msg = { type: 'ov-tile', id: id, z: z, x: x, y: y }
      var owner = windows.length ? Promise.any(windows.map(function (w) { return ask(w, msg) })) : Promise.reject()
      return owner.then(
        function (png) { return png },
        function () { return TRANSPARENT_PNG },
      )
    }).then(function (png) {
      return new Response(png, {
        status: 200,
        headers: { 'content-type': 'image/png', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
      })
    })
  }

  self.addEventListener('fetch', function (event) {
    var m = PATTERN.exec(new URL(event.request.url).pathname)
    if (!m) return // オーバーレイ以外は、後ろに連結された処理（coi-serviceworker）に任せる
    event.respondWith(relay(decodeURIComponent(m[1]), Number(m[2]), Number(m[3]), Number(m[4])))
  })
})()
