// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { addOverlayFiles, setGeorefCrs } from '../src/kml/entry-actions'
import { geomQuad } from '../src/kml/image-overlay'
import { useOverlayDraft } from '../src/store/overlayDraftStore'
import { plainTiff } from './plain-tiff'

/**
 * 「イメージ オーバーレイ」へ、TIFF / GeoTIFF・ワールドファイル・.prj をまとめて取り込む処理（画像のデコードが要らない TIFF で確認する。
 * PNG・JPEG の読み込み（<img>）は、ブラウザでの E2E で確認する）
 */
async function tiff(meta?: Record<string, unknown>, w = 20, h = 10): Promise<File> {
  if (!meta) return new File([plainTiff(w, h)], 'map.tif') // 座標情報なし
  const { writeArrayBuffer } = await import('geotiff')
  const px = new Uint8Array(w * h * 3).fill(120)
  const buf = writeArrayBuffer(px as never, { width: w, height: h, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], ...meta } as never) as ArrayBuffer
  return new File([buf], 'map.tif')
}
const text = (name: string, body: string) => new File([body], name)
const GEO = { ModelPixelScale: [0.01, 0.01, 0], ModelTiepoint: [0, 0, 0, 139.0, 36.0, 0], GeographicTypeGeoKey: 4326 }
// 画素 1 m・左上の画素の中心 (東 0.5, 北 −0.5)。左上の角が、座標系の原点
const WLD_PROJ = '1\n0\n0\n-1\n0.5\n-0.5\n'
const PRJ_IX = 'PROJCS["JGD_2011_Japan_Zone_9",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011"]],PROJECTION["Transverse_Mercator"]]'

const draft = () => useOverlayDraft.getState().draft!
const bounds = () => {
  const q = geomQuad(draft().geom!)
  return { west: Math.min(...q.map((c) => c[0])), east: Math.max(...q.map((c) => c[0])), south: Math.min(...q.map((c) => c[1])), north: Math.max(...q.map((c) => c[1])) }
}

beforeEach(() => {
  useOverlayDraft.setState({ draft: null })
  useOverlayDraft.getState().start({ kind: 'panel', folderId: 'f' }, { lng: 10, lat: 10, widthDeg: 0.01 })
})

