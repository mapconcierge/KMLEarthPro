// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { hotSpotFraction, iconPlacement } from './icon'
import { featureAtPath, featureBounds, findPlacemarkPath, lookAtFromBounds, parseFeaturePath, resolveFlyView } from './target'
import { cameraToPose, findInitialView, lookAtToPose, resolveAbsoluteView, viewToCenterZoom } from './camera'
import { formatKmlColor, parseKmlColor } from './color'
import { parseCoordinates, parseKml } from './parse'
import { serializeKml } from './serialize'
import { resolveIconHref, resolveStyle } from './style'
import type { Folder, Placemark } from './types'

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document><name>テスト</name><open>1</open>
  <Style id="s1"><LineStyle><color>ff0000ff</color><width>3</width></LineStyle>
    <PolyStyle><color>7f00ff00</color></PolyStyle></Style>
  <StyleMap id="m1"><Pair><key>normal</key><styleUrl>#s1</styleUrl></Pair>
    <Pair><key>highlight</key><styleUrl>#s1</styleUrl></Pair></StyleMap>
  <Folder><name>F</name>
    <Placemark><name>P</name><styleUrl>#m1</styleUrl>
      <LookAt><longitude>139.7</longitude><latitude>35.6</latitude><range>500</range></LookAt>
      <Point><coordinates>139.7,35.6,10</coordinates></Point></Placemark>
    <Placemark><name>L</name><visibility>0</visibility><styleUrl>#s1</styleUrl>
      <LineString><altitudeMode>relativeToGround</altitudeMode>
        <coordinates>139,35,0 140,36,5</coordinates></LineString></Placemark>
    <Placemark><name>G</name><Polygon>
      <outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>0.1,0.1 0.2,0.1 0.2,0.2 0.1,0.1</coordinates></LinearRing></innerBoundaryIs>
    </Polygon></Placemark>
  </Folder>
