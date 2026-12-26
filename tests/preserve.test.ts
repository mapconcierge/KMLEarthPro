// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { elementFacts } from './kml-facts'

const roundTrip = (xml: string) => serializeKml(parseKml(xml))
const lost = (xml: string) => {
  const after = elementFacts(roundTrip(xml))
  return [...elementFacts(xml)].filter(([k, n]) => (after.get(k) ?? 0) < n).map(([k]) => k)
}

describe('読み込んだ内容を、保存で失わない', () => {
  const all = readFileSync('fixtures/kml/preserve-all.kml', 'utf8')

  it('扱わない要素・属性を含めて、要素と値がすべて残る', () => {
    expect(lost(all)).toEqual([])
  })

  it('もう一度読んで保存しても、同じになる', () => {
    const once = roundTrip(all)
    expect(roundTrip(once)).toBe(once)
  })

  for (const f of ['Placemark/DroneFlightPlan_Line.kml', 'ScreenOverlay/habs_cc.kml']) {
    it(`sampledata/${f}`, () => {
      expect(lost(readFileSync(`sampledata/${f}`, 'utf8'))).toEqual([])
    })
  }
})
