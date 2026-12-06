// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { geocode, toHit } from '../src/search/geocode'
import { MAX_LOCAL_HITS, searchDocument } from '../src/search/localSearch'
import { parseCoords } from '../src/search/parseCoords'
import { MAX_RANGE_M, placeFromBounds } from '../src/search/view'
import { placeToPose } from '../src/store/placeStore'
import { parseKml } from '../src/kml/parse'

describe('parseCoords', () => {
  it.each([
    ['35.68, 139.76', { lat: 35.68, lng: 139.76 }],
    ['35.68 139.76', { lat: 35.68, lng: 139.76 }],
    ['35.68,139.76', { lat: 35.68, lng: 139.76 }],
    ['  35.68　139.76  ', { lat: 35.68, lng: 139.76 }], // 全角スペース
    ['３５．６８，１３９．７６', { lat: 35.68, lng: 139.76 }], // 全角数字
    ['139.76, 35.68', { lat: 35.68, lng: 139.76 }], // 経度が先（|139.76| > 90）
    ['-33.86, 151.21', { lat: -33.86, lng: 151.21 }],
    ['40.71, -74.0', { lat: 40.71, lng: -74.0 }],
    ['-122.4, 37.8', { lat: 37.8, lng: -122.4 }],
    ['91, 10', { lat: 10, lng: 91 }], // 91 は緯度として範囲外なので経度
    ['10, 20', { lat: 10, lng: 20 }], // どちらも ±90 以内は「緯度, 経度」
  ])('%s', (input, expected) => expect(parseCoords(input)).toEqual(expected))

  it.each(['', '東京', '35.68', '1, 2, 3', '91, 91', '10, 181', '200, 300', '35.68; 139.76', 'a, b', '1e2, 3'])(
    '座標ではない: %j',
    (input) => expect(parseCoords(input)).toBeNull(),
  )
})

