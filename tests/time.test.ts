// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { indexFeatureIds, PATH_ID } from '../src/kml/cesium-prep'
import { parseKml } from '../src/kml/parse'
import { DAY, docTimes, fitRange, playFrame, resolveRange, formatTime, inTime, parseKmlDate, parseTimeInput, timeDomain } from '../src/kml/time'
import type { KmlEntry } from '../src/store/kmlStore'
import { shownKeys, timeKeys } from '../src/store/shownFeatures'
import { useTimeStore } from '../src/store/timeStore'

const iso = (t: number[] | undefined) => t?.map((v) => (Number.isFinite(v) ? new Date(v).toISOString() : v))
const load = (body: string) => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`)
const span = (b: string, e: string) => `<TimeSpan><begin>${b}</begin><end>${e}</end></TimeSpan>`
const stamp = (w: string) => `<TimeStamp><when>${w}</when></TimeStamp>`
const year = (y: number) => parseKmlDate(String(y))!

describe('日時の解析', () => {
  it('年・月・日は、その全体を表す', () => {
    expect(iso(parseKmlDate('1997'))).toEqual(['1997-01-01T00:00:00.000Z', '1997-12-31T23:59:59.999Z'])
    expect(iso(parseKmlDate('1997-07'))).toEqual(['1997-07-01T00:00:00.000Z', '1997-07-31T23:59:59.999Z'])
    expect(iso(parseKmlDate('1997-07-16'))).toEqual(['1997-07-16T00:00:00.000Z', '1997-07-16T23:59:59.999Z'])
  })

  it('タイムゾーンを直す。無ければ UTC', () => {
    expect(iso(parseKmlDate('1997-07-16T07:30:15+03:00'))![0]).toBe('1997-07-16T04:30:15.000Z')
    expect(iso(parseKmlDate('1997-07-16T07:30:15.5Z'))![0]).toBe('1997-07-16T07:30:15.500Z')
    expect(iso(parseKmlDate('1997-07-16T07:30'))![0]).toBe('1997-07-16T07:30:00.000Z')
  })

  it('手入力の日時: 始めと終わり、実在しない日時', () => {
    const at = (t: number | undefined) => (t === undefined ? t : new Date(t).toISOString())
    expect(at(parseTimeInput('2000', 'start'))).toBe('2000-01-01T00:00:00.000Z')
    expect(at(parseTimeInput('2000', 'end'))).toBe('2000-12-31T23:59:59.999Z')
    expect(at(parseTimeInput('2000/2/3', 'start'))).toBe('2000-02-03T00:00:00.000Z')
    expect(at(parseTimeInput('2000-02-03 4:05', 'end'))).toBe('2000-02-03T04:05:59.999Z')
    expect(at(parseTimeInput('2000-02-03 04:05:06', 'end'))).toBe('2000-02-03T04:05:06.999Z')
    for (const bad of ['', 'abc', '2000-13', '2000-02-30', '2000-01-01 25:00', '20000101']) expect(parseTimeInput(bad, 'start')).toBeUndefined()
    expect(formatTime(parseTimeInput('0079-08-24 12:00:00', 'start')!)).toBe('0079-08-24 12:00:00')
  })

  it('タイムゾーンで表示・入力する（夏時間を含む）', () => {
    const t = Date.parse('2022-09-02T23:55:00Z')
    expect(formatTime(t, 'Asia/Tokyo')).toBe('2022-09-03 08:55:00')
    expect(formatTime(t, 'Australia/Adelaide')).toBe('2022-09-03 09:25:00')
    expect(formatTime(Date.parse('2022-07-01T00:00:00Z'), 'America/New_York')).toBe('2022-06-30 20:00:00')
    expect(formatTime(Date.parse('2022-12-01T00:00:00Z'), 'America/New_York')).toBe('2022-11-30 19:00:00')
    expect(parseTimeInput('2022-09-03 08:55:00', 'start', 'Asia/Tokyo')).toBe(t)
    expect(new Date(parseTimeInput('2000', 'end', 'Asia/Tokyo')!).toISOString()).toBe('2000-12-31T14:59:59.999Z')
  })

  it('夏時間で飛ばされる時刻は、受け付けない', () => {
    expect(parseTimeInput('2022-03-13 02:30:00', 'start', 'America/New_York')).toBeUndefined()
    expect(parseTimeInput('2022-03-13 02:30', 'end', 'America/New_York')).toBeUndefined()
    expect(formatTime(parseTimeInput('2022-03-13 03:30:00', 'start', 'America/New_York')!, 'America/New_York')).toBe('2022-03-13 03:30:00')
    expect(parseTimeInput('2022-03-13', 'start', 'America/New_York')).toBeDefined()
    expect(parseTimeInput('2022-11-06 01:30:00', 'start', 'America/New_York')).toBeDefined()
  })

  it('100 年より前も読む。読めないものは undefined', () => {
    expect(iso(parseKmlDate('0079'))![0]).toBe('0079-01-01T00:00:00.000Z')
    expect(parseKmlDate('yesterday')).toBeUndefined()
  })
})

describe('時刻による絞り込み', () => {
  const doc = load(`<Folder>${span('2000', '2005')}<Placemark/><Placemark>${stamp('2010')}</Placemark></Folder><Placemark/><Placemark><TimeSpan><begin>2008</begin></TimeSpan></Placemark>`)

  it('子は親の時刻を引き継ぎ、自分の時刻があれば使う。時刻が無ければ、いつでも表示する', () => {
    const shown = (y: number) => ['0/0', '0/1', '1', '2'].filter((k) => inTime(doc, k, year(y)))
    expect(shown(2001)).toEqual(['0/0', '1'])
    expect(shown(2010)).toEqual(['0/1', '1', '2'])
    expect(docTimes(doc).has('1')).toBe(false)
    expect(inTime(doc, '0/0', null)).toBe(true)
  })

  it('範囲の端は、有限の時刻の最小と最大', () => {
    expect(iso(timeDomain(docTimes(doc).values()))).toEqual(['2000-01-01T00:00:00.000Z', '2010-12-31T23:59:59.999Z'])
    expect(timeDomain([])).toBeUndefined()
  })

  it('既定の期間は、最初の時刻から 1 日未満', () => {
    const domain: [number, number] = [1000, 1000 + 10 * DAY]
    expect(resolveRange({ mode: 'default' }, domain)).toEqual([1000, 1000 + DAY - 1])
    expect(resolveRange({ mode: 'default' }, [0, DAY - 1])).toBeNull()
    expect(resolveRange({ mode: 'user', range: null }, domain)).toBeNull()
    expect(resolveRange({ mode: 'user', range: [2000, 3000] }, domain)).toEqual([2000, 3000])
    // 選んだ期間がデータと重ならなければ、既定に戻る
    expect(resolveRange({ mode: 'user', range: [0, 10] }, domain)).toEqual([1000, 1000 + DAY - 1])
  })

  it('再生は、幅より大きく進むときも、間を飛ばさない', () => {
    const domain: [number, number] = [0, 100]
    for (const step of [0.5, 1, 5, 33]) {
      let frame = playFrame(0, 1, step, domain)
      expect(frame[0]).toBe(0)
      for (let i = 0; frame[1] < 100 && i < 1000; i++) {
        const next = playFrame(frame[0] + step, 1, step, domain)
        expect(next[0]).toBeLessThanOrEqual(frame[1])
        frame = next
      }
      expect(frame[1]).toBe(100)
    }
  })

  it('範囲が変わったら、選んだ期間を合わせる', () => {
    expect(fitRange([0, 10], [20, 30])).toBeNull()
    expect(fitRange([0, 25], [20, 30])).toEqual([20, 25])
    expect(fitRange([0, 40], [20, 30])).toBeNull()
    expect(fitRange([22, 24], [20, 30])).toEqual([22, 24])
    expect(fitRange(null, [20, 30])).toBeNull()
  })

  it('表示する地物。NetworkLink の先は、リンクの時刻を引き継ぐ', () => {
    const parent: KmlEntry = { id: 'p', name: 'p', status: 'loaded', doc: load(`<NetworkLink>${stamp('2000')}</NetworkLink>`) }
    const child: KmlEntry = { id: 'c', name: 'c', status: 'loaded', doc: load('<Placemark/>'), parent: { id: 'p', path: [0] } }
    const entries = [parent, child]
    useTimeStore.setState({ range: year(2010) })
    expect([...shownKeys(entries, child, null)]).toEqual([])
    expect([...timeKeys(entries, child)!]).not.toContain('0')
    useTimeStore.setState({ range: year(2000) })
    expect([...shownKeys(entries, child, null)]).toEqual(['0'])
    useTimeStore.setState({ range: null })
    expect(timeKeys(entries, child)).toBeNull()
  })
})

describe('Cesium へ渡す id', () => {
  const ids = (kml: string) => Array.from(new DOMParser().parseFromString(indexFeatureIds(kml)!, 'application/xml').getElementsByTagName('*')).map((e) => e.getAttribute('id')).filter((v) => v?.startsWith(PATH_ID))

  it('文書の地物の位置と同じ id を振る（扱わない要素は数えない）', () => {
    const kml = '<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><gx:Track/><Folder><Placemark id="old"/><NetworkLink/><GroundOverlay/></Folder><Placemark/></Document></kml>'
    expect(ids(kml)).toEqual(['kmlpath:0/0', 'kmlpath:0/1', 'kmlpath:0/2', 'kmlpath:1'])
    expect(parseKml(kml).root.children).toHaveLength(2)
  })

  it('<kml> の直下が地物 1 つのとき', () => {
    expect(ids('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark/></kml>')).toEqual(['kmlpath:0'])
  })
})
