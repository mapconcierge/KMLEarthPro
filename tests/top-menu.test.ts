// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { headingDelta, pivotFromPose, planReset } from '../src/kml/camera-reset'
import { renameFeatureAt } from '../src/kml/doc-edit'
import { editEntryDoc } from '../src/kml/entry-actions'
import { lookAtToPose } from '../src/kml/camera'
import { formatLatLng, formatLength, isImperial } from '../src/kml/format'
import { boxZoom, dragPose, SCHEME_ACTIONS, type DragAction } from '../src/kml/nav-scheme'
import { add, canAdd, canClearContents, canRemove, clearAll, clearContents, itemTarget, remove, selectedTarget } from '../src/kml/placeCommands'
import { parseKml } from '../src/kml/parse'
import { PENDING_ID, useKmlStore } from '../src/store/kmlStore'
import { usePlaceSelection } from '../src/store/placeSelectionStore'
import { DEFAULT_SETTINGS, jumpDuration, sanitizeSettings, useSettings } from '../src/store/settingsStore'

describe('座標と長さの書式', () => {
  const lat = 35.6586
  const lng = 139.7454
  it('度・度分秒・度分', () => {
    expect(formatLatLng(lat, lng, 'dd')).toBe('35.658600,139.745400')
    expect(formatLatLng(lat, lng, 'dms')).toBe(`35°39'30.96"N 139°44'43.44"E`)
    expect(formatLatLng(lat, lng, 'dm')).toBe(`35°39.5160'N 139°44.7240'E`)
    expect(formatLatLng(-33.999999999, -0.5, 'dms')).toBe(`34°00'00.00"S 0°30'00.00"W`)
  })
  it('UTM と MGRS は、同じ地点を指す', () => {
    const utm = /^54S (\d+)mE (\d+)mN$/.exec(formatLatLng(lat, lng, 'utm'))!
    const mgrs = /^54S [A-Z]{2} (\d{5}) (\d{5})$/.exec(formatLatLng(lat, lng, 'mgrs'))!
    expect(utm).not.toBeNull()
    expect(mgrs).not.toBeNull()
    expect(Math.abs((Number(utm[1]) % 100_000) - Number(mgrs[1]))).toBeLessThanOrEqual(1)
    expect(Math.abs((Number(utm[2]) % 100_000) - Number(mgrs[2]))).toBeLessThanOrEqual(1)
  })
  it('南半球の UTM は、北距が 10,000,000 m 起点。極域は度で表示する', () => {
    expect(Number(/ (\d+)mN$/.exec(formatLatLng(-33.8568, 151.2153, 'utm'))![1])).toBeGreaterThan(6_000_000)
    expect(formatLatLng(85, 10, 'mgrs')).toBe('85.000000,10.000000')
    expect(formatLatLng(-81, 10, 'utm')).toBe('-81.000000,10.000000')
  })
  it('測定単位: システムは、ブラウザの言語の地域で決める', () => {
    expect(isImperial('system', 'en-US')).toBe(true)
    expect(isImperial('system', 'ja-JP')).toBe(false)
    expect(isImperial('metric', 'en-US')).toBe(false)
    expect(formatLength(1234.56, 'metric')).toBe('1,234.6 m')
    expect(formatLength(304.8, 'imperial', 0)).toBe('1,000 ft')
  })
})

describe('設定', () => {
  it('範囲外・知らない値は、初期値にする', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings({ exaggeration: 11, jumpSpeed: 0, navScheme: 'x', coordFormat: 'mgrs' })).toEqual({ ...DEFAULT_SETTINGS, coordFormat: 'mgrs' })
  })
  it('保存し、ジャンプの時間は速さで割る', () => {
    useSettings.getState().apply({ ...DEFAULT_SETTINGS, jumpSpeed: 2 })
    expect(jumpDuration(3000)).toBe(1500)
    expect(JSON.parse(localStorage.getItem('kmlearthpro.settings')!).jumpSpeed).toBe(2)
    useSettings.getState().apply(DEFAULT_SETTINGS)
  })
})

