// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { sanitizeForCesium } from '../src/kml/cesium-prep'

describe('sanitizeForCesium', () => {
  const kml = (body: string) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`
  const mark = (ref: string) => kml(`<Placemark><styleUrl>${ref}</styleUrl></Placemark>`)
  it('同梱していない別ファイルへの相対参照を外す。同じ文書にある id は、直接指す', () => {
    expect(sanitizeForCesium(mark('root.kmz#pin'))).not.toContain('styleUrl')
    expect(sanitizeForCesium(mark('#pin'))).toBeNull()
    expect(sanitizeForCesium(mark('https://a.test/s.kml#pin'))).toBeNull()
    expect(sanitizeForCesium(mark('styles.kml#pin'), { 'styles.kml': 1 })).toBeNull()
    const self = kml('<StyleMap id="m"><Pair><key>normal</key><styleUrl>root.kmz#n</styleUrl></Pair><Pair><key>highlight</key><styleUrl>other.kmz#none</styleUrl></Pair></StyleMap><Style id="n"/>')
    const out = sanitizeForCesium(self)!
    expect(out).toContain('<styleUrl>#n</styleUrl>')
    expect(out).not.toContain('highlight')
  })
  it('不正な % を含む説明を外す', () => {
    expect(sanitizeForCesium(kml('<description><![CDATA[<img src="%(base)sa.png">]]></description>'))).not.toContain('description')
    expect(sanitizeForCesium(kml('<description>a%20b</description>'))).toBeNull()
    expect(sanitizeForCesium(kml('<Style><BalloonStyle><text><![CDATA[<script src="%(base)sb.js"></script>]]></text></BalloonStyle></Style>'))).not.toContain('<text')
  })
})
