import { describe, expect, it } from 'vitest'
import { CRS_LIST, crsInfo, epsgFromPrj, looksGeographic, toLngLatFn } from '../src/kml/crs'
import { defaultCrs, georefGeom, type Georef } from '../src/kml/georef-source'
import { isImageName, isPrjName, isTiffName, isWorldFileName, parseWorldFile, sortFiles, worldFileCorners } from '../src/kml/worldfile'

const f = (name: string) => ({ name })

describe('ワールドファイル', () => {
  it('6 行（A, D, B, E, C, F）を読む。空行・余分な空白・CRLF を許す', () => {
    expect(parseWorldFile('0.5\r\n0\r\n0\r\n-0.5\r\n139.0\r\n36.0\r\n')).toEqual({ a: 0.5, d: 0, b: 0, e: -0.5, c: 139, f: 36 })
    expect(parseWorldFile('  1.5 \n\n0\n0\n-1.5\n100\n200')).toEqual({ a: 1.5, d: 0, b: 0, e: -1.5, c: 100, f: 200 })
  })
  it('6 行に足りない・数値でない・A か E が 0 は null', () => {
    expect(parseWorldFile('1\n0\n0\n-1\n5')).toBeNull()
    expect(parseWorldFile('1\n0\nx\n-1\n5\n6')).toBeNull()
    expect(parseWorldFile('0\n0\n0\n-1\n5\n6')).toBeNull()
    expect(parseWorldFile('1\n0\n0\n0\n5\n6')).toBeNull()
  })
  it('角は、左上の画素の中心から 0.5 画素外側（回転なし）', () => {
    // 画素 1 度・左上の画素の中心 (10.5, 20.5) → 画像の角は (10, 21) 〜 (10 + w, 21 − h)
    const p = { a: 1, d: 0, b: 0, e: -1, c: 10.5, f: 20.5 }
    expect(worldFileCorners(p, 4, 2)).toEqual([[10, 21], [14, 21], [14, 19], [10, 19]])
  })
  it('回転項（B, D）も含める', () => {
    const p = { a: 2, d: 1, b: 1, e: -2, c: 0, f: 0 }
    const [tl, tr, br, bl] = worldFileCorners(p, 3, 3)
    // 角 (col, row) = (−0.5, −0.5): x = 2(−0.5) + 1(−0.5) = −1.5、y = 1(−0.5) − 2(−0.5) = 0.5
    expect(tl).toEqual([-1.5, 0.5])
    expect(tr).toEqual([4.5, 3.5]) // col = 2.5
    expect(bl).toEqual([1.5, -5.5]) // row = 2.5
    expect(br).toEqual([7.5, -2.5])
  })
  it('ファイル名の判定', () => {
    expect(isWorldFileName('a.PGW')).toBe(true)
    expect(isWorldFileName('a.wld')).toBe(true)
    expect(isWorldFileName('a.png')).toBe(false)
    expect(isPrjName('x.prj')).toBe(true)
    expect(isImageName('a.TIF')).toBe(true)
    expect(isTiffName('dir/a.tiff')).toBe(true)
    expect(isTiffName('a.png')).toBe(false)
  })
})

describe('ファイルの仕分け', () => {
  it('同じ名前（拡張子を除く）のワールドファイル・.prj を選ぶ', () => {
    const r = sortFiles([f('a.png'), f('b.pgw'), f('a.pgw'), f('a.prj'), f('b.prj')])
    expect(r.image?.name).toBe('a.png')
    expect(r.world?.name).toBe('a.pgw')
    expect(r.prj?.name).toBe('a.prj')
    expect(r.unused.map((x) => x.name).sort()).toEqual(['b.pgw', 'b.prj'])
  })
  it('名前が違っても、拡張子が画像に合うワールドファイルを使う。画像が複数なら最初の 1 枚', () => {
    const r = sortFiles([f('x.jpg'), f('y.png'), f('z.jgw')])
    expect(r.image?.name).toBe('x.jpg')
    expect(r.world?.name).toBe('z.jgw')
    expect(r.unused.map((x) => x.name)).toEqual(['y.png'])
  })
  it('共通の .wld も使える。画像が無く、あとから追加するときは、いまの画像の名前で選ぶ', () => {
    expect(sortFiles([f('a.png'), f('a.wld')]).world?.name).toBe('a.wld')
    const r = sortFiles([f('other.tfw'), f('map.tfw'), f('map.prj')], 'map.tif')
    expect(r.image).toBeNull()
    expect(r.world?.name).toBe('map.tfw')
    expect(r.prj?.name).toBe('map.prj')
  })
})