describe('操作体系', () => {
  const start = lookAtToPose({ kind: 'LookAt', longitude: 139, latitude: 35, altitude: 0, heading: 10, tilt: 45, range: 5000, altitudeMode: 'absolute' })
  const pivot = pivotFromPose(start, 0)
  const view = (action: DragAction, dx: number, dy: number) => {
    const pose = dragPose(action, start, pivot, dx, dy)
    return { ...planReset(pose, pivot, 'down')!, pose }
  }
  const base = view({ kind: 'orbit', tilt: 1, turn: 1 }, 0, 0)

  it('Google Earth Pro の Ctrl: 上でズームアウト、下でズームイン', () => {
    expect(view(SCHEME_ACTIONS.gep.ctrl, 0, -100).range).toBeGreaterThan(base.range * 1.5)
    expect(view(SCHEME_ACTIONS.gep.ctrl, 0, 100).range).toBeLessThan(base.range * 0.7)
  })
  it.each([
    // 体系, 修飾キー, 上へ動かすと地平線へ(+1)・直下視へ(-1), 右へ動かすと方位が増える(+1)・減る(-1)
    ['gep', 'shift', -1, 1],
    ['maplibre', 'ctrl', 1, -1],
    ['navara', 'ctrl', 1, 1],
    ['cesium', 'ctrl', 1, 1],
  ] as const)('%s の %s: 上下で傾き、左右で向き。軸の点との距離は変えない', (scheme, key, tilt, turn) => {
    const action = SCHEME_ACTIONS[scheme][key]
    const up = view(action, 0, -50)
    // 伏角は -90 が直下視
    expect(Math.sign(up.from.pitch - base.from.pitch)).toBe(tilt)
    expect(up.range).toBeCloseTo(base.range, 0)
    const right = view(action, 50, 0)
    expect(Math.sign(headingDelta(base.from.heading, right.from.heading))).toBe(turn)
  })
  it('範囲ズーム: いまの姿勢から始まり、距離は途切れず縮み、指定した中心に着く', () => {
    const center = { lng: pivot.lng + 0.01, lat: pivot.lat + 0.01, height: 0 }
    const zoom = boxZoom(start, pivot, center, 0.25)!
    const range = (t: number) => Math.hypot(...(['lng', 'lat'] as const).map((k) => zoom.at(t).pose[k] - zoom.at(1).pose[k]), (zoom.at(t).pose.height - zoom.at(1).pose.height) / 111_000)
    expect(zoom.at(0).pose.height).toBeCloseTo(start.height, 0)
    expect(zoom.at(0).pose.lng).toBeCloseTo(start.lng, 6)
    expect(range(0.25)).toBeGreaterThan(range(0.5))
    expect(range(0.5)).toBeGreaterThan(range(0.75))
    expect(planReset(zoom.at(1).pose, center, 'down')!.range).toBeCloseTo(base.range * 0.25, 0)
    expect(zoom.duration).toBeGreaterThanOrEqual(500)
    expect(zoom.duration).toBeLessThanOrEqual(1500)
  })
  it('Cesium の Shift: 位置はそのまま、向きだけ変わる。Navara の Shift は何もしない', () => {
    const look = dragPose(SCHEME_ACTIONS.cesium.shift, start, pivot, 60, -60, 60)
    expect([look.lng, look.lat, look.height]).toEqual([start.lng, start.lat, start.height])
    expect(look.heading).toBeGreaterThan(start.heading)
    expect(look.pitch).toBeGreaterThan(start.pitch)
    expect(dragPose(SCHEME_ACTIONS.navara.shift, start, pivot, 60, 60)).toBe(start)
  })
})

describe('場所の操作', () => {
  const doc = () => parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name><Folder><name>f</name><Placemark><name>a</name></Placemark><Placemark><name>b</name></Placemark></Folder></Document></kml>')
  const entry = () => useKmlStore.getState().entries[0]
  beforeEach(() => {
    useKmlStore.setState({ entries: [], folders: [], selection: null })
    usePlaceSelection.setState({ selected: null, closed: {} })
    useKmlStore.getState().add({ id: 'e1', name: 'd', status: 'loaded', doc: doc(), depth: 0 })
    vi.stubGlobal('confirm', () => true)
    vi.stubGlobal('prompt', () => 'new')
  })

  it('何も選んでいなければ「保留」に追加する。「保留」は削除できない', () => {
    add('folder', null)
    expect(useKmlStore.getState().folders).toMatchObject([{ name: 'new', parentId: PENDING_ID }])
    expect(canRemove({ kind: 'folder', id: PENDING_ID })).toBe(false)
  })
  it('地物を選んでいれば、その親のフォルダに追加する', () => {
    add('folder', itemTarget(entry(), [0, 0]))
    const folder = entry().doc!.root.children[0] as { children: { name?: string }[] }
    expect(folder.children.map((c) => c.name)).toEqual(['a', 'b', 'new'])
  })
  it('NetworkLink の先は、追加も削除もできない', () => {
    useKmlStore.getState().update('e1', { parent: { id: 'x', path: [] } })
    const t = itemTarget(entry(), [0])!
    expect([canAdd(t), canRemove(t), canClearContents(t)]).toEqual([false, false, false])
  })
  it('選択は、編集でエントリが置き換わっても追う。消えた地物の選択は、無効になる', () => {
    usePlaceSelection.getState().selectItem('e1', [0, 1])
    remove(itemTarget(entry(), [0, 0])!)
    expect(entry().id).not.toBe('e1')
    expect(selectedTarget()).toMatchObject({ path: [0, 0], feature: { name: 'b' } })
    remove(selectedTarget()!)
    expect(selectedTarget()).toBeNull()
  })
  it('選んでいる地物を削除しても、隣の地物に選択が移らない。名前の変更は追う', () => {
    usePlaceSelection.getState().selectItem('e1', [0, 0])
    editEntryDoc(entry(), renameFeatureAt(entry().doc!, [0, 0], { name: 'a2', description: '' })!)
    expect(selectedTarget()).toMatchObject({ path: [0, 0], feature: { name: 'a2' } })
    usePlaceSelection.getState().selectItem(entry().id, [0, 0])
    remove(selectedTarget()!)
    expect(entry().doc!.root).toMatchObject({ children: [{ children: [{ name: 'b' }] }] })
    expect(selectedTarget()).toBeNull()
  })
  it('コンテンツを削除: フォルダは残す。場所全体のクリア: レイヤーをすべて外し、整理用フォルダは残す', () => {
    clearContents(itemTarget(entry(), [0])!)
    expect(entry().doc!.root.children).toMatchObject([{ name: 'f', children: [] }])
    useKmlStore.getState().addFolder(PENDING_ID, 'keep')
    clearAll()
    expect(useKmlStore.getState().entries).toEqual([])
    expect(useKmlStore.getState().folders).toHaveLength(1)
  })
})