</Document></kml>`

describe('color', () => {
  it('aabbggrr → CSS', () => {
    expect(parseKmlColor('ff0000ff')).toEqual({ hex: '#ff0000', opacity: 1 })
    expect(parseKmlColor('7f00ff00')?.hex).toBe('#00ff00')
    expect(parseKmlColor('xyz')).toBeUndefined()
  })
  it('往復', () => {
    expect(formatKmlColor(parseKmlColor('80123456')!)).toBe('80123456')
  })
})

describe('coordinates', () => {
  it('不正値を警告して捨てる', () => {
    const w: string[] = []
    expect(parseCoordinates('1,2,3 200,0 a,b 4,5', w)).toEqual([
      [1, 2, 3],
      [4, 5, 0],
    ])
    expect(w).toHaveLength(2)
  })
})

describe('parseKml', () => {
  const doc = parseKml(SAMPLE)
  const folder = doc.root.children[0] as Folder
  it('構造とスタイル', () => {
    expect(doc.root.name).toBe('テスト')
    expect(doc.styles.s1.line?.width).toBe(3)
    expect(folder.children).toHaveLength(3)
    const [p, l, g] = folder.children as Placemark[]
    expect(p.geometry).toMatchObject({ type: 'Point', coordinates: [139.7, 35.6, 10] })
    expect(p.view).toMatchObject({ kind: 'LookAt', range: 500 })
    expect(l.visibility).toBe(false)
    expect(l.geometry).toMatchObject({ type: 'LineString', altitudeMode: 'relativeToGround' })
    expect(g.geometry).toMatchObject({ type: 'Polygon' })
  })
  it('StyleMap は normal を解決', () => {
    expect(resolveStyle(doc, folder.children[0])?.id).toBe('s1')
  })
  it('不正 XML / 非 KML は Error', () => {
    expect(() => parseKml('<kml><Document>')).toThrow()
    expect(() => parseKml('<foo/>')).toThrow()
  })
  it('parse → serialize → parse が同値', () => {
    const again = parseKml(serializeKml(doc))
    expect(again.root).toEqual(doc.root)
    expect(again.styles).toEqual(doc.styles)
    expect(again.styleMaps).toEqual(doc.styleMaps)
  })
})

describe('resolveIconHref', () => {
  const res = { 'files/a b.png': 'blob:x/1' }
  it('絶対 URL はそのまま', () => {
    expect(resolveIconHref('https://e.com/i.png', res)).toBe('https://e.com/i.png')
    expect(resolveIconHref('data:image/png;base64,AA', undefined)).toBe('data:image/png;base64,AA')
  })
  it('KMZ 同梱は相対パスで引く（./ 付き・%エンコードも可）', () => {
    expect(resolveIconHref('files/a b.png', res)).toBe('blob:x/1')
    expect(resolveIconHref('./files/a%20b.png', res)).toBe('blob:x/1')
  })
  it('解決できなければ undefined', () => {
    expect(resolveIconHref('missing.png', res)).toBeUndefined()
    // URL から取得した KML の相対パスは、その KML の URL を基準に解決する（同梱ファイルがあればそちらを優先）
    expect(resolveIconHref('154.png', undefined, 'https://e.com/r/8/227/154.kml')).toBe('https://e.com/r/8/227/154.png')
    expect(resolveIconHref('../icon.png', {}, 'https://e.com/r/8/a.kml')).toBe('https://e.com/r/icon.png')
    expect(resolveIconHref('files/a b.png', res, 'https://e.com/x.kml')).toBe('blob:x/1')
    expect(resolveIconHref('missing.png', undefined, undefined)).toBeUndefined()
    expect(resolveIconHref(undefined, res)).toBeUndefined()
  })
})

describe('camera', () => {
  const look = (o: object) => ({
    longitude: 139, latitude: 35, altitude: 0, heading: 0, tilt: 0, range: 1000,
    altitudeMode: 'clampToGround' as const, ...o,
  })
  it('tilt=0 は真上から（位置は注視点の真上、pitch=-90）', () => {
    const p = lookAtToPose(look({}))
    expect(p).toMatchObject({ lng: 139, lat: 35, height: 1000, pitch: -90 })
  })
  it('tilt=90 / heading=0 はカメラが注視点の南側・同高度', () => {
    const p = lookAtToPose(look({ tilt: 90, range: 1105.4 }))
    expect(p.height).toBeCloseTo(0, 6)
    expect(p.pitch).toBe(0)
    expect(p.lat).toBeCloseTo(35 - 0.01, 6)
    expect(p.lng).toBeCloseTo(139, 9)
  })
  it('heading=90（東向き）ならカメラは西側', () => {
    const p = lookAtToPose(look({ tilt: 90, heading: 90, range: 1000 }))
    expect(p.lng).toBeLessThan(139)
    expect(p.lat).toBeCloseTo(35, 6)
  })
  it('altitudeMode=absolute は注視点高度を足し、clampToGround は無視', () => {
    expect(lookAtToPose(look({ altitude: 50, altitudeMode: 'absolute' })).height).toBe(1050)
    expect(lookAtToPose(look({ altitude: 50 })).height).toBe(1000)
  })
  it('Camera は位置をそのまま使い tilt を pitch へ', () => {
    const p = cameraToPose({
      longitude: 1, latitude: 2, altitude: 300, heading: 45, tilt: 60, roll: 5, altitudeMode: 'absolute',
    })
    expect(p).toEqual({ lng: 1, lat: 2, height: 300, heading: 45, pitch: -30, roll: 5 })
  })
  it('文書内の最初の視点を深さ優先で探す', () => {
    const doc = parseKml(`<kml><Document><Folder><Placemark><name>a</name></Placemark>
      <Placemark><LookAt><longitude>1</longitude><latitude>2</latitude><range>10</range></LookAt>
      <Point><coordinates>1,2</coordinates></Point></Placemark></Folder></Document></kml>`)
    expect(findInitialView(doc)).toMatchObject({ kind: 'LookAt', longitude: 1, range: 10 })
    expect(findInitialView(parseKml('<kml><Document/></kml>'))).toBeUndefined()
  })
})

describe('viewToCenterZoom (MapLibre)', () => {
  const look = { kind: 'LookAt' as const, longitude: 139, latitude: 35, altitude: 0, heading: 90, tilt: 60, range: 500, altitudeMode: 'clampToGround' as const }
  it('LookAt は注視点を中心に、heading→bearing・tilt→pitch', () => {
    const v = viewToCenterZoom(look, 800)
    expect(v.center).toEqual([139, 35])
    expect(v.bearing).toBe(90)
    expect(v.pitch).toBe(60)
  })
  it('range が 2 倍になると zoom は 1 小さくなる', () => {
    const a = viewToCenterZoom(look, 800).zoom
    const b = viewToCenterZoom({ ...look, range: 1000 }, 800).zoom
    expect(a - b).toBeCloseTo(1, 6)
  })
  it('LookAt の range が大きく（数十 km）ても切り詰めず、zoom は range の対数に比例する', () => {
    const a = viewToCenterZoom({ ...look, tilt: 0, range: 40_000 }, 800).zoom
    const b = viewToCenterZoom({ ...look, tilt: 0, range: 80_000 }, 800).zoom
    expect(a - b).toBeCloseTo(1, 6)
  })
  it('pitch は maxPitch を超えない', () => {
    expect(viewToCenterZoom({ ...look, tilt: 90 }, 800, 85).pitch).toBe(85)
  })
  it('Camera は視線が地面に当たる点を中心にする（北向き・tilt=45・高度 1000m なら北へ約 1000m）', () => {
    const v = viewToCenterZoom(
      { kind: 'Camera', longitude: 139, latitude: 35, altitude: 1000, heading: 0, tilt: 45, roll: 0, altitudeMode: 'absolute' },
      800,
    )
    expect(v.center[0]).toBeCloseTo(139, 9)
    expect(v.center[1]).toBeCloseTo(35 + 1000 / 110540, 6)
    expect(v.bearing).toBe(0)
  })
  it('水平を向く Camera は、maxPitch の視線で中心を決める（カメラが視点の位置に留まる。Issue #65）', () => {
    const cam = { kind: 'Camera' as const, longitude: 139, latitude: 35, altitude: 6, heading: 0, tilt: 90, roll: 0, altitudeMode: 'absolute' as const }
    const v = viewToCenterZoom(cam, 800, 85)
    const ahead = 6 * Math.tan((85 * Math.PI) / 180) // 約 69 m
    expect((v.center[1] - 35) * 110540).toBeCloseTo(ahead, 3)
    expect(v.pitch).toBe(85)
    expect(v.zoom).toBeGreaterThan(18)
    expect(viewToCenterZoom({ ...cam, tilt: 120 }, 800, 85)).toEqual(v) // 上向きも同じ
  })
})

describe('resolveAbsoluteView（地形標高の反映）', () => {
  const sample = (lng: number, lat: number) => (lng === 139 && lat === 35 ? 120 : undefined)
  const base = { longitude: 139, latitude: 35, altitude: 30, heading: 0, tilt: 45 }
  const look = { kind: 'LookAt' as const, ...base, range: 500 }
  const cam = { kind: 'Camera' as const, ...base, roll: 0 }

  it('LookAt: clampToGround は標高、relativeToGround は標高+altitude、absolute はそのまま', async () => {
    expect((await resolveAbsoluteView({ ...look, altitudeMode: 'clampToGround' }, sample)).altitude).toBe(120)
    expect((await resolveAbsoluteView({ ...look, altitudeMode: 'relativeToGround' }, sample)).altitude).toBe(150)
    expect((await resolveAbsoluteView({ ...look, altitudeMode: 'absolute' }, sample)).altitude).toBe(30)
  })
  it('Camera: clamp も relative も標高+altitude（地面に潜らない）', async () => {
    expect((await resolveAbsoluteView({ ...cam, altitudeMode: 'clampToGround' }, sample)).altitude).toBe(150)
    expect((await resolveAbsoluteView({ ...cam, altitudeMode: 'relativeToGround' }, sample)).altitude).toBe(150)
  })
  it('結果は altitudeMode=absolute になり、元の視点は変更されない', async () => {
    const src = { ...look, altitudeMode: 'relativeToGround' as const }
    const out = await resolveAbsoluteView(src, sample)
    expect(out.altitudeMode).toBe('absolute')
    expect(src.altitude).toBe(30)
  })
  it('標高が引けない/例外のときは 0 m を地面とみなす', async () => {
    const none = { ...look, longitude: 10, altitudeMode: 'relativeToGround' as const }
    expect((await resolveAbsoluteView(none, sample)).altitude).toBe(30)
    const boom = () => { throw new Error('x') }
    expect((await resolveAbsoluteView({ ...look, altitudeMode: 'clampToGround' }, boom)).altitude).toBe(0)
  })
  it('標高 120m の地面に clamp した LookAt は、地面標高を渡せば標高 0m の場合と同じ中心・zoom になる', async () => {
    const flat = viewToCenterZoom({ ...look, altitudeMode: 'clampToGround' }, 800, 85, 0)
    const resolved = await resolveAbsoluteView({ ...look, altitudeMode: 'clampToGround' }, sample)
    const hilly = viewToCenterZoom(resolved, 800, 85, 120)
    expect(hilly.zoom).toBeCloseTo(flat.zoom, 9)
    expect(hilly.center[0]).toBeCloseTo(flat.center[0], 9)
    expect(hilly.center[1]).toBeCloseTo(flat.center[1], 9)
  })
  it('地面標高を渡さないと、標高のある地点ではカメラが高く見積もられ zoom が小さくなる', async () => {
    const resolved = await resolveAbsoluteView({ ...look, altitudeMode: 'clampToGround' }, sample)
    expect(viewToCenterZoom(resolved, 800, 85, 0).zoom).toBeLessThan(viewToCenterZoom(resolved, 800, 85, 120).zoom)
  })
})

describe('parse/serialize: hotSpot', () => {
  const kml = (hs: string) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Style id="s"><IconStyle>
    <Icon><href>a.png</href></Icon>${hs}</IconStyle></Style></Document></kml>`
  it('属性と units を読み、既定は中心(0.5,0.5 fraction)', () => {
    const d = parseKml(kml('<hotSpot x="20" y="2" xunits="pixels" yunits="pixels"/>'))
    expect(d.styles.s.icon?.hotSpot).toEqual({ x: 20, y: 2, xunits: 'pixels', yunits: 'pixels' })
    expect(parseKml(kml('<hotSpot/>')).styles.s.icon?.hotSpot).toEqual({ x: 0.5, y: 0.5, xunits: 'fraction', yunits: 'fraction' })
    expect(parseKml(kml('<hotSpot x="1" xunits="bogus"/>')).styles.s.icon?.hotSpot?.xunits).toBe('fraction')
    expect(parseKml(kml('')).styles.s.icon?.hotSpot).toBeUndefined()
  })
  it('往復で保持される', () => {
    const d = parseKml(kml('<hotSpot x="0.5" y="1" xunits="fraction" yunits="insetPixels"/>'))
    expect(parseKml(serializeKml(d)).styles.s.icon?.hotSpot).toEqual(d.styles.s.icon?.hotSpot)
  })
})