const doc = parseKml(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>root</name>
  <Folder><name>Cafés</name>
    <Placemark><name>Café Tokyo</name><Point><coordinates>139,35,0</coordinates></Point></Placemark>
    <Folder><name>deep</name><Placemark><name>TOKYO tower</name><Point><coordinates>139,35,0</coordinates></Point></Placemark></Folder>
  </Folder>
  <NetworkLink><name>tokyo feed</name><Link><href>x.kml</href></Link></NetworkLink>
  <Placemark><name>Osaka</name><Point><coordinates>135,34,0</coordinates></Point></Placemark>
</Document></kml>`)

describe('searchDocument', () => {
  it('入れ子・NetworkLink を含め、大文字小文字を区別せず部分一致する。path は featureAtPath と同じ形', () => {
    const hits = searchDocument(doc, 'tokyo')
    expect(hits.map((h) => [h.name, h.kind, h.path])).toEqual([
      ['Café Tokyo', 'Placemark', [0, 0]],
      ['TOKYO tower', 'Placemark', [0, 1, 0]],
      ['tokyo feed', 'NetworkLink', [1]],
    ])
  })
  it('フォルダ名にも一致し、ルート文書の名前には一致しない', () => {
    expect(searchDocument(doc, 'deep').map((h) => h.kind)).toEqual(['Folder'])
    expect(searchDocument(doc, 'root')).toEqual([])
  })
  it('空・空白だけの検索は何も返さない', () => {
    expect(searchDocument(doc, '')).toEqual([])
    expect(searchDocument(doc, '   ')).toEqual([])
  })
  it(`${MAX_LOCAL_HITS} 件で打ち切る`, () => {
    const many = parseKml(
      `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>` +
        Array.from({ length: 50 }, (_, i) => `<Placemark><name>p${i}</name></Placemark>`).join('') +
        `</Document></kml>`,
    )
    expect(searchDocument(many, 'p')).toHaveLength(MAX_LOCAL_HITS)
  })
})

describe('geocode', () => {
  afterEach(() => vi.unstubAllGlobals())
  const stub = (res: Response | Error) => {
    const f = vi.fn(async () => {
      if (res instanceof Error) throw res
      return res
    })
    vi.stubGlobal('fetch', f)
    return f
  }

  it('boundingbox（south, north, west, east）を範囲に直し、経緯度は範囲の中心（注視点）、高さは対象が画面中央に収まるカメラの高さにする', () => {
    const wide = toHit({ lat: '35.68', lon: '139.76', display_name: '東京', boundingbox: ['35.5', '35.9', '139.5', '140.0'] })!
    const small = toHit({ lat: '35.68', lon: '139.76', display_name: '駅', boundingbox: ['35.6825', '35.6826', '139.7660', '139.7663'] })!
    expect(wide.name).toBe('東京')
    // 範囲の中心は (139.75, 35.7)（注視点。カメラは placeToPose でその南に置かれる）。広いほどカメラは高い
    expect(wide.place.lng).toBeCloseTo(139.75, 3)
    expect(wide.place.lat).toBeCloseTo(35.7, 3)
    expect(wide.place.height).toBeGreaterThan(30_000)
    expect(small.place.height).toBeCloseTo(300 * Math.cos((55 * Math.PI) / 180), 0) // 下限 300 m の range
  })
  it('範囲が無い（点）なら range 800 m、座標が不正なら null', () => {
    expect(toHit({ lat: '10', lon: '20' })!.place.height).toBeCloseTo(800 * Math.cos((55 * Math.PI) / 180), 0)
    expect(toHit({ lat: 'x', lon: '20' })).toBeNull()
    expect(toHit({ lat: '95', lon: '20' })).toBeNull()
  })
  it('検索文字列だけを query に載せて送る', async () => {
    const f = stub(new Response(JSON.stringify([{ lat: '35', lon: '139', display_name: 'A', boundingbox: ['34', '36', '138', '140'] }])))
    const r = await geocode('東京 駅', undefined, 'ja')
    const url = new URL(f.mock.calls[0][0] as unknown as string)
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({ format: 'jsonv2', q: '東京 駅', limit: '8', 'accept-language': 'ja' })
    expect(r.ok && r.hits).toHaveLength(1)
  })
  it('0 件は ok で空、HTTP エラーと接続失敗はメッセージ付きの失敗', async () => {
    stub(new Response('[]'))
    expect(await geocode('zzz')).toEqual({ ok: true, hits: [] })
    stub(new Response('', { status: 429 }))
    expect(await geocode('a')).toMatchObject({ ok: false, message: expect.stringContaining('429') })
    stub(new TypeError('Failed to fetch'))
    expect(await geocode('a')).toMatchObject({ ok: false, message: expect.stringContaining('接続できません') })
  })
  it('呼び出し側が取り消したら例外（結果にしない）', async () => {
    const ctl = new AbortController()
    ctl.abort()
    stub(new DOMException('aborted', 'AbortError'))
    await expect(geocode('a', ctl.signal)).rejects.toThrow()
  })
})

describe('placeFromBounds', () => {
  const cosT = Math.cos((55 * Math.PI) / 180)
  it('国・大陸規模は range を 500 km に頭打ちにする', () => {
    const p = placeFromBounds('日本', [122, 24, 154, 46])
    expect(p.height).toBeCloseTo(MAX_RANGE_M * cosT, 0)
  })
  it('極の近くでも緯度が ±90° を超えない', () => {
    const p = placeFromBounds('南極', [-180, -90, 180, -80])
    expect(p.lat).toBeGreaterThanOrEqual(-89)
    expect(placeFromBounds('北極', [-10, 89.9, 10, 90]).lat).toBeLessThanOrEqual(89)
  })
  it('経緯度は範囲の中心（注視点）で、placeToPose のカメラはその南に置かれる', () => {
    const p = placeFromBounds('x', [139.6, 35.6, 139.8, 35.8])
    expect(p).toMatchObject({ lng: expect.closeTo(139.7, 6), lat: expect.closeTo(35.7, 6) })
    const pose = placeToPose(p)
    expect(pose.lng).toBeCloseTo(139.7, 6)
    expect(pose.lat).toBeLessThan(35.7)
    expect(pose.height).toBeCloseTo(p.height, 3)
  })
  it('地名ではなく検索由来の id を持つ', () => {
    expect(placeFromBounds('x', [0, 0, 0, 0]).id).toBe('search')
  })
})
