import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

// src/sw/tile-relay.js（Service Worker の中で動く、GroundOverlay のタイル中継）を、偽の self で動かす

const SRC = readFileSync(new URL('../src/sw/tile-relay.js', import.meta.url), 'utf-8')

type Listener = (event: unknown) => void
/** 偽のウィンドウ。reply が undefined なら応えない、null なら「持ち主ではない」、それ以外はその内容を返す */
const fakeWindow = (reply: ((msg: unknown) => ArrayBuffer | null | undefined) | undefined) => ({
  postMessage(msg: unknown, ports: MessagePort[]) {
    const r = reply?.(msg)
    if (r === undefined) return
    ports[0].postMessage(r)
  },
})

function install(windows: ReturnType<typeof fakeWindow>[]) {
  const listeners: Record<string, Listener> = {}
  const self = {
    addEventListener: (type: string, fn: Listener) => void (listeners[type] = fn),
    clients: { matchAll: async () => windows },
  }
  new Function('self', SRC)(self)
  return {
    fetch(url: string) {
      let promise: Promise<Response> | undefined
      listeners.fetch({ request: { url }, respondWith: (p: Promise<Response>) => void (promise = p) })
      return promise
    },
    hasFetchListener: () => !!listeners.fetch,
  }
}

const png = (...bytes: number[]) => new Uint8Array(bytes).buffer
const bytes = async (r: Response) => Array.from(new Uint8Array(await r.arrayBuffer()))
/** 1×1 の 8 ビット RGBA の PNG（フィルタなし・Sub・Up など単純なもの）を画素までデコードする */
function decodeRgba(png: Buffer) {
  let pos = 8
  let width = 0, height = 0
  const idat: Buffer[] = []
  while (pos < png.length) {
    const len = png.readUInt32BE(pos)
    const type = png.toString('ascii', pos + 4, pos + 8)
    const body = png.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      expect([body[8], body[9]]).toEqual([8, 6]) // 8 ビット・RGBA
    }
    if (type === 'IDAT') idat.push(body)
    pos += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  expect(raw[0]).toBe(0) // フィルタなし（1×1 なので前の画素は無い）
  return { width, height, rgba: Array.from(raw.subarray(1, 5)) }
}
const URL_OF = (id: string, z = 12, x = 3, y = 4) => `https://example.test/KMLEarthPro/__ov/${id}/${z}/${x}/${y}.png`

describe('tile-relay（Service Worker の中継）', () => {
  it('オーバーレイ以外の URL は横取りしない（respondWith しない。coi-serviceworker など後ろの処理に任せる）', () => {
    const sw = install([fakeWindow(() => png(1))])
    expect(sw.fetch('https://example.test/KMLEarthPro/assets/index.js')).toBeUndefined()
    expect(sw.fetch('https://example.test/KMLEarthPro/__ov/abc/1/2.png')).toBeUndefined() // z/x/y が揃っていない
    expect(sw.fetch('https://tile.example/__ov/abc/1/2/3.jpg')).toBeUndefined() // png でない
  })
  it('持ち主の PNG をそのまま返す。問い合わせの内容（id・z・x・y）が正しい', async () => {
    const asked: unknown[] = []
    const sw = install([fakeWindow((m) => (asked.push(m), png(7, 8, 9)))])
    const r = (await sw.fetch(URL_OF('abc-123', 17, 116412, 51600)))!
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/png')
    expect(await bytes(r)).toEqual([7, 8, 9])
    expect(asked).toEqual([{ type: 'ov-tile', id: 'abc-123', z: 17, x: 116412, y: 51600 }])
  })
  it('複数のウィンドウのうち、持ち主（null でない応答）の PNG を採る', async () => {
    const sw = install([fakeWindow(() => null), fakeWindow(() => png(5, 5)), fakeWindow(() => null)])
    expect(await bytes((await sw.fetch(URL_OF('mine')))!)).toEqual([5, 5])
  })
  it('持ち主がいない（全員が null）・ウィンドウが無いときは、1×1 の透明な PNG', async () => {
    for (const windows of [[fakeWindow(() => null)], []]) {
      const r = (await install(windows).fetch(URL_OF('nobody')))!
      expect(r.status).toBe(200)
      const b = Buffer.from(await bytes(r))
      expect(Array.from(b.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) // PNG のシグネチャ
      // 画素まで確かめる。（以前は、記憶で書いた base64 が半透明の青 0,0,255,127 で、Navara の画面に青いベールがかかった）
      expect(decodeRgba(b)).toEqual({ width: 1, height: 1, rgba: [0, 0, 0, 0] })
    }
  })
  it('id に URL エンコードされた文字があっても復号して問い合わせる', async () => {
    const asked: { id: string }[] = []
    const sw = install([fakeWindow((m) => (asked.push(m as { id: string }), png(1)))])
    await sw.fetch(URL_OF('a%2Fb'))
    expect(asked[0].id).toBe('a/b')
  })
  it('window（script タグでの読み込み）では何もしない', () => {
    const listeners: string[] = []
    new Function('self', 'window', SRC)({ addEventListener: (t: string) => listeners.push(t), clients: {} }, {})
    expect(listeners).toEqual([])
  })
})
