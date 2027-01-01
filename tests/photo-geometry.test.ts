// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseKml } from '../src/kml/parse'
import { resolveFlyView } from '../src/kml/target'
import { photoCloseView, PHOTO_CLOSE_RANGE_M, buildPanoMesh, centerAzimuth, DEFAULT_PANO_VOLUME, DEFAULT_RECT_VOLUME, dragStep, halfHFovFromAspect, halfVFovFromAspect, pyramidTopHref, rectAspect, resolveVolume, sphereDir, viewBasis } from '../src/kml/photo-geometry'

const near = (a: number[], b: number[], d = 6) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], d))

describe('視体積', () => {
  it('省略された値は、形状の既定で補う（矩形と全周で違う）', () => {
    expect(resolveVolume('rectangle', undefined)).toEqual(DEFAULT_RECT_VOLUME)
    expect(resolveVolume('sphere', undefined)).toEqual(DEFAULT_PANO_VOLUME)
    expect(resolveVolume(undefined, { leftFov: -10 }).leftFov).toBe(-10)
    expect(resolveVolume('cylinder', { leftFov: -10 }).rightFov).toBe(180)
  })
  it('矩形の面の縦横比 = (tan 右 − tan 左) / (tan 上 − tan 下)', () => {
    expect(rectAspect({ leftFov: -45, rightFov: 45, bottomFov: -45, topFov: 45, near: 1 })).toBeCloseTo(1, 9)
    expect(rectAspect({ leftFov: -45, rightFov: 45, bottomFov: -22.5, topFov: 22.5, near: 1 })).toBeCloseTo(2 / (2 * Math.tan(Math.PI / 8)), 9)
    expect(rectAspect({ leftFov: 10, rightFov: 10, bottomFov: -5, topFov: 5, near: 1 })).toBeNull() // 幅が 0
  })
  it('縦横比 ↔ 視野: 往復で戻る。正方形なら同じ角度', () => {
    expect(halfVFovFromAspect(30, 1)).toBeCloseTo(30, 9)
    const v = halfVFovFromAspect(30, 1.5)
    expect(halfHFovFromAspect(v, 1.5)).toBeCloseTo(30, 9)
    // 縦横比を保つ: 面の幅 / 高さ が、与えた縦横比になる
    expect(rectAspect({ leftFov: -30, rightFov: 30, bottomFov: -v, topFov: v, near: 1 })).toBeCloseTo(1.5, 9)
  })
  it('全周写真の最初の向きは、視体積の中心', () => {
    expect(centerAzimuth(DEFAULT_PANO_VOLUME)).toBe(0)
    expect(centerAzimuth({ ...DEFAULT_RECT_VOLUME, leftFov: 10, rightFov: 50 })).toBe(30)
  })
})

describe('全周写真のメッシュ', () => {
  it('球: 方位 0・仰角 0 は -z、方位 90 は +x、仰角 90 は +y（右・上が正）', () => {
    near(sphereDir(0, 0), [0, 0, -1])
    near(sphereDir(90, 0), [1, 0, 0])
    near(sphereDir(-90, 0), [-1, 0, 0])
    near(sphereDir(0, 90), [0, 1, 0])
  })
  it('球のメッシュ: 全周で、頂点は単位球の上・画像の左上が (0, 0)・右下が (1, 1)', () => {
    const m = buildPanoMesh('sphere', { leftFov: -180, rightFov: 180, bottomFov: -90, topFov: 90, near: 1 })
    for (let i = 0; i < m.positions.length; i += 3) expect(Math.hypot(m.positions[i], m.positions[i + 1], m.positions[i + 2])).toBeCloseTo(1, 5)
    expect([m.uvs[0], m.uvs[1]]).toEqual([0, 1]) // 最初の頂点 = 左下（az = -180・el = -90）→ v は 1（画像の下）
    expect([m.uvs[m.uvs.length - 2], m.uvs[m.uvs.length - 1]]).toEqual([1, 0]) // 最後 = 右上
    expect(Math.max(...m.indices)).toBe(m.positions.length / 3 - 1)
    expect(m.indices.length % 6).toBe(0)
  })
  it('部分的な範囲（全周でない写真）は、その角度の範囲だけを覆う', () => {
    const m = buildPanoMesh('sphere', { leftFov: -30, rightFov: 30, bottomFov: -20, topFov: 20, near: 1 })
    // 左端の中ほどの頂点: 方位 -30・仰角 0
    const segW = Math.ceil(60 * 0.25)
    const segH = Math.ceil(40 * 0.25)
    const mid = (segH / 2) * (segW + 1)
    near([m.positions[mid * 3], m.positions[mid * 3 + 1], m.positions[mid * 3 + 2]], sphereDir(-30, 0))
  })
  it('円筒: 縦は y = tan(下)〜tan(上)、半径 1。1 段（縦に分割しない）', () => {
    const m = buildPanoMesh('cylinder', { leftFov: -180, rightFov: 180, bottomFov: -20, topFov: 30, near: 1 })
    const ys = Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1])
    expect(Math.min(...ys)).toBeCloseTo(Math.tan((-20 * Math.PI) / 180), 6)
    expect(Math.max(...ys)).toBeCloseTo(Math.tan((30 * Math.PI) / 180), 6)
    for (let i = 0; i < m.positions.length; i += 3) expect(Math.hypot(m.positions[i], m.positions[i + 2])).toBeCloseTo(1, 5)
  })
})

