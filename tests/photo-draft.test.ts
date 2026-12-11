// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// happy-dom は画像を読み込まない（読み込み完了が来ない）ので、画像の寸法の取得は差し替える
vi.mock('../src/kml/icon', async (orig) => ({ ...(await orig<typeof import('../src/kml/icon')>()), loadIconSize: async () => ({ width: 200, height: 100 }) }))

import { aimPhotoAtPoint, changePhotoShape, choosePhotoImage, commitPhotoDraft } from '../src/kml/entry-actions'
import { parseKml } from '../src/kml/parse'
import { aimAtPoint, bearingTo, changeShape, defaultFarM, defaultPhotoGeo, destination, distanceM, newPhotoOverlay, volumeForShape, wrap180, wrap360 } from '../src/kml/photo-overlay'
import { rectAspect } from '../src/kml/photo-geometry'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'
import type { PhotoOverlay } from '../src/kml/types'
import { PENDING_ID, useKmlStore } from '../src/store/kmlStore'
import { usePhotoDraft, type PhotoDraft } from '../src/store/photoDraftStore'

const ANCHOR = { lng: 139.7, lat: 35.7, widthDeg: 0.006 }
const KML = '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name><Folder><name>F</name></Folder></Document></kml>'
const near = (a: number, b: number, d = 6) => expect(a).toBeCloseTo(b, d)

describe('方位・距離', () => {
  it('方位: 北 0・東 90・南 180・西 270。往復（destination → bearingTo / distanceM）で戻る', () => {
    const o = { lng: 139.7, lat: 35.7 }
    near(bearingTo(o, { lng: o.lng, lat: o.lat + 0.01 }), 0)
    near(bearingTo(o, { lng: o.lng + 0.01, lat: o.lat }), 90)
    near(bearingTo(o, { lng: o.lng, lat: o.lat - 0.01 }), 180)
    near(bearingTo(o, { lng: o.lng - 0.01, lat: o.lat }), 270)
    for (const b of [0, 33, 90, 200, 315]) {
      const p = destination(o, b, 500)
      near(distanceM(o, p), 500, 1)
      near(bearingTo(o, p), b, 2)
    }
  })
  it('角度の正規化', () => {
    expect(wrap180(190)).toBe(-170)
    expect(wrap180(-190)).toBe(170)
    expect(wrap180(180)).toBe(180)
    expect(wrap180(-180)).toBe(180)
    expect(wrap360(-10)).toBe(350)
    expect(wrap360(370)).toBe(10)
  })
})

describe('既定の位置・視点・視体積', () => {
  it('矩形: 写真の位置は画面の中心。視点は、その南（画面の幅の約 1/3 手前）から北を向く。視体積は、写真の縦横比（水平 ±30°）', () => {
    const g = defaultPhotoGeo(ANCHOR, 1.5)
    expect(g.point).toEqual({ lng: 139.7, lat: 35.7 })
    expect(g.shape).toBe('rectangle')
    expect(g.camera.heading).toBe(0)
    expect(g.camera.tilt).toBe(90)
    expect(g.camera.lat).toBeLessThan(35.7)
    near(g.camera.lng, 139.7, 9)
    near(distanceM(g.camera, g.point), defaultFarM(ANCHOR), 1)
    expect(g.volume.leftFov).toBe(-30)
    near(rectAspect(g.volume)!, 1.5, 9)
  })
  it('球・円筒: 視点は写真の位置。球は全周。円筒は横が全周・縦は写真の縦横比が歪まない高さ', () => {
    const s = defaultPhotoGeo(ANCHOR, 2, 'sphere')
    expect(s.camera.lng).toBe(s.point.lng)
    expect(s.volume).toMatchObject({ leftFov: -180, rightFov: 180, bottomFov: -90, topFov: 90 })
    // 円筒: 写真の縦横比 4 → 周 2π に対して高さ 2π / 4 → y = ±π / 4 → 上下 atan(π / 4)
    const c = volumeForShape('cylinder', 4)
    near(c.topFov, (Math.atan(Math.PI / 4) * 180) / Math.PI, 9)
    expect(c.leftFov).toBe(-180)
  })
  it('形状の変更: 球・円筒は視点を写真の位置へ。矩形へ戻すと、視点を写真の位置から離す。同じ形状は変えない', () => {
    const rect = defaultPhotoGeo(ANCHOR, 1.5)
    const pano = changeShape(rect, 'sphere', 1.5, 100)
    expect(pano.camera.lng).toBe(rect.point.lng)
    expect(pano.volume.rightFov).toBe(180)
    const back = changeShape(pano, 'rectangle', 1.5, 100)
    near(distanceM(back.camera, back.point), 100, 1)
    near(back.volume.rightFov, 30, 9)
    expect(changeShape(rect, 'rectangle', 1.5, 100)).toBe(rect)
  })
  it('写真の位置へ向ける: heading が、視点から写真の位置への方位になる。同じ場所なら変えない', () => {
    const g = { ...defaultPhotoGeo(ANCHOR, 1.5), camera: { ...defaultPhotoGeo(ANCHOR, 1.5).camera, lng: 139.69, lat: 35.7, heading: 123 } }
    near(aimAtPoint(g).camera.heading, 90, 1)
    const pano = defaultPhotoGeo(ANCHOR, 1.5, 'sphere')
    expect(aimAtPoint(pano)).toBe(pano)
  })
})