describe('座標系', () => {
  it('内蔵の一覧: 経緯度・Web メルカトル・UTM・平面直角座標系（JGD2011 / JGD2000 各 19 系）', () => {
    expect(crsInfo(4326)?.geographic).toBe(true)
    expect(crsInfo(6677)?.name).toContain('IX')
    expect(crsInfo(2451)?.name).toContain('IX')
    expect(crsInfo(99999)).toBeNull()
    expect(CRS_LIST.filter((c) => c.group === '平面直角座標系（JGD2011）')).toHaveLength(19)
    expect(CRS_LIST.filter((c) => c.group === '平面直角座標系（JGD2000）')).toHaveLength(19)
    expect(new Set(CRS_LIST.map((c) => c.epsg)).size).toBe(CRS_LIST.length)
  })
  it('.prj → EPSG: AUTHORITY があればそれ', () => {
    const wkt = 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],UNIT["metre",1],AUTHORITY["EPSG","6677"]]'
    expect(epsgFromPrj(wkt)).toBe(6677)
    expect(epsgFromPrj('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],AUTHORITY["EPSG","4326"]]')).toBe(4326)
  })
  it('.prj → EPSG: ESRI 形式は名前から', () => {
    expect(epsgFromPrj('PROJCS["JGD_2011_Japan_Zone_9",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011"]],PROJECTION["Transverse_Mercator"]]')).toBe(6677)
    expect(epsgFromPrj('PROJCS["JGD_2000_Japan_Zone_9",GEOGCS["GCS_JGD_2000"]]')).toBe(2451)
    expect(epsgFromPrj('PROJCS["JGD2011 / Japan Plane Rectangular CS XIV"]')).toBe(6682)
    expect(epsgFromPrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]')).toBe(4326)
    expect(epsgFromPrj('GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011"]]')).toBe(6668)
    expect(epsgFromPrj('PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984"]]')).toBe(3857)
    expect(epsgFromPrj('PROJCS["WGS_1984_UTM_Zone_54N",GEOGCS["GCS_WGS_1984"]]')).toBe(32654)
    expect(epsgFromPrj('PROJCS["JGD_2011_UTM_Zone_54N",GEOGCS["GCS_JGD_2011"]]')).toBe(6691)
  })
  it('.prj → EPSG: 内蔵に無い・読めないものは null', () => {
    expect(epsgFromPrj('')).toBeNull()
    expect(epsgFromPrj('PROJCS["Tokyo / Japan Plane Rectangular CS IX",AUTHORITY["EPSG","30169"]]')).toBeNull()
    expect(epsgFromPrj('PROJCS["NAD83 / UTM zone 10N"]')).toBeNull()
    expect(epsgFromPrj('garbage')).toBeNull()
  })
  it('度に見える値だけ、経緯度とみなす', () => {
    expect(looksGeographic([[139, 36], [139.1, 35.9]], [0.0001, 0.0001])).toBe(true)
    expect(looksGeographic([[-8000, -36000]], [1, 1])).toBe(false) // 投影座標
    expect(looksGeographic([[100, 30]], [5, 5])).toBe(false) // 画素が大きすぎる
  })
  it('平面直角座標系: 原点が、原点の緯度経度に戻る（IX 系 = 36°N・139°50′E）。往復で戻る', async () => {
    const conv = (await toLngLatFn(6677))!
    const [lng, lat] = conv(0, 0)
    expect(lng).toBeCloseTo(139 + 50 / 60, 7)
    expect(lat).toBeCloseTo(36, 7)
    // I 系 = 33°N・129°30′E、XIV 系 = 26°N・142°E
    const [l1, a1] = (await toLngLatFn(6669))!(0, 0)
    expect([l1, a1]).toEqual([expect.closeTo(129.5, 7), expect.closeTo(33, 7)])
    const [l14, a14] = (await toLngLatFn(6682))!(0, 0)
    expect([l14, a14]).toEqual([expect.closeTo(142, 7), expect.closeTo(26, 7)])
  })
  it('平面直角座標系: 東京駅付近（IX 系）が、おおよそ合う（北へ約 −35.5 km・東へ約 −6 km）', async () => {
    // 東京駅 (139.7671, 35.6812) の IX 系の座標は、およそ (x 北 = −35,500, y 東 = −5,900)。国土地理院の換算の概数。±300 m で確認
    const conv = (await toLngLatFn(6677))!
    const [lng, lat] = conv(-5900, -35500) // proj4 は (東, 北) の順
    expect(Math.abs(lng - 139.7671)).toBeLessThan(0.005)
    expect(Math.abs(lat - 35.6812)).toBeLessThan(0.005)
  })
  it('Web メルカトル・UTM', async () => {
    const [lng, lat] = (await toLngLatFn(3857))!(15550408.9, 4257980.7) // 経度 139.7°・緯度 35.7° 付近
    expect(lng).toBeCloseTo(139.69, 1)
    expect(lat).toBeCloseTo(35.68, 1)
    const [l, a] = (await toLngLatFn(32654))!(500000, 0) // 中央子午線 141°E・赤道
    expect(l).toBeCloseTo(141, 6)
    expect(a).toBeCloseTo(0, 6)
  })
  it('内蔵に無い EPSG は null。経緯度はそのまま', async () => {
    expect(await toLngLatFn(30169)).toBeNull()
    expect(await toLngLatFn(null)).toBeNull()
    expect((await toLngLatFn(4326))!(139.7, 35.7)).toEqual([139.7, 35.7])
  })
})