describe('見回し', () => {
  it('視点の基底: yaw 0・pitch 0 は、右 +x・上 +y・前 -z。直交している', () => {
    const b = viewBasis(0, 0)
    near(b.right, [1, 0, 0])
    near(b.up, [0, 1, 0])
    near(b.forward, [0, 0, -1])
    const c = viewBasis(40, 25)
    const dot = (a: number[], d: number[]) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2]
    expect(dot(c.right, c.up)).toBeCloseTo(0, 9)
    expect(dot(c.right, c.forward)).toBeCloseTo(0, 9)
    expect(dot(c.up, c.forward)).toBeCloseTo(0, 9)
    expect(dot(c.up, [0, 1, 0])).toBeGreaterThan(0) // 上は、いつも上向き
  })
  it('yaw 90 は、前が +x（右を向く）', () => {
    near(viewBasis(90, 0).forward, [1, 0, 0])
  })
  it('ドラッグ: 右へ引くと、左が見える（yaw が減る）。下へ引くと、上が見える（pitch が増える）', () => {
    const s = dragStep(100, 0, 500, 50)
    expect(s.dyaw).toBeCloseTo(-10, 9)
    expect(dragStep(0, 100, 500, 50).dpitch).toBeCloseTo(10, 9)
  })
})

describe('ImagePyramid', () => {
  it('タイルの URL は、レベル 0 の 1 枚にする', () => {
    expect(pyramidTopHref('http://x/$[level]/$[x]/$[y].jpg')).toBe('http://x/0/0/0.jpg')
    expect(pyramidTopHref('files/a.jpg')).toBe('files/a.jpg')
  })
})

describe('縦横比に合わせた視体積', () => {
  it('左右はそのまま、上下だけが、縦横比に合う。上下の中心は保つ', async () => {
    const { fitVolumeToAspect } = await import('../src/kml/photo-geometry')
    const v = fitVolumeToAspect({ leftFov: -30, rightFov: 45, bottomFov: -5, topFov: 15, near: 3 }, 2)
    expect(v.leftFov).toBe(-30)
    expect(v.rightFov).toBe(45)
    expect(v.near).toBe(3)
    expect(rectAspect(v)).toBeCloseTo(2, 9)
    expect((Math.tan((v.topFov * Math.PI) / 180) + Math.tan((v.bottomFov * Math.PI) / 180)) / 2).toBeCloseTo((Math.tan((15 * Math.PI) / 180) + Math.tan((-5 * Math.PI) / 180)) / 2, 9)
  })
})

describe('写真を閉じたときの視点', () => {
  it('地点を中心に真上から。向きは写真の視点のまま', () => {
    const view = photoCloseView({
      point: { type: 'Point', coordinates: [139.7, 35.6, 12] },
      view: { kind: 'Camera', longitude: 1, latitude: 2, altitude: 3, heading: 30, tilt: 90, roll: 0, altitudeMode: 'absolute' },
    } as Parameters<typeof photoCloseView>[0])
    expect(view).toEqual({ kind: 'LookAt', longitude: 139.7, latitude: 35.6, altitude: 0, altitudeMode: 'clampToGround', heading: 30, tilt: 0, range: PHOTO_CLOSE_RANGE_M })
  })
  it('地点が無ければ動かさない', () => {
    expect(photoCloseView({})).toBeUndefined()
  })
})

describe('読み込み直後の視点（PhotoOverlay）', () => {
  const photo = (lon: number, extra = '') => `<PhotoOverlay><Camera><longitude>${lon}</longitude><latitude>39</latitude><altitude>6</altitude><tilt>90</tilt></Camera>${extra}<Point><coordinates>${lon},39</coordinates></Point></PhotoOverlay>`
  const doc = (body: string) => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`)

  it('Camera は使わず、地点を 500 m の真上から見る（Issue #65 のサンプル）', () => {
    const d = parseKml(readFileSync('sampledata/PhotoOverlay/sphere/gigapan_76564.kml', 'utf8'))
    expect(resolveFlyView(d)).toMatchObject({ kind: 'LookAt', longitude: 141.932421, latitude: 39.35353, heading: 0, tilt: 0, range: 500 })
  })
  it('写真が複数なら、全部の地点が収まる', () => {
    const v = resolveFlyView(doc(photo(141) + photo(141.1)))!
    expect(v).toMatchObject({ kind: 'LookAt', tilt: 0 })
    expect(v.longitude).toBeCloseTo(141.05)
  })
  it('文書のほかの LookAt があれば、それを使う', () => {
    const look = '<Placemark><LookAt><longitude>10</longitude><latitude>20</latitude><range>99</range></LookAt></Placemark>'
    expect(resolveFlyView(doc(photo(141) + look))).toMatchObject({ longitude: 10, range: 99 })
  })
  it('地点の無い写真は、Camera へ飛ぶ', () => {
    expect(resolveFlyView(doc('<PhotoOverlay><Camera><longitude>1</longitude><latitude>2</latitude></Camera></PhotoOverlay>'))).toMatchObject({ kind: 'Camera' })
  })
  it('写真を選んだときは、写真の視点（Camera）のまま', () => {
    expect(resolveFlyView(doc(photo(141)), [0])).toMatchObject({ kind: 'Camera', tilt: 90 })
  })
})
