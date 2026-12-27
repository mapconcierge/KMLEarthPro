// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { applyDataEdits, cellKey, dataTable, toCsv } from '../src/kml/data-edit'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'

const KML = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:camp="http://example.com/camp"><Document><name>d</name>
<Schema name="trail" id="t"><SimpleField type="int" name="height"><displayName>高さ</displayName></SimpleField></Schema>
<Folder><name>F</name>
<Placemark><name>a</name><ExtendedData><Data name="par"><displayName>Par</displayName><value>4</value></Data><camp:number>14</camp:number></ExtendedData></Placemark>
<Placemark><name>b</name><ExtendedData><SchemaData schemaUrl="#t"><SimpleData name="height">10</SimpleData></SchemaData></ExtendedData></Placemark>
<Placemark><name>c</name></Placemark></Folder></Document></kml>`

const doc = () => parseKml(KML)
const values = (d: ReturnType<typeof doc>, path: number[]) =>
  Object.fromEntries(dataTable(d, path)!.rows.map((r) => [r.name, Object.fromEntries([...r.cells].map(([id, f]) => [id, f.value]))]))

describe('dataTable', () => {
  it('1 つの地物は、その項目だけ', () => {
    const t = dataTable(doc(), [0, 0])!
    expect(t.multiple).toBe(false)
    expect(t.columns.map((c) => [c.id, c.label])).toEqual([['par', 'Par'], ['camp:number', 'number']])
  })
  it('フォルダは、中の地物を 1 行ずつ（列は和集合）', () => {
    const t = dataTable(doc(), [0])!
    expect(t.multiple).toBe(true)
    expect(t.rows.map((r) => r.name)).toEqual(['a', 'b', 'c'])
    expect(t.columns.map((c) => c.id)).toEqual(['par', 'camp:number', 'trail/height'])
  })
  it('ExtendedData が無ければ null', () => {
    expect(dataTable(doc(), [0, 2])).toBeNull()
  })
})

describe('applyDataEdits', () => {
  it('値を書き換えて、保存して読み直しても残る。触らない項目は変わらない', () => {
    const next = applyDataEdits(doc(), [
      { path: [0, 0], id: 'par', value: '5 < 6 & "x"' },
      { path: [0, 0], id: 'camp:number', value: '15' },
      { path: [0, 1], id: 'trail/height', value: '12' },
    ])
    expect(values(parseKml(serializeKml(next)), [0])).toEqual({ a: { par: '5 < 6 & "x"', 'camp:number': '15' }, b: { 'trail/height': '12' }, c: {} })
  })
  it('項目が無い地物には、項目を足す（Data と SchemaData）', () => {
    const next = applyDataEdits(doc(), [
      { path: [0, 2], id: 'par', value: '3' },
      { path: [0, 2], id: 'trail/height', value: '7' },
    ])
    const saved = serializeKml(next)
    expect(values(parseKml(saved), [0]).c).toEqual({ par: '3', 'trail/height': '7' })
    expect(saved).toContain('schemaUrl="#t"')
  })
  it('無い項目を空にしても、何も足さない', () => {
    const next = applyDataEdits(doc(), [{ path: [0, 2], id: 'par', value: '' }])
    expect(dataTable(next, [0, 2])).toBeNull()
  })
})

describe('足す項目の形', () => {
  it('別の名前空間の要素の列は、同じ名前空間の要素として足す', () => {
    const next = applyDataEdits(doc(), [{ path: [0, 2], id: 'camp:number', value: '21' }])
    const saved = serializeKml(next)
    expect(saved).toContain('<camp:number>21</camp:number>')
    expect(saved).not.toContain('<Data name="camp:number">')
    expect(values(parseKml(saved), [0]).c).toEqual({ 'camp:number': '21' })
  })
  it('名前に / のある Data があっても、SchemaData の列と取り違えない', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Schema name="trail" id="t"><SimpleField type="int" name="height"/></Schema>
<Placemark><name>a</name><ExtendedData><Data name="a/b"><value>1</value></Data><SchemaData schemaUrl="#t"><SimpleData name="height">2</SimpleData></SchemaData></ExtendedData></Placemark>
<Placemark><name>b</name></Placemark></Document></kml>`)
    const saved = serializeKml(applyDataEdits(d, [{ path: [1], id: 'a/b', value: '3' }, { path: [1], id: 'trail/height', value: '4' }]))
    expect(saved).toContain('<Data name="a/b"><value>3</value></Data>')
    expect(saved).toContain('<SchemaData schemaUrl="#t"><SimpleData name="height">4</SimpleData></SchemaData>')
  })
})

describe('toCsv', () => {
  it('BOM・CRLF・引用符。編集中の値を書き、数式は実行させない', () => {
    const t = dataTable(doc(), [0])!
    const edit = (path: number[], id: string, value: string) => [cellKey(path, id), { path, id, value }] as const
    const csv = toCsv(t, new Map([edit([0, 0], 'par', '=1+1'), edit([0, 1], 'par', 'x,"y"'), edit([0, 2], 'par', '-3.5')]))
    expect(csv).toBe('\ufeffname,par,camp:number,trail/height\r\na,\'=1+1,14,\r\nb,"x,""y""",,10\r\nc,-3.5,,\r\n')
  })
})
