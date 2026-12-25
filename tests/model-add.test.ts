// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { documentModels } from '../src/adapters/model-controller'
import { commitModelDraft } from '../src/kml/entry-actions'
import { joinPath } from '../src/kml/model-asset'
import { gltfAxesInEnu, modelHeights, rotateModel } from '../src/kml/model-pose'
import { parseKml } from '../src/kml/parse'
import type { ModelGeom, Placemark } from '../src/kml/types'
import { useKmlStore } from '../src/store/kmlStore'
import { arrangeModelFiles, defaultModelGeom, startModelDraftAt } from '../src/store/modelActions'
import { useModelDraft } from '../src/store/modelDraftStore'

const bytes = (s: string) => new TextEncoder().encode(s)
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9))

describe('向きと高さ', () => {
  const o = { heading: 0, tilt: 0, roll: 0 }
  it('heading は北から東へ回る。tilt・roll は、軸の正の側から見て時計回り', () => {
    close(rotateModel([0, 1, 0], { ...o, heading: 90 }), [1, 0, 0]) // 北 → 東
    close(rotateModel([0, 1, 0], { ...o, tilt: 90 }), [0, 0, -1]) // 北 → 下
    close(rotateModel([1, 0, 0], { ...o, roll: 90 }), [0, 0, 1]) // 東 → 上
  })
  it('roll → tilt → heading の順に回す', () => {
    close(rotateModel([1, 0, 0], { heading: 90, tilt: 90, roll: 90 }), rotateModel(rotateModel(rotateModel([1, 0, 0], { ...o, roll: 90 }), { ...o, tilt: 90 }), { ...o, heading: 90 }))
  })
  it('glTF の軸: +Z は北・+Y は上・+X は西。縮尺は KML の軸（x 東・y 北・z 上）', () => {
    const [x, y, z] = gltfAxesInEnu({ ...o, scale: { x: 2, y: 3, z: 4 } })
    close(x, [-2, 0, 0])
    close(y, [0, 0, 4])
    close(z, [0, 3, 0])
  })
  it('高さ: 地表・地表からの高さ・標高。地形を消すと地表は 0', () => {
    const g = (altitudeMode: ModelGeom['altitudeMode']): ModelGeom => ({ ...defaultModelGeom({ lng: 0, lat: 0 }), altitudeMode, coordinates: [0, 0, 10] })
    expect(modelHeights(g('clampToGround'), true, 2240, -7)).toEqual({ ellipsoid: 2240, msl: 2247 })
    expect(modelHeights(g('relativeToGround'), true, 2240, -7)).toEqual({ ellipsoid: 2250, msl: 2257 })
    expect(modelHeights(g('absolute'), true, 2240, -7)).toEqual({ ellipsoid: 3, msl: 10 })
    expect(modelHeights(g('relativeToGround'), false, undefined, 36)).toEqual({ ellipsoid: 10, msl: 10 })
    expect(modelHeights(g('absolute'), false, undefined, 36)).toEqual({ ellipsoid: 46, msl: 10 })
  })
})

describe('選んだファイルの配置', () => {
  const file = (name: string, text = name) => ({ name, bytes: bytes(text) })
  it('参照している相対パスの位置に置く。上へ出る参照は、モデルを深く置く', () => {
    const dae = '<COLLADA><image><init_from>../images/a.png</init_from></image><image><init_from>b%20c.png</init_from></image></COLLADA>'
    const got = arrangeModelFiles([file('house.dae', dae), file('a.png'), file('b c.png')])
    expect(got.href).toBe('models/house/m/house.dae')
    expect(Object.keys(got.files).sort()).toEqual(['models/house/images/a.png', 'models/house/m/b c.png', 'models/house/m/house.dae'])
    expect(got.aliases).toEqual([])
    expect(got.missing).toEqual([])
    expect(joinPath('models/house/m/', '../images/a.png')).toBe('models/house/images/a.png')
  })
  it('絶対パスの参照は、ResourceMap の Alias にする。足りないファイルは知らせる', () => {
    const dae = '<COLLADA><image><init_from>file:///C:/tex/a.png</init_from></image><image><init_from>none.png</init_from></image></COLLADA>'
    const got = arrangeModelFiles([file('x.dae', dae), file('a.png')])
    expect(got.aliases).toHaveLength(1)
    expect(got.aliases[0].sourceHref).toContain('C:/tex/a.png')
    expect(got.aliases[0].targetHref).toBe('models/x/a.png')
    expect(got.missing).toEqual(['none.png'])
  })
  it('同じ名前のモデルがあれば、別のフォルダにする。モデルが無ければ失敗', () => {
    expect(arrangeModelFiles([file('a.glb')], { 'models/a/a.glb': bytes('') }).href).toBe('models/a-2/a.glb')
    expect(() => arrangeModelFiles([file('a.png')])).toThrow('モデルのファイル')
  })
})

describe('確定', () => {
  beforeEach(() => {
    useModelDraft.getState().cancel()
    useKmlStore.setState({ entries: [{ id: 'd', name: 'M', status: 'loaded', doc: parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>M</name></Document></kml>') }] })
  })

  it('ファイルを選ぶまで確定できない。確定すると、Placemark と同梱ファイルが入る', () => {
    startModelDraftAt({ kind: 'doc', entryId: 'd', folderPath: [] }, { lng: 139.75, lat: 35.68 })
    expect(commitModelDraft(useModelDraft.getState().draft!)).toBe(false)
    useModelDraft.getState().patch({ name: '塔', files: { 'models/a/a.glb': bytes('glTF') } })
    useModelDraft.getState().setGeom({ link: { href: 'models/a/a.glb' }, heading: 45 })
    useModelDraft.getState().undo()
    expect(useModelDraft.getState().draft!.geom.heading).toBe(0)
    useModelDraft.getState().redo()
    expect(commitModelDraft(useModelDraft.getState().draft!)).toBe(true)
    const entry = useKmlStore.getState().entries[0]
    const pm = entry.doc!.root.children[0] as Placemark
    expect(pm.name).toBe('塔')
    expect((pm.geometry as ModelGeom).heading).toBe(45)
    expect(Object.keys(entry.files!)).toEqual(['models/a/a.glb'])
    expect(entry.file!.name).toBe('M.kmz')
    expect(useModelDraft.getState().draft).toBeNull()
  })
})

describe('Region', () => {
  const doc = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>
<Region><LatLonAltBox><north>36</north><south>35</south><east>140</east><west>139</west></LatLonAltBox><Lod><minLodPixels>128</minLodPixels></Lod></Region>
<Placemark><Model><Link><href>a.glb</href></Link></Model></Placemark></Folder></Document></kml>`)
  const view = (west: number, span: number) => ({ west, east: west + span, south: 35.5 - span / 2, north: 35.5 + span / 2, widthPx: 1000, heightPx: 1000 })

  it('無効な Region（範囲外・LOD 対象外）の配下のモデルは描かない', () => {
    expect(documentModels(doc, view(139, 1))).toHaveLength(1)
    expect(documentModels(doc, view(10, 1))).toHaveLength(0)
    expect(documentModels(doc, view(100, 80))).toHaveLength(0)
    expect(documentModels(doc)).toHaveLength(1)
  })
})