describe('PhotoOverlay の組み立て', () => {
  it('視点は Camera（relativeToGround）・位置は Point（clampToGround）・カメラのアイコン。回転 0 は出さない。保存・再読み込みで保たれる', () => {
    const geo = { ...defaultPhotoGeo(ANCHOR, 1.5), rotation: 0 }
    const p = newPhotoOverlay({ name: '写真', description: ' ', href: 'files/p.jpg', geo })
    expect(p).toMatchObject({ kind: 'PhotoOverlay', name: '写真', href: 'files/p.jpg', shape: 'rectangle', visibility: true })
    expect(p.description).toBeUndefined()
    expect(p.rotation).toBeUndefined()
    expect(p.view).toMatchObject({ kind: 'Camera', altitudeMode: 'relativeToGround', tilt: 90, roll: 0 })
    expect(p.point).toMatchObject({ type: 'Point', altitudeMode: 'clampToGround', coordinates: [139.7, 35.7, 0] })
    expect(p.style?.icon?.href).toContain('kml/shapes/camera.png')
    const again = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${serializeKml({ root: { kind: 'Document', visibility: true, open: true, children: [p] }, styles: {}, styleMaps: {}, warnings: [] }).replace(/^[\s\S]*?<Document>|<\/Document>[\s\S]*$/g, '')}</Document></kml>`)
    expect((again.root.children[0] as PhotoOverlay).viewVolume).toEqual(p.viewVolume)
    expect((again.root.children[0] as PhotoOverlay).view).toMatchObject({ heading: 0, altitude: 2 })
  })
})

describe('下書き（ストア）', () => {
  beforeEach(() => usePhotoDraft.setState({ draft: null }))
  const start = () => usePhotoDraft.getState().start({ kind: 'panel', folderId: PENDING_ID }, ANCHOR, defaultPhotoGeo(ANCHOR, 4 / 3))
  it('位置の編集は履歴（Undo / Redo）に積まれ、ドラッグは 1 手。動かさなければ積まない', () => {
    start()
    const st = usePhotoDraft.getState()
    const g0 = st.draft!.geo
    st.beginDrag()
    st.dragGeo({ ...g0, camera: { ...g0.camera, heading: 10 } })
    st.dragGeo({ ...g0, camera: { ...g0.camera, heading: 20 } })
    st.endDrag(true)
    expect(usePhotoDraft.getState().draft!.past).toHaveLength(1)
    expect(usePhotoDraft.getState().draft!.geo.camera.heading).toBe(20)
    st.beginDrag()
    st.endDrag(false)
    expect(usePhotoDraft.getState().draft!.past).toHaveLength(1)
    st.undo()
    expect(usePhotoDraft.getState().draft!.geo).toEqual(g0)
    st.redo()
    expect(usePhotoDraft.getState().draft!.geo.camera.heading).toBe(20)
    st.setGeo({ ...g0, rotation: 5 })
    expect(usePhotoDraft.getState().draft!.future).toHaveLength(0) // 新しい編集で Redo は捨てる
  })
  it('画像を選ぶと、視体積が、その縦横比になる。形状の変更・写真の位置へ向ける・キャンセル', () => {
    start()
    choosePhotoImage({ kind: 'url', url: 'https://example.com/p.jpg', width: 300, height: 100 })
    near(rectAspect(usePhotoDraft.getState().draft!.geo.volume)!, 3, 9)
    changePhotoShape('cylinder')
    expect(usePhotoDraft.getState().draft!.geo.shape).toBe('cylinder')
    expect(usePhotoDraft.getState().draft!.past).toHaveLength(1)
    changePhotoShape('rectangle')
    usePhotoDraft.getState().setGeo({ ...usePhotoDraft.getState().draft!.geo, camera: { ...usePhotoDraft.getState().draft!.geo.camera, heading: 77 } })
    aimPhotoAtPoint()
    near(usePhotoDraft.getState().draft!.geo.camera.heading, 0, 1) // 南から北（写真の位置）を見る
    usePhotoDraft.getState().cancel()
    expect(usePhotoDraft.getState().draft).toBeNull()
  })
})

describe('確定（commitPhotoDraft）', () => {
  beforeEach(() => {
    usePhotoDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(KML) }], folders: [], selection: null })
  })
  const draftOf = (o: Partial<PhotoDraft> = {}): PhotoDraft => ({
    target: { kind: 'doc', entryId: 'A', folderPath: [0] },
    name: '新しい写真', description: '', image: { kind: 'file', name: 'p.jpg', mime: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]), url: 'blob:x', width: 400, height: 300 },
    geo: defaultPhotoGeo(ANCHOR, 4 / 3), anchor: ANCHOR, past: [], future: [], ...o,
  })
  it('KML レイヤーのフォルダへ: PhotoOverlay が入り、画像は files/ に同梱される。下書きは閉じる。画像が無ければ入れない', () => {
    expect(commitPhotoDraft(draftOf({ image: null }))).toBe(false)
    usePhotoDraft.setState({ draft: draftOf() })
    expect(commitPhotoDraft(usePhotoDraft.getState().draft!)).toBe(true)
    expect(usePhotoDraft.getState().draft).toBeNull()
    const e = useKmlStore.getState().entries[0]
    const p = featureAtPath(e.doc!, [0, 0]) as PhotoOverlay
    expect(p).toMatchObject({ kind: 'PhotoOverlay', name: '新しい写真', href: 'files/p.jpg', shape: 'rectangle' })
    expect(Object.keys(e.files!)).toEqual(['files/p.jpg'])
    expect(e.resources!['files/p.jpg']).toBe('blob:x')
    expect(e.file!.name).toMatch(/\.kmz$/)
  })
  it('URL の画像はそのまま参照。パネルのフォルダへは、新しい KML レイヤー', () => {
    expect(commitPhotoDraft(draftOf({ target: { kind: 'panel', folderId: PENDING_ID }, image: { kind: 'url', url: 'https://example.com/p.jpg', width: 10, height: 10 }, name: '' }))).toBe(true)
    const added = useKmlStore.getState().entries.find((e) => e.id !== 'A')!
    expect(added.name).toBe('無題 - フォト オーバーレイ')
    expect((added.doc!.root.children[0] as PhotoOverlay).href).toBe('https://example.com/p.jpg')
  })
})

describe('既存の PhotoOverlay の編集', () => {
  const PHOTO = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>A</name>
<PhotoOverlay><name>old</name><description>d</description>
<Camera><longitude>139.69</longitude><latitude>35.68</latitude><altitude>40</altitude><heading>30</heading><tilt>85</tilt><roll>2</roll><altitudeMode>absolute</altitudeMode></Camera>
<Style><IconStyle><scale>2</scale></IconStyle></Style>
<color>80ffffff</color><Icon><href>files/o.jpg</href></Icon><rotation>5</rotation>
<ViewVolume><leftFov>-20</leftFov><rightFov>20</rightFov><bottomFov>-10</bottomFov><topFov>10</topFov><near>7</near></ViewVolume>
<ImagePyramid><tileSize>256</tileSize><maxWidth>512</maxWidth><maxHeight>256</maxHeight></ImagePyramid>
<Point><altitudeMode>relativeToGround</altitudeMode><coordinates>139.7,35.69,12</coordinates></Point><shape>rectangle</shape></PhotoOverlay></Document></kml>`
  beforeEach(() => {
    usePhotoDraft.setState({ draft: null })
    useKmlStore.setState({ entries: [{ id: 'A', name: 'A', status: 'loaded', doc: parseKml(PHOTO), resources: { 'files/o.jpg': 'blob:o' } }], folders: [], selection: null })
  })
  const photo = () => featureAtPath(useKmlStore.getState().entries[0].doc!, [0]) as PhotoOverlay

  it('編集用の位置・視点・視体積を、既存の PhotoOverlay から作る（Camera がなければ既定の視点）', async () => {
    const { geoFromPhotoOverlay } = await import('../src/kml/photo-overlay')
    const g = geoFromPhotoOverlay(photo())!
    expect(g.point).toEqual({ lng: 139.7, lat: 35.69 })
    expect(g.camera).toEqual({ lng: 139.69, lat: 35.68, altitude: 40, heading: 30, tilt: 85, roll: 2 })
    expect(g.volume).toEqual({ leftFov: -20, rightFov: 20, bottomFov: -10, topFov: 10, near: 7 })
    expect(g.rotation).toBe(5)
    const noView = geoFromPhotoOverlay({ ...photo(), view: undefined })!
    expect(noView.camera.heading).toBe(0)
    expect(distanceM(noView.camera, noView.point)).toBeGreaterThan(10)
    expect(geoFromPhotoOverlay({ ...photo(), point: undefined })).toBeNull()
  })
  it('触っていない視点・写真・スタイル・Point の高さは、そのまま。名前・位置・視野・回転が変わる', async () => {
    const { updatePhotoAt } = await import('../src/kml/doc-edit')
    const { geoFromPhotoOverlay } = await import('../src/kml/photo-overlay')
    const doc = useKmlStore.getState().entries[0].doc!
    const g = geoFromPhotoOverlay(photo())!
    const next = updatePhotoAt(doc, [0], { name: '新', description: '', shape: 'rectangle', point: { lng: 139.8, lat: 35.7 }, volume: { ...g.volume, leftFov: -25 }, rotation: 0 })!
    const p = featureAtPath(next, [0]) as PhotoOverlay
    expect(p).toMatchObject({ name: '新', href: 'files/o.jpg', color: { opacity: expect.closeTo(0.5, 1) }, view: { altitudeMode: 'absolute', altitude: 40 }, imagePyramid: { tileSize: 256 } })
    expect(p.description).toBeUndefined()
    expect(p.rotation).toBeUndefined()
    expect(p.point).toMatchObject({ altitudeMode: 'relativeToGround', coordinates: [139.8, 35.7, 12] })
    expect(p.viewVolume?.leftFov).toBe(-25)
    expect(p.style?.icon?.scale).toBe(2)
    expect(updatePhotoAt(doc, [], { name: '', description: '', shape: 'sphere', point: { lng: 0, lat: 0 }, volume: g.volume, rotation: 0 })).toBeNull()
  })
  it('確定（edit）: 視点を触らなければ文書の視点のまま。触ると Camera（relativeToGround）に。画像を選び直すと href が替わり ImagePyramid が消える', async () => {
    const { startPhotoEdit } = await import('../src/kml/entry-actions')
    expect(await startPhotoEdit('A', [0])).toBe(true)
    let d = usePhotoDraft.getState().draft!
    expect(d.target).toEqual({ kind: 'edit', entryId: 'A', path: [0] })
    expect(d).toMatchObject({ name: 'old', description: 'd' })
    expect(d.image).toMatchObject({ kind: 'existing', href: 'files/o.jpg' })
    usePhotoDraft.getState().patch({ name: '編集後' })
    usePhotoDraft.getState().setGeo({ ...d.geo, rotation: 9 })
    expect(commitPhotoDraft(usePhotoDraft.getState().draft!)).toBe(true)
    expect(usePhotoDraft.getState().draft).toBeNull()
    let p = photo()
    expect(p).toMatchObject({ name: '編集後', rotation: 9, href: 'files/o.jpg', view: { altitudeMode: 'absolute', altitude: 40 }, imagePyramid: { tileSize: 256 } })
    // 2 回目: 視点を変え、画像を選び直す
    const id = useKmlStore.getState().entries[0].id
    expect(await startPhotoEdit(id, [0])).toBe(true)
    d = usePhotoDraft.getState().draft!
    usePhotoDraft.getState().setGeo({ ...d.geo, camera: { ...d.geo.camera, heading: 120 } })
    choosePhotoImage({ kind: 'file', name: 'new.jpg', mime: 'image/jpeg', bytes: new Uint8Array([1]), url: 'blob:n', width: 100, height: 50 })
    expect(commitPhotoDraft(usePhotoDraft.getState().draft!)).toBe(true)
    p = photo()
    expect(p.view).toMatchObject({ kind: 'Camera', heading: 120, altitudeMode: 'relativeToGround' })
    expect(p.href).toBe('files/new.jpg')
    expect(p.imagePyramid).toBeUndefined()
    expect(Object.keys(useKmlStore.getState().entries[0].files!)).toEqual(['files/new.jpg'])
  })
  it('キャンセルでは変わらない。PhotoOverlay でない・NetworkLink の先は、開始しない', async () => {
    const { startPhotoEdit } = await import('../src/kml/entry-actions')
    const before = JSON.stringify(photo())
    await startPhotoEdit('A', [0])
    usePhotoDraft.getState().patch({ name: '捨てる' })
    usePhotoDraft.getState().cancel()
    expect(JSON.stringify(photo())).toBe(before)
    expect(await startPhotoEdit('A', [])).toBe(false)
    expect(await startPhotoEdit('nope', [0])).toBe(false)
  })
})
