// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stripTimePrimitives } from '../src/kml/cesium-prep'
import { extractFeature, insertFeatureAt, moveFeature, renameFeatureAt, updatePlacemarkAt } from '../src/kml/doc-edit'
import { mergeLayers } from '../src/kml/merge'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { transplantFeature } from '../src/kml/transplant'
import type { KmlDocument } from '../src/kml/types'

const all = readFileSync('fixtures/kml/preserve-all.kml', 'utf8')
const load = () => parseKml(all)
/** [F, P1] */
const P1 = [0, 0]
const has = (xml: string, ...parts: string[]) => parts.forEach((p) => expect(xml).toContain(p))
const KEPT = ['<TimeStamp><when>1997-07-16T07:30:15+03:00</when></TimeStamp>', '<camp:number>14</camp:number>', '<gx:drawOrder>2</gx:drawOrder>', '<gx:horizFov>60</gx:horizFov>', '<phoneNumber>000</phoneNumber>']
const declared = (xml: string) => has(xml, 'xmlns:gx=', 'xmlns:atom=', 'xmlns:camp="http://campsites.com"')
const wellFormed = (xml: string) => expect(() => parseKml(xml)).not.toThrow()

describe('編集・統合・コピー・移動でも、扱わない内容が残る', () => {
  it('編集: 名前・説明・スタイルを変えても残る', () => {
    const doc = load()
    const edited = updatePlacemarkAt(doc, P1, { name: 'new', description: 'd', style: { line: { width: 9 } } })!
    const out = serializeKml(renameFeatureAt(edited, [0], { name: 'G', description: '' })!)
    has(out, '<name>new</name>', '<name>G</name>', '<gx:balloonVisibility>1</gx:balloonVisibility>', '<gx:Tour id="tour">', ...KEPT)
  })

  it('同じ文書の中の移動', () => {
    has(serializeKml(moveFeature(load(), P1, [], null)!), ...KEPT)
  })

  it('1 つの地物の保存（Schema と名前空間も持つ）', () => {
    const out = serializeKml(extractFeature(load(), P1)!)
    has(out, '<Schema name="Trail" id="TrailId">', 'schemaUrl="#TrailId"', ...KEPT)
    declared(out)
    wellFormed(out)
  })

  it('統合: Schema は根へ移し、id と参照に接頭辞を付ける', () => {
    const layer = (name: string) => ({ kind: 'layer' as const, name, doc: load() })
    const out = serializeKml(mergeLayers({ kind: 'folder', name: 'm', children: [layer('a'), layer('b')] }).doc)
    has(out, 'id="l0-TrailId"', 'id="l1-TrailId"', 'schemaUrl="#l0-TrailId"', 'schemaUrl="#l1-TrailId"', ...KEPT)
    expect(out.indexOf('<Schema')).toBeLessThan(out.indexOf('<Folder'))
    declared(out)
    wellFormed(out)
  })

  it('別の文書へ移す: 同じ id で中身の違う Schema は、付け替える', () => {
    const target: KmlDocument = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Schema id="TrailId" name="other"/></Document></kml>')
    const moved = transplantFeature({ doc: load() }, P1, { doc: target })!
    expect(moved.schemas).toHaveLength(1)
    const out = serializeKml({ ...insertFeatureAt(target, [], null, moved.feature)!, namespaces: moved.namespaces, root: { ...insertFeatureAt(target, [], null, moved.feature)!.root, keep: { x: [...target.root.keep!.x!, ...moved.schemas!] } } })
    has(out, 'id="m1-TrailId"', 'schemaUrl="#m1-TrailId"', 'name="other"')
    wellFormed(out)
  })

  it('Cesium へ渡すときは、TimeStamp・TimeSpan を取り除く', () => {
    const out = stripTimePrimitives(serializeKml(load()))!
    expect(out).not.toMatch(/<(gx:)?Time(Stamp|Span)/)
    has(out, '<when>2010-05-28T02:02:09Z</when>')
    expect(stripTimePrimitives('<kml/>')).toBeNull()
  })
})