describe('addOverlayFiles', () => {
  it('GeoTIFF: PNG にして同梱し、座標情報で位置が決まる（座標系 4326）', async () => {
    const r = await addOverlayFiles([await tiff(GEO)])
    expect(r.errors).toEqual([])
    expect(draft().image).toMatchObject({ kind: 'file', name: 'map.png', mime: 'image/png', width: 20, height: 10 })
    expect([...(draft().image as { bytes: Uint8Array }).bytes.slice(0, 4)]).toEqual([137, 80, 78, 71])
    expect(draft().georef).toMatchObject({ source: 'geotiff', crs: 4326 })
    const b = bounds()
    expect(b.west).toBeCloseTo(139.0, 9)
    expect(b.east).toBeCloseTo(139.2, 9)
    expect(b.north).toBeCloseTo(36.0, 9)
    expect(b.south).toBeCloseTo(35.9, 9)
    expect(draft().past).toHaveLength(1) // 位置を合わせたのは、履歴の 1 手（画面中心の初期位置に戻せる）
    expect(r.messages.join()).toContain('位置を合わせました')
  })
  it('GeoTIFF の座標系が内蔵に無い: 位置は決めず、座標系を選ばせる。選ぶと、位置が決まる', async () => {
    await addOverlayFiles([await tiff({ ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 0, 0, 0], ProjectedCSTypeGeoKey: 30169 })])
    expect(draft().georef?.crs).toBeNull()
    expect(draft().georef?.note).toContain('30169')
    expect(JSON.stringify(draft().geom)).toBe(JSON.stringify({ kind: 'box', box: (draft().geom as { box: unknown }).box })) // box のまま
    expect(draft().past).toHaveLength(0)
    expect(await setGeorefCrs(6677)).toBe(true)
    expect(bounds().west).toBeCloseTo(139 + 50 / 60, 5)
    expect(bounds().north).toBeCloseTo(36, 5)
  })
  it('座標情報の無い TIFF + ワールドファイル（度）: 座標系は 4326 になり、位置が決まる', async () => {
    const r = await addOverlayFiles([await tiff(), text('map.tfw', '0.01\n0\n0\n-0.01\n140.005\n35.995\n')])
    expect(r.errors).toEqual([])
    expect(draft().georef).toMatchObject({ source: 'worldfile', fileName: 'map.tfw', crs: 4326 })
    expect(bounds().west).toBeCloseTo(140.0, 9)
    expect(bounds().south).toBeCloseTo(35.9, 9)
  })
  it('ワールドファイル（投影座標）+ .prj: 座標系が自動で選ばれ、位置が決まる', async () => {
    const r = await addOverlayFiles([await tiff(), text('map.tfw', WLD_PROJ), text('map.prj', PRJ_IX)])
    expect(r.errors).toEqual([])
    expect(draft().georef?.crs).toBe(6677)
    expect(bounds().west).toBeCloseTo(139 + 50 / 60, 5)
    expect(bounds().north).toBeCloseTo(36, 5)
    expect(r.messages.join()).toContain('平面直角座標系 IX')
  })
  it('ワールドファイル（投影座標）で .prj が無い: 誤った座標系で置かず、座標系を選ばせる', async () => {
    const r = await addOverlayFiles([await tiff(), text('map.tfw', WLD_PROJ)])
    expect(draft().georef?.crs).toBeNull()
    expect(draft().georef?.note).toContain('.prj')
    expect(draft().past).toHaveLength(0) // 位置は、そのまま（初期の位置から動かない）
    expect(r.messages.join()).toContain('座標系を選んでください')
    expect(await setGeorefCrs(6677)).toBe(true)
    expect(bounds().west).toBeCloseTo(139 + 50 / 60, 5)
  })
  it('.prj が内蔵に無い座標系: 座標系を選ばせる（度に見える値でも、4326 にしない）', async () => {
    await addOverlayFiles([await tiff(), text('map.tfw', '0.01\n0\n0\n-0.01\n140.005\n35.995\n'), text('map.prj', 'PROJCS["Tokyo / Japan Plane Rectangular CS IX",AUTHORITY["EPSG","30169"]]')])
    expect(draft().georef?.crs).toBeNull()
    expect(draft().georef?.note).toContain('map.prj')
  })
  it('あとからワールドファイル・.prj だけを追加できる（いまの画像に対して）', async () => {
    await addOverlayFiles([await tiff()])
    expect(draft().georef).toBeNull()
    const r1 = await addOverlayFiles([text('map.tfw', WLD_PROJ)])
    expect(r1.errors).toEqual([])
    expect(draft().georef?.crs).toBeNull()
    const r2 = await addOverlayFiles([text('map.prj', PRJ_IX)])
    expect(r2.errors).toEqual([])
    expect(draft().georef?.crs).toBe(6677)
    expect(bounds().north).toBeCloseTo(36, 5)
  })
  it('新しい画像を選ぶと、前の画像の座標情報は捨てる', async () => {
    await addOverlayFiles([await tiff(GEO)])
    expect(draft().georef).not.toBeNull()
    await addOverlayFiles([await tiff()])
    expect(draft().georef).toBeNull()
  })
  it('標高の TIFF・上限超えは、理由つきで拒否し、画像を入れない', async () => {
    const { writeArrayBuffer } = await import('geotiff')
    const dem = writeArrayBuffer(new Float32Array([1, 2, 3, 4]) as never, { width: 2, height: 2, PhotometricInterpretation: 1, SamplesPerPixel: 1, BitsPerSample: [32], SampleFormat: [3] } as never) as ArrayBuffer
    const r = await addOverlayFiles([new File([dem], 'dem.tif')])
    expect(r.image).toBeNull()
    expect(draft().image).toBeNull()
    expect(r.errors.join()).toContain('標高・数値')
    const big = await addOverlayFiles([new File([new ArrayBuffer(31 * 1024 * 1024)], 'big.tif')])
    expect(big.errors.join()).toContain('ファイルが大きすぎます')
  })
  it('対応しないファイル・画像の無いワールドファイルは、メッセージつきで何も変えない', async () => {
    expect((await addOverlayFiles([text('a.txt', 'x')])).errors.join()).toContain('読み込めるのは')
    expect((await addOverlayFiles([text('a.tfw', WLD_PROJ)])).errors.join()).toContain('先に画像')
    expect((await addOverlayFiles([await tiff(), text('map.tfw', 'abc')])).errors.join()).toContain('6 行')
    expect(draft().georef).toBeNull()
  })
})