describe('座標情報 → 範囲', () => {
  const base = { source: 'worldfile' as const, fileName: 'a.pgw', width: 100, height: 50 }
  it('経緯度のワールドファイル: 範囲は box（北・南・東・西）。左上の画素の中心の 0.5 画素外側が角', async () => {
    const g: Georef = { ...base, params: { a: 0.001, d: 0, b: 0, e: -0.001, c: 139.0005, f: 36.0 - 0.0005 }, crs: 4326 }
    const geom = await georefGeom(g)
    expect(geom?.kind).toBe('box')
    if (geom?.kind !== 'box') return
    expect(geom.box.west).toBeCloseTo(139.0, 9)
    expect(geom.box.east).toBeCloseTo(139.1, 9)
    expect(geom.box.north).toBeCloseTo(36.0, 9)
    expect(geom.box.south).toBeCloseTo(35.95, 9)
    expect(geom.box.rotation ?? 0).toBeCloseTo(0, 6)
  })
  it('平面直角座標系（IX 系）: 原点付近の 100 m × 50 m の画像が、原点の緯度経度に載る', async () => {
    const g: Georef = { ...base, params: { a: 1, d: 0, b: 0, e: -1, c: 0.5, f: -0.5 }, crs: 6677 }
    const geom = await georefGeom(g)
    expect(geom).not.toBeNull()
    const q = geom!.kind === 'box' ? null : geom!.quad
    // 左上の角は、原点（東 0・北 0）→ 139°50′E・36°N
    const tl = q ? q[3] : [geom!.kind === 'box' ? geom!.box.west : 0, geom!.kind === 'box' ? geom!.box.north : 0]
    expect(tl[0]).toBeCloseTo(139 + 50 / 60, 5)
    expect(tl[1]).toBeCloseTo(36, 5)
  })
  it('座標系が未定・内蔵に無い・範囲外は null', async () => {
    const params = { a: 1, d: 0, b: 0, e: -1, c: 0, f: 0 }
    expect(await georefGeom({ ...base, params, crs: null })).toBeNull()
    expect(await georefGeom({ ...base, params, crs: 30169 })).toBeNull()
    expect(await georefGeom({ ...base, params: { a: 5, d: 0, b: 0, e: -5, c: 170, f: 80 }, crs: 4326 })).toBeNull() // 経度 170 + 500 は範囲外
  })
  it('既定の座標系: 度に見えれば 4326、投影座標らしければ null', () => {
    expect(defaultCrs({ a: 0.001, d: 0, b: 0, e: -0.001, c: 139, f: 36 }, 100, 100)).toBe(4326)
    expect(defaultCrs({ a: 1, d: 0, b: 0, e: -1, c: -8000, f: -36000 }, 100, 100)).toBeNull()
  })
})
