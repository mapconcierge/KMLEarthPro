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

  const doc = (body: string, root = '') => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"${root}><Document>${body}</Document></kml>`)
  const data = (uri: string, v: string) => `<Placemark><ExtendedData xmlns:data="${uri}"><data:v data:u="${v}">${v}</data:v></ExtendedData></Placemark>`
  /** 保存した文書の中の data 要素を、名前空間の URI と値の組にする */
  const bindings = (xml: string) => {
    const dom = new DOMParser().parseFromString(xml, 'application/xml')
    return Array.from(dom.getElementsByTagName('*')).filter((e) => e.localName === 'v').map((e) => `${e.namespaceURI}=${e.textContent}:${e.getAttributeNS(e.namespaceURI, 'u')}`).sort()
  }
  const BOTH = ['urn:first=1:1', 'urn:second=2:2']

  it('同じ接頭辞が別の URI を指すときは、付け替える（1 つの文書の中）', () => {
    expect(bindings(serializeKml(doc(data('urn:first', '1') + data('urn:second', '2'))))).toEqual(BOTH)
  })

  it('同じ接頭辞が別の URI を指すときは、付け替える（統合と移動）', () => {
    const a = doc(data('urn:first', '1'))
    const b = doc(data('urn:second', '2'))
    const merged = mergeLayers({ kind: 'folder', name: 'm', children: [{ kind: 'layer', name: 'a', doc: a }, { kind: 'layer', name: 'b', doc: b }] }).doc
    expect(bindings(serializeKml(merged))).toEqual(BOTH)
    const moved = transplantFeature({ doc: b }, [0], { doc: a })!
    const next = insertFeatureAt(a, [], null, moved.feature)!
    expect(bindings(serializeKml({ ...next, namespaces: { ...a.namespaces, ...moved.namespaces } }))).toEqual(BOTH)
  })

  it('Schema の付け替え先は、持ち込む id と重ねない', () => {
    const source = doc('<Schema id="x" name="a"/><Schema id="m1-x" name="b"/><Folder><Placemark><ExtendedData><SchemaData schemaUrl="#x"/><SchemaData schemaUrl="#m1-x"/></ExtendedData></Placemark></Folder>')
    const moved = transplantFeature({ doc: source }, [0], { doc: doc('<Schema id="x" name="other"/>') })!
    const ids = moved.schemas!.map((s) => /id="([^"]*)"/.exec(s.xml)![1])
    expect(ids.sort()).toEqual(['m1-x', 'm2-x'])
    expect(JSON.stringify(moved.feature)).toContain('#m2-x')
  })
})
