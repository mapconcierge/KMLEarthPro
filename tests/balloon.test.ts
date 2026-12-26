// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { balloonContent } from '../src/kml/balloon'
import { extendedData, featureTime } from '../src/kml/feature-data'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { featureAtPath } from '../src/kml/target'

const doc = parseKml(readFileSync('fixtures/kml/preserve-all.kml', 'utf8'))
const p1 = featureAtPath(doc, [0, 0])!
const load = (body: string) => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`)
const balloon = (body: string) => {
  const d = load(body)
  return balloonContent(d, featureAtPath(d, [0])!)?.html
}
const DATA = '<ExtendedData><Data name="k"><displayName>見出し</displayName><value>値</value></Data></ExtendedData>'

describe('吹き出し', () => {
  it('ExtendedData の Data・SchemaData・別の名前空間の要素を読む', () => {
    expect(extendedData(doc, p1).map((d) => [d.key, d.displayName, d.value])).toEqual([
      ['holeNumber', 'Hole', '1'],
      ['Trail/ele', '<i>標高</i>', '10'],
      ['camp:number', undefined, '14'],
    ])
  })

  it('接頭辞の無い、別の名前空間の要素も読む（保存して読み直しても）', () => {
    const d = load('<Placemark><ExtendedData><number xmlns="http://campsites.com">14</number></ExtendedData></Placemark>')
    const read = (x: typeof d) => extendedData(x, featureAtPath(x, [0])!).map((f) => [f.key, f.value])
    expect(read(d)).toEqual([['number', '14']])
    expect(read(parseKml(serializeKml(d)))).toEqual([['number', '14']])
  })

  it('TimeStamp・TimeSpan を読む', () => {
    expect(featureTime(doc, p1)).toEqual({ when: '1997-07-16T07:30:15+03:00' })
    expect(featureTime(doc, doc.root)).toEqual({ begin: '2000', end: '2001-02' })
  })

  it('説明も BalloonStyle も無ければ、データを表にして、時刻を添える', () => {
    const html = balloon(`<Placemark><name>n</name><TimeSpan><begin>2000</begin></TimeSpan>${DATA}</Placemark>`)!
    expect(html).toContain('<th>見出し</th><td>値</td>')
    expect(html).toContain('時刻: 2000 〜')
  })

  it('説明があれば、表は出さない', () => {
    expect(balloon(`<Placemark><name>n</name><description>説明</description>${DATA}</Placemark>`)).not.toContain('<table>')
  })

  it('BalloonStyle の $[...] を置き換える。知らない名前は残す', () => {
    const style = '<Style><BalloonStyle><text>$[name]|$[k]|$[k/displayName]|$[address]|$[Snippet]|$[id]|$[no]</text></BalloonStyle></Style>'
    expect(balloon(`<Placemark id="i"><name>&lt;b&gt;</name><address>住所</address><Snippet>短</Snippet>${style}${DATA}</Placemark>`)).toBe('&lt;b&gt;|値|見出し|住所|短|i|$[no]')
  })

  it('値の中の危険な HTML は落とす', () => {
    const html = balloon('<Placemark><ExtendedData><Data name="x"><value><![CDATA[<img src=x onerror=alert(1)><script>alert(2)</script><a href="javascript:alert(3)">a</a>]]></value></Data></ExtendedData></Placemark>')!
    expect(html).not.toMatch(/onerror|<script|javascript:/)
  })

  it('何も無いフォルダには出さない', () => {
    expect(balloon('<Folder><name>f</name></Folder>')).toBeUndefined()
  })
})