describe('icon: hotSpotFraction / iconPlacement', () => {
  const size = { width: 64, height: 32 }
  it('既定は中心、fraction はそのまま', () => {
    expect(hotSpotFraction(undefined, size)).toEqual({ fx: 0.5, fy: 0.5 })
    expect(hotSpotFraction({ x: 0.25, y: 1, xunits: 'fraction', yunits: 'fraction' }, size)).toEqual({ fx: 0.25, fy: 1 })
  })
  it('pixels は左/下から、insetPixels は右/上から割合へ', () => {
    expect(hotSpotFraction({ x: 16, y: 8, xunits: 'pixels', yunits: 'pixels' }, size)).toEqual({ fx: 0.25, fy: 0.25 })
    expect(hotSpotFraction({ x: 16, y: 8, xunits: 'insetPixels', yunits: 'insetPixels' }, size)).toEqual({ fx: 0.75, fy: 0.75 })
  })
  it('中心 hotSpot はオフセット 0、下端までは表示高さの半分', () => {
    const p = iconPlacement(size, 1, undefined)
    expect(p.offsetX).toBeCloseTo(0)
    expect(p.offsetY).toBeCloseTo(0)
    expect(p.displayWidth).toBe(32)
    expect(p.displayHeight).toBe(16)
    expect(p.belowPx).toBe(8)
  })
  it('下端中央の hotSpot（ピン）は、画像中心を座標の上へ（offsetY は負）、ラベルは直下', () => {
    const p = iconPlacement(size, 1, { x: 0.5, y: 0, xunits: 'fraction', yunits: 'fraction' })
    expect(p.offsetY).toBeCloseTo(-16) // 自然 px で高さの半分だけ上
    expect(p.belowPx).toBe(0)
  })
  it('左下 hotSpot は画像中心を座標の右上へ', () => {
    const p = iconPlacement(size, 1, { x: 0, y: 0, xunits: 'fraction', yunits: 'fraction' })
    expect(p.offsetX).toBeCloseTo(32)
    expect(p.offsetY).toBeCloseTo(-16)
  })
  it('scale は表示サイズと倍率に効き、オフセット（自然 px）は変わらない', () => {
    const a = iconPlacement(size, 1, undefined)
    const b = iconPlacement(size, 2, { x: 0.5, y: 0, xunits: 'fraction', yunits: 'fraction' })
    expect(b.displayWidth).toBe(64)
    expect(b.sizeRatio).toBeCloseTo(a.sizeRatio * 2)
    expect(b.offsetY).toBeCloseTo(-16)
  })
})

