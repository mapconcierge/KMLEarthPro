// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { buildTimeline, frameAt, viewKey, type Key, type Step } from '../src/kml/tour'
import type { Tour } from '../src/kml/types'

const look = (lng: number, lat: number, heading = 0, range = 1000): Key => viewKey({ kind: 'LookAt', longitude: lng, latitude: lat, altitude: 0, heading, tilt: 45, range, altitudeMode: 'absolute' })
const fly = (key: Key, duration = 2, mode: 'bounce' | 'smooth' = 'smooth'): Step => ({ type: 'flyTo', duration, mode, key })

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
<gx:Tour id="t1"><name>ツアー</name><description>説明</description><gx:Playlist>
<gx:FlyTo><gx:duration>3</gx:duration><gx:flyToMode>smooth</gx:flyToMode><LookAt><longitude>139</longitude><latitude>35</latitude><range>500</range></LookAt></gx:FlyTo>
<gx:AnimatedUpdate><gx:duration>9</gx:duration><Update><targetHref/></Update></gx:AnimatedUpdate>
<gx:Wait><gx:duration>1.5</gx:duration></gx:Wait>
<gx:TourControl><gx:playMode>pause</gx:playMode></gx:TourControl>
<gx:SoundCue><href>a.mp3</href></gx:SoundCue>
<gx:FlyTo><Camera><longitude>140</longitude><latitude>36</latitude><altitude>800</altitude><tilt>60</tilt></Camera></gx:FlyTo>
</gx:Playlist></gx:Tour>
<Placemark><name>p</name></Placemark>
</Document></kml>`

describe('gx:Tour の読み込みと保存', () => {
  const doc = parseKml(KML)
  const tour = doc.root.children[0] as Tour

  it('地物として読み、再生する項目を並べる', () => {
    expect(tour).toMatchObject({ kind: 'Tour', id: 't1', name: 'ツアー', tag: 'gx:Tour' })
    expect(tour.items.map((i) => [i.type, 'duration' in i ? i.duration : undefined])).toEqual([['flyTo', 3], ['update', 9], ['wait', 1.5], ['pause', undefined], ['sound', undefined], ['flyTo', 0]])
    expect(tour.items[0]).toMatchObject({ mode: 'smooth', view: { kind: 'LookAt', longitude: 139, range: 500 } })
    expect(tour.items[5]).toMatchObject({ mode: 'bounce', view: { kind: 'Camera', tilt: 60 } })
    expect(doc.warnings.filter((w) => w.includes('ツアー'))).toHaveLength(0)
  })

  it('Playlist は中身も順序もそのまま保存し、地物の位置も保つ', () => {
    const out = serializeKml(doc)
    const names = (xml: string) => Array.from(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('*')).map((e) => e.nodeName)
    const inTour = (xml: string) => names(xml.slice(xml.indexOf('<gx:Tour'), xml.indexOf('</gx:Tour>') + 10).replace('<gx:Tour', '<gx:Tour xmlns:gx="http://www.google.com/kml/ext/2.2"'))
    expect(inTour(out)).toEqual(inTour(KML))
    expect(out.indexOf('<gx:Tour id="t1">')).toBeLessThan(out.indexOf('<Placemark>'))
    expect(out).toContain('xmlns:gx=')
    expect(parseKml(out).root.children[0]).toMatchObject({ kind: 'Tour', items: tour.items })
  })

  it('KML 2.3 の Tour も読める。別の名前空間の Tour は地物にしない', () => {
    const k23 = parseKml('<kml xmlns="http://www.opengis.net/kml/2.3"><Tour><Playlist><Wait><duration>2</duration></Wait></Playlist></Tour></kml>')
    expect(k23.root.children[0]).toMatchObject({ kind: 'Tour', tag: 'Tour', items: [{ type: 'wait', duration: 2 }] })
    expect(serializeKml(k23)).toContain('<Playlist><Wait><duration>2</duration></Wait></Playlist></Tour>')
    const other = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:x="urn:x"><Document><x:Tour/></Document></kml>')
    expect(other.root.children).toEqual([])
  })
})

describe('ツアーの時間の表とカメラ', () => {
  const start = look(139, 35)

  it('待ちと一時停止の時刻、全体の長さ', () => {
    const tl = buildTimeline(start, [fly(look(139.1, 35), 2), { type: 'wait', duration: 3 }, { type: 'pause' }, fly(look(139.2, 35), 4)])
    expect(tl.duration).toBe(9)
    expect(tl.pauses).toEqual([5])
    expect(frameAt(tl, 3)).toMatchObject({ moving: false, targetHeight: 0 })
    // 待ちの間は、行き先のまま
    expect(frameAt(tl, 3).pose).toEqual(frameAt(tl, 2).pose)
    expect(frameAt(tl, 7).moving).toBe(true)
  })

  it('LookAt どうしは、注視点・方位・距離を補間する（方位は近いほうへ回る）', () => {
    const tl = buildTimeline(look(139, 35, 350), [fly(look(139, 35, 10))])
    const { pose } = frameAt(tl, 1)
    expect(pose.heading % 360).toBeCloseTo(0, 6)
    // 注視点は動かないので、カメラは注視点の南で、真北を向く
    expect(pose.lng).toBeCloseTo(139, 9)
    expect(pose.lat).toBeLessThan(35)
  })

  it('姿勢から始めても、続く LookAt どうしは注視点のまわりを回る', () => {
    const camera: Key = { kind: 'camera', v: [139, 35, 5000, 0, -90, 0] }
    const tl = buildTimeline(camera, [fly(look(139, 35, 0)), fly(look(139, 35, 120))])
    expect(frameAt(tl, 2)).toMatchObject({ targetHeight: 0 })
    const { pose, targetHeight } = frameAt(tl, 3)
    expect(targetHeight).toBe(0)
    // 途中は、方位 60 度。注視点からの水平の距離は変わらない（姿勢を直線で補間すると、近づいてしまう）
    expect(pose.heading).toBeCloseTo(60, 6)
    const horizontal = Math.hypot((pose.lng - 139) * 111_320 * Math.cos((35 * Math.PI) / 180), (pose.lat - 35) * 110_540)
    expect(horizontal).toBeCloseTo(1000 * Math.SQRT1_2, 0)
  })

  it('続けて飛ぶ smooth は、つなぎ目で止まらない。bounce は止まる', () => {
    const speed = (mode: 'bounce' | 'smooth') => {
      const tl = buildTimeline(look(139, 35), [fly(look(139.001, 35), 2, mode), fly(look(139.002, 35), 2, mode)])
      return Math.abs(frameAt(tl, 2.01).pose.lng - frameAt(tl, 1.99).pose.lng) / 0.02
    }
    expect(speed('smooth')).toBeCloseTo(0.0005, 5)
    expect(speed('bounce')).toBeLessThan(0.00001)
  })

  it('遠くへの bounce は、途中で引く', () => {
    const tl = buildTimeline(look(139, 35), [fly(look(140, 35), 2, 'bounce')])
    expect(frameAt(tl, 1).pose.height).toBeGreaterThan(frameAt(tl, 0).pose.height * 10)
    expect(frameAt(tl, 2).pose.height).toBeCloseTo(frameAt(tl, 0).pose.height, 6)
  })

  it('duration 0 はすぐに移る。動きを減らす設定では、途中を飛ばす', () => {
    const zero = buildTimeline(start, [fly(look(140, 36), 0)])
    expect(frameAt(zero, 0).targetHeight).toBe(0)
    expect(frameAt(zero, 0).pose.lng).toBeCloseTo(140, 6)
    const tl = buildTimeline(start, [fly(look(140, 36), 2)])
    expect(frameAt(tl, 0.5, true).pose).toEqual(frameAt(tl, 2).pose)
  })

  it('いまのカメラ（姿勢）から LookAt へは、姿勢で補間して、着いた姿勢が合う', () => {
    const camera: Key = { kind: 'camera', v: [139, 35, 5000, 0, -90, 0] }
    const tl = buildTimeline(camera, [fly(look(139.5, 35))])
    expect(frameAt(tl, 0).pose).toMatchObject({ lng: 139, lat: 35, height: 5000, pitch: -90 })
    expect(frameAt(tl, 2).pose.pitch).toBeCloseTo(-45, 6)
  })
})
