import { unzlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { plainTiff } from './plain-tiff'
import { decodeTiff, encodePng, MAX_TIFF_BYTES, TiffError, tiffToPng } from '../src/kml/tiff-image'

/** geotiff の書き出しで、小さな TIFF を作る */
async function makeTiff(values: ArrayLike<number>, meta: Record<string, unknown>): Promise<ArrayBuffer> {
  const { writeArrayBuffer } = await import('geotiff')
  return writeArrayBuffer(values as never, meta as never) as ArrayBuffer
}

const rgb = (w: number, h: number) => {
  const v = new Uint8Array(w * h * 3)
  for (let i = 0; i < w * h; i++) [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]] = [i % 256, (i * 3) % 256, 200]
  return v
}

describe('TIFF / GeoTIFF', () => {
  it('RGB（8 ビット）の GeoTIFF: 画素・座標（タイポイント + 画素の大きさ・EPSG:4326）が復元される', async () => {
    const w = 8
    const h = 4
    const buf = await makeTiff(rgb(w, h), {
      width: w, height: h, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8],
      ModelPixelScale: [0.01, 0.01, 0], ModelTiepoint: [0, 0, 0, 139.0, 36.0, 0],
      GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1, GeographicTypeGeoKey: 4326,
    })
    const t = await decodeTiff(buf)
    expect([t.width, t.height, t.channels]).toEqual([w, h, 3])
    expect([...t.pixels.slice(0, 6)]).toEqual([...rgb(w, h).slice(0, 6)])
    expect(t.geo?.epsg).toBe(4326)
    // PixelIsArea: 左上の角 (139.0, 36.0)。画素の中心は 0.5 画素内側
    expect(t.geo?.params.a).toBeCloseTo(0.01, 12)
    expect(t.geo?.params.e).toBeCloseTo(-0.01, 12)
    expect(t.geo?.params.c).toBeCloseTo(139.005, 9)
    expect(t.geo?.params.f).toBeCloseTo(35.995, 9)
  })
  it('PixelIsPoint: タイポイントが、画素の中心を指す', async () => {
    const buf = await makeTiff(rgb(4, 4), {
      width: 4, height: 4, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8],
      ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 500, 700, 0], GTRasterTypeGeoKey: 2, ProjectedCSTypeGeoKey: 6677,
    })
    const t = await decodeTiff(buf)
    expect(t.geo?.epsg).toBe(6677)
    expect([t.geo?.params.c, t.geo?.params.f]).toEqual([500, 700])
  })
  it('投影座標系（平面直角 IX 系 = 6677）・内蔵に無い EPSG・ユーザー定義の座標系', async () => {
    const mk = (extra: Record<string, unknown>) =>
      makeTiff(rgb(2, 2), { width: 2, height: 2, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, -8000, -36000, 0], ...extra })
    expect((await decodeTiff(await mk({ ProjectedCSTypeGeoKey: 6677 }))).geo?.epsg).toBe(6677)
    const unknown = (await decodeTiff(await mk({ ProjectedCSTypeGeoKey: 30169 }))).geo
    expect(unknown?.epsg).toBeNull()
    expect(unknown?.note).toContain('30169')
    const user = (await decodeTiff(await mk({ ProjectedCSTypeGeoKey: 32767 }))).geo
    expect(user?.epsg).toBeNull()
  })
  it('座標情報の無い TIFF は geo が null（画素は読める）', async () => {
    const t = await decodeTiff(plainTiff(4, 3, 77))
    expect([t.width, t.height, t.geo]).toEqual([4, 3, null])
    expect(t.pixels[0]).toBe(77)
  })
  it('グレースケール（8 ビット）は、RGB に展開される', async () => {
    const g = new Uint8Array([0, 128, 255, 64])
    const t = await decodeTiff(await makeTiff(g, { width: 2, height: 2, PhotometricInterpretation: 1, SamplesPerPixel: 1, BitsPerSample: [8] }))
    expect(t.channels).toBe(3)
    expect([...t.pixels.slice(0, 9)]).toEqual([0, 0, 0, 128, 128, 128, 255, 255, 255])
  })
  it('16 ビットの RGB は、8 ビットに縮める', async () => {
    const v = new Uint16Array([65535, 0, 32768, 256, 512, 1024])
    const t = await decodeTiff(await makeTiff(v, { width: 2, height: 1, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [16, 16, 16] }))
    expect([...t.pixels]).toEqual([255, 0, 128, 1, 2, 4])
  })
  it('標高の TIFF（浮動小数）・多バンドは、理由つきで拒否', async () => {
    const f = new Float32Array([1.5, 2.5, 3.5, 4.5])
    await expect(decodeTiff(await makeTiff(f, { width: 2, height: 2, PhotometricInterpretation: 1, SamplesPerPixel: 1, BitsPerSample: [32], SampleFormat: [3] }))).rejects.toThrow(/標高・数値/)
    const bands = new Uint8Array(2 * 2 * 5)
    await expect(decodeTiff(await makeTiff(bands, { width: 2, height: 2, PhotometricInterpretation: 2, SamplesPerPixel: 5, BitsPerSample: [8, 8, 8, 8, 8] }))).rejects.toThrow(/5 バンド/)
  })
  it('上限: ファイルが大きすぎる・TIFF でないバイト列は、TiffError', async () => {
    await expect(decodeTiff(new ArrayBuffer(MAX_TIFF_BYTES + 1))).rejects.toThrow(/ファイルが大きすぎます/)
    await expect(decodeTiff(new TextEncoder().encode('not a tiff at all').buffer as ArrayBuffer)).rejects.toBeInstanceOf(TiffError)
  })
  it('上限: 画素数が多すぎる TIFF は、デコード前に拒否する', async () => {
    // 幅 × 高さ だけを大きく宣言した（実データは無い）TIFF。ヘッダーの時点で拒否され、画素は読まない
    const w = 12000
    const h = 10000
    const buf = await makeTiff(new Uint8Array(3), { width: w, height: h, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], StripByteCounts: [3] }).catch(() => null)
    if (!buf) return // 書き出し側が、不整合を許さない場合は、この確認を省く
    await expect(decodeTiff(buf)).rejects.toThrow(/画像が大きすぎます/)
  })
})