describe('target: 飛行先の決定', () => {
  const doc = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>
    <Folder><name>F</name>
      <Placemark><name>pt</name><Point><coordinates>139.0,35.0</coordinates></Point></Placemark>
      <Placemark><name>line</name><LineString><coordinates>139.0,35.0 139.02,35.01</coordinates></LineString></Placemark>
      <Placemark><name>withview</name>
        <LookAt><longitude>140</longitude><latitude>36</latitude><range>77</range></LookAt>
        <Point><coordinates>140,36</coordinates></Point></Placemark>
    </Folder>
    <Placemark><name>nogeom</name></Placemark>
  </Document></kml>`)

  it('featureAtPath: 根・フォルダ・Placemark・範囲外', () => {
    expect(featureAtPath(doc, [])?.kind).toBe('Document')
    expect(featureAtPath(doc, [0])?.name).toBe('F')
    expect(featureAtPath(doc, [0, 1])?.name).toBe('line')
    expect(featureAtPath(doc, [0, 9])).toBeUndefined()
    expect(featureAtPath(doc, [0, 1, 0])).toBeUndefined() // Placemark の下は無い
  })
  it('featureBounds: Placemark / フォルダ（配下を合算）/ ジオメトリ無しは undefined', () => {
    expect(featureBounds(featureAtPath(doc, [0, 0])!)).toEqual([139, 35, 139, 35])
    expect(featureBounds(featureAtPath(doc, [0, 1])!)).toEqual([139, 35, 139.02, 35.01])
    expect(featureBounds(featureAtPath(doc, [0])!)).toEqual([139, 35, 140, 36])
    expect(featureBounds(featureAtPath(doc, [1])!)).toBeUndefined()
  })
  it('lookAtFromBounds: 点は固定距離、広がりがあれば範囲に応じて大きくなる', () => {
    expect(lookAtFromBounds([139, 35, 139, 35])).toMatchObject({ longitude: 139, latitude: 35, range: 800, tilt: 0 })
    const small = lookAtFromBounds([139, 35, 139.001, 35.001]).range
    const big = lookAtFromBounds([139, 35, 140, 36]).range
    expect(big).toBeGreaterThan(small)
    expect(small).toBeGreaterThanOrEqual(300)
  })
  it('lookAtFromBounds: 縦に長い範囲は縦、横に長い範囲は横（アスペクト 1.6 想定）で決まる', () => {
    const tall = lookAtFromBounds([139, 35, 139, 35.1]).range
    const wide = lookAtFromBounds([139, 35, 139.1 / 1.0, 35]).range
    expect(tall).toBeGreaterThan(0)
    expect(wide).toBeGreaterThan(0)
    // 同じ長さ(度)の南北と東西なら、東西は 1/1.6 の分だけ小さい距離で収まる（緯度補正の cos も効く）
    expect(wide).toBeLessThan(tall)
  })
  it('lookAtFromBounds: 表示領域が縦長（aspect が小さい）ほど、横に長い範囲は遠くから見る', () => {
    const b: [number, number, number, number] = [139, 35, 139.3, 35.05]
    expect(lookAtFromBounds(b, 1.0).range).toBeGreaterThan(lookAtFromBounds(b, 2.0).range)
  })
  it('resolveFlyView: 自身の視点 > 範囲、文書全体は最初の視点 > 全体の範囲、無ければ undefined', () => {
    expect(resolveFlyView(doc, [0, 2])).toMatchObject({ kind: 'LookAt', longitude: 140, range: 77 })
    expect(resolveFlyView(doc, [0, 0])).toMatchObject({ kind: 'LookAt', longitude: 139, range: 800 })
    expect(resolveFlyView(doc)).toMatchObject({ kind: 'LookAt', longitude: 140, range: 77 }) // 最初に見つかる視点
    expect(resolveFlyView(doc, [1])).toBeUndefined()
    expect(resolveFlyView(doc, [5])).toBeUndefined()
    const noView = parseKml('<kml><Document><Placemark><Point><coordinates>1,2</coordinates></Point></Placemark></Document></kml>')
    expect(resolveFlyView(noView)).toMatchObject({ kind: 'LookAt', longitude: 1, latitude: 2, range: 800 })
  })
})

describe('地図クリックでの Placemark 特定', () => {
  const doc = parseKml(`<kml><Document>
    <Folder><Placemark><name>A</name><Point><coordinates>139.0,35.0</coordinates></Point></Placemark></Folder>
    <Folder><Placemark><name>A</name><Point><coordinates>140.0,36.0</coordinates></Point></Placemark>
    <Placemark><name>L</name><LineString><coordinates>1,2 3,4</coordinates></LineString></Placemark></Folder>
  </Document></kml>`)
  it('parseFeaturePath は不正な値を弾く', () => {
    expect(parseFeaturePath('0/2/1')).toEqual([0, 2, 1])
    expect(parseFeaturePath('')).toEqual([])
    expect(parseFeaturePath('a/1')).toBeUndefined()
    expect(parseFeaturePath(undefined)).toBeUndefined()
  })
  it('同名でも位置が近い方を返す', () => {
    expect(findPlacemarkPath(doc, 'A', 140.0, 36.0)).toEqual([1, 0])
    expect(findPlacemarkPath(doc, 'A', 139.0, 35.0)).toEqual([0, 0])
    expect(findPlacemarkPath(doc, 'L', 1, 2)).toEqual([1, 1])
  })
  it('名前か位置が合わなければ undefined', () => {
    expect(findPlacemarkPath(doc, 'X', 139.0, 35.0)).toBeUndefined()
    expect(findPlacemarkPath(doc, 'A', 100, 10)).toBeUndefined()
  })
})

describe('バルーンの HTML 浄化', async () => {
  const { sanitizeHtml, expandBalloonText } = await import('./sanitize')
  it('script / on* / javascript: を落とし、安全な書式は残す', () => {
    const out = sanitizeHtml(
      '<b onclick="x()">太字</b><script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://e.com/">ok</a><img src="https://e.com/a.png" onerror="x()"><iframe src="https://e.com"></iframe>',
    )
    expect(out).not.toMatch(/script|onclick|onerror|javascript:|iframe/i)
    expect(out).toContain('<b>太字</b>')
    expect(out).toContain('href="https://e.com/"')
    expect(out).toContain('rel="noopener noreferrer"')
    expect(out).toContain('src="https://e.com/a.png"')
  })
  it('未知のタグは外して中身を残す / BalloonStyle のテンプレートを展開する', () => {
    expect(sanitizeHtml('<foo>中身</foo>')).toBe('中身')
    expect(expandBalloonText('<h1>$[name]</h1>$[description]$[x]', { name: 'N', description: 'D' })).toBe('<h1>N</h1>D$[x]')
  })
})

describe('IconStyle / LabelStyle のパース', () => {
  it('LabelStyle の color と scale を読む', () => {
    const d = parseKml(`<kml><Document><Style id="s"><LabelStyle><color>ff0000ff</color><scale>1.5</scale></LabelStyle><IconStyle><color>8000ff00</color></IconStyle></Style></Document></kml>`)
    expect(d.styles.s.label).toEqual({ scale: 1.5, color: { hex: '#ff0000', opacity: 1 } })
    expect(d.styles.s.icon?.color?.hex).toBe('#00ff00')
  })
})

describe('upgradeInsecureUrl', async () => {
  const { upgradeInsecureUrl } = await import('./style')
  it('https のページでだけ http を https へ直す', () => {
    expect(upgradeInsecureUrl('http://maps.google.com/a.png', 'https:')).toBe('https://maps.google.com/a.png')
    expect(upgradeInsecureUrl('http://maps.google.com/a.png', 'http:')).toBe('http://maps.google.com/a.png')
    expect(upgradeInsecureUrl('data:image/png;base64,xx', 'https:')).toBe('data:image/png;base64,xx')
    expect(upgradeInsecureUrl('blob:http://x/1', 'https:')).toBe('blob:http://x/1')
  })
})

describe('KMZ の往復（同梱ファイルの保持）', async () => {
  const { readKmlFile, writeKmz } = await import('./kmz')
  const { unzipSync } = await import('fflate')
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  const model = new Uint8Array([9, 8, 7])
  const kml =
    '<kml><Document><Style id="s"><IconStyle><Icon><href>files/pin.png</href></Icon></IconStyle></Style>' +
    '<Placemark><name>P</name><styleUrl>#s</styleUrl><Point><coordinates>139,35</coordinates></Point></Placemark></Document></kml>'

  it('writeKmz は doc.kml を先頭に、同梱ファイルをそのまま書き戻す', () => {
    const bytes = writeKmz(kml, { 'files/pin.png': png, 'models/a.dae': model, 'doc.kml': new Uint8Array([0]) })
    const z = unzipSync(bytes)
    expect(Object.keys(z)[0]).toBe('doc.kml')
    expect(new TextDecoder().decode(z['doc.kml'])).toBe(kml)
    expect([...z['files/pin.png']]).toEqual([...png])
    expect([...z['models/a.dae']]).toEqual([...model])
  })

  it('読み込み → 保存 → 再読み込みで、画像以外も含め中身が変わらない', async () => {
    const first = writeKmz(kml, { 'files/pin.png': png, 'models/a.dae': model })
    const r1 = await readKmlFile(new File([first as BlobPart], 'a.kmz'))
    expect(Object.keys(r1.files).sort()).toEqual(['files/pin.png', 'models/a.dae'])
    expect(Object.keys(r1.resources)).toEqual(['files/pin.png']) // 描画用の Blob URL は画像だけ
    const second = writeKmz(serializeKml(parseKml(r1.kml)), r1.files)
    const r2 = await readKmlFile(new File([second as BlobPart], 'b.kmz'))
    expect([...r2.files['files/pin.png']]).toEqual([...png])
    expect([...r2.files['models/a.dae']]).toEqual([...model])
    expect(parseKml(r2.kml).styles.s.icon?.href).toBe('files/pin.png')
  })

  it('KML 単体では files は空', async () => {
    const r = await readKmlFile(new File([kml], 'a.kml'))
    expect(r.files).toEqual({})
  })
})

describe('KMZ のメイン文書の選び方', async () => {
  const { readKmlFile, writeKmz } = await import('./kmz')
  const mk = (name: string) => `<kml><Document><name>${name}</name></Document></kml>`
  it('サブフォルダの .kml より、ルート直下の .kml を選ぶ', async () => {
    const bytes = writeKmz(mk('sub'), {}) // doc.kml を 'sub' にしておき、別名のルート kml を足す
    const { zipSync, strToU8 } = await import('fflate')
    const z = zipSync({ 'a/inner.kml': strToU8(mk('inner')), 'main.kml': strToU8(mk('main')) })
    const r = await readKmlFile(new File([z as BlobPart], 'x.kmz'))
    expect(r.kml).toContain('main')
    expect(Object.keys(r.files)).toEqual(['a/inner.kml'])
    expect(bytes.length).toBeGreaterThan(0)
  })
  it('ルート直下に .kml が無ければエラー', async () => {
    const { zipSync, strToU8 } = await import('fflate')
    const z = zipSync({ 'a/inner.kml': strToU8(mk('inner')) })
    await expect(readKmlFile(new File([z as BlobPart], 'x.kmz'))).rejects.toThrow('KMZ に .kml')
  })
})

describe('NetworkLink / Region のパース', () => {
  const doc = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
    <NetworkLink id="a"><name>n</name><refreshVisibility>1</refreshVisibility><flyToView>true</flyToView>
      <Link><href>x.kml</href><refreshMode>onInterval</refreshMode><refreshInterval>10</refreshInterval>
        <viewRefreshMode>onStop</viewRefreshMode><viewBoundScale>2</viewBoundScale><viewFormat>BBOX=[bboxWest]</viewFormat></Link></NetworkLink>
    <NetworkLink><Url><href>old.kml</href></Url></NetworkLink>
    <Folder><Region><LatLonAltBox><north>2</north><south>1</south><east>4</east><west>3</west><minAltitude>5</minAltitude></LatLonAltBox>
      <Lod><minLodPixels>128</minLodPixels></Lod></Region></Folder>
  </Document></kml>`)
  const [a, old, folder] = doc.root.children
  it('Link の各値と既定値の扱い（省略は undefined のまま）', () => {
    expect(a.kind).toBe('NetworkLink')
    if (a.kind !== 'NetworkLink') return
    expect(a.refreshVisibility).toBe(true)
    expect(a.flyToView).toBe(true)
    expect(a.link).toMatchObject({ href: 'x.kml', refreshMode: 'onInterval', refreshInterval: 10, viewRefreshMode: 'onStop', viewBoundScale: 2, viewFormat: 'BBOX=[bboxWest]' })
    expect(a.link?.viewRefreshTime).toBeUndefined()
  })
  it('旧形式の Url も Link として読む。警告は出ない', () => {
    expect(old.kind === 'NetworkLink' && old.link?.href).toBe('old.kml')
    expect(doc.warnings).toEqual([])
  })
  it('Region: LatLonAltBox と Lod（省略値は仕様の既定）', () => {
    expect(folder.region?.box).toMatchObject({ north: 2, south: 1, east: 4, west: 3, minAltitude: 5, altitudeMode: 'clampToGround' })
    expect(folder.region?.lod).toEqual({ minLodPixels: 128, maxLodPixels: -1, minFadeExtent: 0, maxFadeExtent: 0 })
  })
})

