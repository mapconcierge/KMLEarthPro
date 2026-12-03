import { expect, test } from '@playwright/test'
import { deflateSync } from 'node:zlib'
import { zipSync, strToU8 } from 'fflate'
import { dropBytes, isRedish, poseOf, sampleOverlay, setPose } from './helpers'

/**
 * KMZ・フォルダ（MapTiler・Google Earth Pro の SuperOverlay）の入れ子の KML:
 * - Region 付きで viewRefreshMode の無い NetworkLink は、Region が有効なものだけ取得する（KML の仕様。遠い Region は取得しない）
 * - 入れ子の KML（サブフォルダ）の `../img/tile`（拡張子なしの画像）が、アーカイブのルートからのパスに直されて引ける
 * 3 エンジンで、画像が中心に赤く描かれることを確かめる
 */

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
function redPng(): Buffer {
  const W = 16, raw = Buffer.alloc((W * 3 + 1) * W)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { raw[y * (W * 3 + 1) + 1 + x * 3] = 255 }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(W, 4); ih[8] = 8; ih[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const C: [number, number] = [139.767, 35.68]
const H = 0.01
const region = (lng: number, lat: number) => `<Region><LatLonAltBox><north>${lat + H}</north><south>${lat - H}</south><east>${lng + H}</east><west>${lng - H}</west></LatLonAltBox><Lod><minLodPixels>-1</minLodPixels><maxLodPixels>-1</maxLodPixels></Lod></Region>`
const wrap = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>so</name>${body}</Document></kml>`
// viewRefreshMode を書かない（Google Earth Pro の SuperOverlay の KMZ と同じ）。near は中心、far は遠く
const rootKml = wrap(
  `<NetworkLink><name>near</name>${region(C[0], C[1])}<Link><href>sub/near.kml</href></Link></NetworkLink>` +
    `<NetworkLink><name>far</name>${region(C[0] + 1, C[1] + 1)}<Link><href>sub/far.kml</href></Link></NetworkLink>`,
)
// サブフォルダの KML から、1 つ上の img/tile（拡張子なし）を指す。.. を含む相対パス
const subKml = wrap(`<GroundOverlay><name>g</name><Icon><href>../img/tile</href></Icon><LatLonBox><north>${C[1] + H}</north><south>${C[1] - H}</south><east>${C[0] + H}</east><west>${C[0] - H}</west></LatLonBox></GroundOverlay>`)
const kmz = Buffer.from(zipSync({ 'doc.kml': strToU8(rootKml), 'sub/near.kml': strToU8(subKml), 'sub/far.kml': strToU8(subKml), 'img/tile': redPng() }))

for (const [id, label] of [['2d-maplibre', 'MapLibre GL JS'], ['3d-navara', 'Navara 3D'], ['3d-cesium', 'CesiumJS']] as const) {
  test(`${label}: KMZ 内の入れ子の KML の画像（拡張子なし・..）を描き、遠い Region は取得しない`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('/')
    await page.waitForTimeout(3000)
    if (id !== '2d-maplibre') {
      await page.getByText(label, { exact: false }).first().click()
      await page.waitForTimeout(6000)
    }
    await setPose(page, id, { ...(await poseOf(page, id)), lng: C[0], lat: C[1], height: 3000, pitch: -90, heading: 0 })
    await page.waitForTimeout(2000)
    await dropBytes(page, 'so.kmz', kmz)
    const corners: [number, number][] = [[C[0] - H, C[1] + H], [C[0] + H, C[1] + H], [C[0] + H, C[1] - H], [C[0] - H, C[1] - H]]
    await expect
      .poll(async () => {
        const r = await sampleOverlay(page, id, corners, [[0.5, 0.5], [0.4, 0.6], [0.6, 0.4]])
        return r.colors.filter(isRedish).length
      }, { timeout: 60_000, intervals: [2000] })
      .toBeGreaterThanOrEqual(2)
    const st = await page.evaluate(() => {
      const s = (window as any).__kmlEarthPro.debug['kml-store']()
      return { derived: s.entries.filter((e: any) => e.parent).map((e: any) => e.file?.name), inactive: Object.values(s.links).filter((l: any) => l.status === 'inactive').length }
    })
    expect(st.derived).toEqual(['near.kml']) // far は Region の外なので取得しない
    expect(st.inactive).toBe(1)
  })
}