describe('PNG の書き出し', () => {
  const decode = (png: Uint8Array) => {
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const dv = new DataView(png.buffer, png.byteOffset)
    const w = dv.getUint32(16)
    const h = dv.getUint32(20)
    const type = png[25]
    // IDAT を集めて展開
    let o = 8
    const idat: Uint8Array[] = []
    while (o < png.length) {
      const len = dv.getUint32(o)
      const name = String.fromCharCode(...png.slice(o + 4, o + 8))
      if (name === 'IDAT') idat.push(png.slice(o + 8, o + 8 + len))
      o += 12 + len
    }
    const all = new Uint8Array(idat.reduce((n, c) => n + c.length, 0))
    let p = 0
    for (const c of idat) (all.set(c, p), (p += c.length))
    return { w, h, type, raw: unzlibSync(all) }
  }
  it('RGB: ヘッダー・フィルター行・画素が正しい', async () => {
    const px = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) // 2 × 2
    const { w, h, type, raw } = decode(await encodePng(2, 2, 3, px))
    expect([w, h, type]).toEqual([2, 2, 2])
    expect([...raw]).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 7, 8, 9, 10, 11, 12])
  })
  it('RGBA', async () => {
    const { type, raw } = decode(await encodePng(1, 1, 4, new Uint8Array([9, 8, 7, 6])))
    expect(type).toBe(6)
    expect([...raw]).toEqual([0, 9, 8, 7, 6])
  })
  it('tiffToPng: PNG と座標情報が一緒に返る', async () => {
    const buf = await makeTiff(rgb(4, 2), { width: 4, height: 2, PhotometricInterpretation: 2, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 10, 20, 0], GeographicTypeGeoKey: 4326 })
    const r = await tiffToPng(buf)
    expect([r.width, r.height, r.geo?.epsg]).toEqual([4, 2, 4326])
    expect(decode(r.png).w).toBe(4)
  })
})