describe('NetworkLink の解決・更新（純関数）', async () => {
  const nl = await import('./networkLink')
  const ctx = { clientName: 'KMLEarthPro', clientVersion: '1.0', language: 'ja' }

  it('normalizeArchivePath: . と .. を畳み、アーカイブの外へは出ない', () => {
    expect(nl.normalizeArchivePath('a/./b/../c.kml')).toBe('a/c.kml')
    expect(nl.normalizeArchivePath('../x.kml')).toBeUndefined()
  })

  it('resolveHref: 絶対 URL（https ページでは https へ）', () => {
    expect(nl.resolveHref('http://e.com/a.kml', {}, undefined, 'https:')).toEqual({ kind: 'url', url: 'https://e.com/a.kml' })
    expect(nl.resolveHref('http://e.com/a.kml', {}, undefined, 'http:')).toEqual({ kind: 'url', url: 'http://e.com/a.kml' })
  })
  it('resolveHref: 相対は、URL 基準なら URL に、KMZ 基準なら同梱ファイルに解決する', () => {
    expect(nl.resolveHref('b/c.kml', { url: 'https://e.com/x/a.kml' }, undefined, 'https:')).toEqual({ kind: 'url', url: 'https://e.com/x/b/c.kml' })
    const files = { 'data/b.kml': 1, 'top.kml': 1 }
    expect(nl.resolveHref('data/b.kml?x=1#f', { dir: '' }, files, 'https:')).toEqual({ kind: 'file', name: 'data/b.kml' })
    expect(nl.resolveHref('../top.kml', { dir: 'data' }, files, 'https:')).toEqual({ kind: 'file', name: 'top.kml' })
    expect(nl.resolveHref('missing.kml', { dir: '' }, files, 'https:').kind).toBe('unresolved')
  })
  it('resolveHref: 基準の無い相対パス・未対応のスキームは理由つきで解決不能', () => {
    const r = nl.resolveHref('a.kml', {}, {}, 'https:')
    expect(r.kind === 'unresolved' && r.reason).toContain('基準')
    expect(nl.resolveHref('file:///etc/passwd', {}, undefined, 'https:').kind).toBe('unresolved')
  })

  it('buildLinkUrl: httpQuery の置換と連結（? の有無、フラグメント）', () => {
    const link = { href: 'x', httpQuery: 'client=[clientName]&v=[clientVersion]' }
    expect(nl.buildLinkUrl('https://e.com/a.kml', link, ctx, false)).toBe('https://e.com/a.kml?client=KMLEarthPro&v=1.0')
    expect(nl.buildLinkUrl('https://e.com/a.kml?k=1#f', link, ctx, false)).toBe('https://e.com/a.kml?k=1&client=KMLEarthPro&v=1.0#f')
    expect(nl.buildLinkUrl('https://e.com/a.kml', { href: 'x' }, ctx, false)).toBe('https://e.com/a.kml')
  })
  it('buildLinkUrl: viewFormat は withView のときだけ。値の無い [bbox*] は残す', () => {
    const link = { href: 'x', viewFormat: 'BBOX=[bboxWest],[bboxSouth]' }
    expect(nl.buildLinkUrl('https://e.com/a', link, ctx, false)).toBe('https://e.com/a')
    expect(nl.buildLinkUrl('https://e.com/a', link, ctx, true)).toBe('https://e.com/a?BBOX=[bboxWest],[bboxSouth]')
    const v = { ...ctx, view: { west: 1, south: 2, east: 3, north: 4 } }
    expect(nl.buildLinkUrl('https://e.com/a', link, v, true)).toBe('https://e.com/a?BBOX=1,2')
  })

  it('nextRefreshDelayMs: onChange は更新しない / onInterval は既定 4 秒（下限 1 秒）/ onExpire はヘッダから', () => {
    expect(nl.nextRefreshDelayMs({})).toBeUndefined()
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onInterval' })).toBe(4000)
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onInterval', refreshInterval: 30 })).toBe(30000)
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onInterval', refreshInterval: 0.1 })).toBe(1000)
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onExpire' }, { cacheControl: 'public, max-age=60' })).toBe(60000)
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onExpire' }, { expires: new Date(10_000 + 5000).toUTCString() }, 10_000 - (10_000 % 1000))).toBeGreaterThanOrEqual(1000)
    expect(nl.nextRefreshDelayMs({ refreshMode: 'onExpire' }, {})).toBeUndefined()
  })

  it('findNetworkLinks: 有効な NetworkLink だけ（非表示・href 無しは除く）', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <NetworkLink><name>a</name><Link><href>a.kml</href></Link></NetworkLink>
      <NetworkLink><name>off</name><visibility>0</visibility><Link><href>b.kml</href></Link></NetworkLink>
      <NetworkLink><name>nohref</name></NetworkLink>
      <Folder><visibility>0</visibility><NetworkLink><Link><href>c.kml</href></Link></NetworkLink></Folder>
      <Folder><NetworkLink><name>in</name><Link><href>d.kml</href></Link></NetworkLink></Folder>
    </Document></kml>`)
    expect(nl.findNetworkLinks(d).map((x) => [x.path, x.feature.name])).toEqual([[[0], 'a'], [[4, 0], 'in']])
  })
})

describe('Region の判定（純関数）', async () => {
  const rg = await import('./region')
  // 経度 10 度 × 緯度ほぼ 10 度（赤道付近）、1000×1000 px の表示
  const view = { west: 0, south: -5, east: 10, north: 5, widthPx: 1000, heightPx: 1000 }
  const box = (w: number, s: number, e: number, n: number) => ({ north: n, south: s, east: e, west: w, altitudeMode: 'clampToGround' as const })

  it('regionPixelSize: 表示範囲いっぱいなら画面の大きさ、1/10 なら約 100 px', () => {
    expect(rg.regionPixelSize(box(0, -5, 10, 5), view)).toBeCloseTo(1000, 0)
    expect(rg.regionPixelSize(box(0, 0, 1, 0.5), view)).toBeGreaterThan(40)
    expect(rg.regionPixelSize(box(0, -0.5, 1, 0.5), view)).toBeCloseTo(100, -1)
  })
  it('regionActive: 範囲が表示範囲の外なら無効', () => {
    expect(rg.regionActive({ box: box(20, 0, 21, 1) }, view)).toBe(false)
    expect(rg.regionActive({ box: box(1, 1, 2, 2) }, view)).toBe(true) // Lod 無しは重なれば有効
  })
  it('regionActive: Lod の下限・上限（上限 -1 は無制限）', () => {
    const b = box(0, -0.5, 1, 0.5) // 約 100 px
    expect(rg.regionActive({ box: b, lod: { minLodPixels: 128, maxLodPixels: -1, minFadeExtent: 0, maxFadeExtent: 0 } }, view)).toBe(false)
    expect(rg.regionActive({ box: b, lod: { minLodPixels: 50, maxLodPixels: -1, minFadeExtent: 0, maxFadeExtent: 0 } }, view)).toBe(true)
    expect(rg.regionActive({ box: b, lod: { minLodPixels: 50, maxLodPixels: 80, minFadeExtent: 0, maxFadeExtent: 0 } }, view)).toBe(false)
    expect(rg.regionActive({ box: b, lod: { minLodPixels: 50, maxLodPixels: 200, minFadeExtent: 0, maxFadeExtent: 0 } }, view)).toBe(true)
  })
  it('visiblePlacemarkKeys: 祖先の Region が無効なら配下は出ない。visibility=0 も除く', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>always</name><Point><coordinates>1,1</coordinates></Point></Placemark>
      <Folder><Region><LatLonAltBox><north>0.5</north><south>-0.5</south><east>1</east><west>0</west></LatLonAltBox><Lod><minLodPixels>500</minLodPixels></Lod></Region>
        <Placemark><name>needs big</name><Point><coordinates>0.5,0</coordinates></Point></Placemark></Folder>
      <Folder><Placemark><visibility>0</visibility><Point><coordinates>2,2</coordinates></Point></Placemark>
        <Placemark><name>shown</name><Point><coordinates>2,2</coordinates></Point></Placemark></Folder>
    </Document></kml>`)
    expect([...rg.visiblePlacemarkKeys(d, view)].sort()).toEqual(['0', '2/1'])
    const zoomed = { west: 0, south: -0.5, east: 1, north: 0.5, widthPx: 1000, heightPx: 1000 } // Region が約 1000 px
    expect([...rg.visiblePlacemarkKeys(d, zoomed)].sort()).toEqual(['0', '1/0', '2/1'])
    expect(rg.hasRegions(d)).toBe(true)
  })
})
