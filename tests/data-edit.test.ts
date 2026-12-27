// @vitest-environment happy-dom
import { writeFileSync } from 'node:fs'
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
/** 見出しの列への編集（画面と同じく、開いた表の列を使う） */
const edit = (d: ReturnType<typeof doc>, table: number[], path: number[], header: string, value: string) => ({ path, column: dataTable(d, table)!.columns.find((c) => c.header === header)!, value })
const values = (d: ReturnType<typeof doc>, path: number[]) =>
  Object.fromEntries(dataTable(d, path)!.rows.map((r) => [r.name, Object.fromEntries([...r.cells.values()].map((f) => [f.key, f.value]))]))

describe('dataTable', () => {
  it('1 つの地物は、その項目だけ', () => {
    const t = dataTable(doc(), [0, 0])!
    expect(t.multiple).toBe(false)
    expect(t.columns.map((c) => [c.header, c.label])).toEqual([['par', 'Par'], ['camp:number', 'number']])
  })
  it('フォルダは、中の地物を 1 行ずつ（列は和集合）', () => {
    const t = dataTable(doc(), [0])!
    expect(t.multiple).toBe(true)
    expect(t.rows.map((r) => r.name)).toEqual(['a', 'b', 'c'])
    expect(t.columns.map((c) => c.header)).toEqual(['par', 'camp:number', 'trail/height'])
  })
  it('ExtendedData が無ければ null', () => {
    expect(dataTable(doc(), [0, 2])).toBeNull()
  })
})

describe('applyDataEdits', () => {
  it('値を書き換えて、保存して読み直しても残る。触らない項目は変わらない', () => {
    const d = doc()
    const next = applyDataEdits(d, [edit(d, [0], [0, 0], 'par', '5 < 6 & "x"'), edit(d, [0], [0, 0], 'camp:number', '15'), edit(d, [0], [0, 1], 'trail/height', '12')])
    expect(values(parseKml(serializeKml(next)), [0])).toEqual({ a: { par: '5 < 6 & "x"', 'camp:number': '15' }, b: { 'trail/height': '12' }, c: {} })
  })
  it('項目が無い地物には、項目を足す（Data と SchemaData）', () => {
    const d = doc()
    const next = applyDataEdits(d, [edit(d, [0], [0, 2], 'par', '3'), edit(d, [0], [0, 2], 'trail/height', '7')])
    const saved = serializeKml(next)
    expect(values(parseKml(saved), [0]).c).toEqual({ par: '3', 'trail/height': '7' })
    expect(saved).toContain('schemaUrl="#t"')
  })
  it('無い項目を空にしても、何も足さない', () => {
    const d = doc()
    const next = applyDataEdits(d, [edit(d, [0], [0, 2], 'par', '')])
    expect(dataTable(next, [0, 2])).toBeNull()
  })
})

describe('足す項目の形', () => {
  it('別の名前空間の要素の列は、同じ名前空間の要素として足す', () => {
    const d = doc()
    const next = applyDataEdits(d, [edit(d, [0], [0, 2], 'camp:number', '21')])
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
    const saved = serializeKml(applyDataEdits(d, [edit(d, [], [1], 'a/b', '3'), edit(d, [], [1], 'trail/height', '4')]))
    expect(saved).toContain('<Data name="a/b"><value>3</value></Data>')
    expect(saved).toContain('<SchemaData schemaUrl="#t"><SimpleData name="height">4</SimpleData></SchemaData>')
  })
})

describe('KML 2.2 の要素の順序', () => {
  it('Data → SchemaData → 別の名前空間の要素の順に足す', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:camp="http://example.com/camp"><Document>
<Schema name="trail" id="t"><SimpleField type="int" name="height"/></Schema>
<Placemark><name>a</name><ExtendedData><Data name="par"><value>1</value></Data><SchemaData schemaUrl="#t"><SimpleData name="height">2</SimpleData></SchemaData><camp:number>3</camp:number></ExtendedData></Placemark>
<Placemark><name>schema</name><ExtendedData><SchemaData schemaUrl="#t"><SimpleData name="height">2</SimpleData></SchemaData></ExtendedData></Placemark>
<Placemark><name>ext</name><ExtendedData><camp:number>3</camp:number></ExtendedData></Placemark></Document></kml>`)
    const saved = serializeKml(applyDataEdits(d, [edit(d, [], [1], 'par', '4'), edit(d, [], [2], 'trail/height', '5'), edit(d, [], [2], 'par', '6')]))
    expect(saved).toContain('<ExtendedData><Data name="par"><value>4</value></Data><SchemaData schemaUrl="#t">')
    expect(saved).toContain('<ExtendedData><Data name="par"><value>6</value></Data><SchemaData schemaUrl="#t"><SimpleData name="height">5</SimpleData></SchemaData><camp:number>3</camp:number></ExtendedData>')
    if (process.env.DUMP_KML) writeFileSync(process.env.DUMP_KML, saved)
  })
})

describe('値の形', () => {
  it('同じ名前の Data の 2 番目を足すとき、空で置く 1 番目にも value を付ける', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>a</name><ExtendedData><Data name="x"><value>1</value></Data><Data name="x"><value>2</value></Data></ExtendedData></Placemark>
<Placemark><name>b</name></Placemark></Document></kml>`)
    const saved = serializeKml(applyDataEdits(d, [edit(d, [], [1], 'x#2', '5')]))
    expect(saved).toMatch(/<Data name="x"><value(\/>|><\/value>)<\/Data><Data name="x"><value>5<\/value><\/Data>/)
    if (process.env.DUMP_KML) writeFileSync(process.env.DUMP_KML, saved)
  })
  it('中に要素を持つ値は、編集しない印が付く', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:camp="http://example.com/camp"><Document>
<Placemark><name>a</name><ExtendedData><camp:location><camp:code>A</camp:code></camp:location><camp:plain>B</camp:plain></ExtendedData></Placemark></Document></kml>`)
    expect([...dataTable(d, [0])!.rows[0].cells.values()].map((f) => f.structured)).toEqual([true, false])
  })
})

describe('紛らわしい名前', () => {
  const two = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Schema name="trail" id="t1"><SimpleField type="int" name="height"/></Schema>
<Schema name="trail" id="t2"><SimpleField type="int" name="height"/></Schema>
<Folder><Placemark><name>a</name><ExtendedData><SchemaData schemaUrl="#t1"><SimpleData name="height">1</SimpleData></SchemaData></ExtendedData></Placemark></Folder>
<Folder><Placemark><name>b</name><ExtendedData><SchemaData schemaUrl="#t2"><SimpleData name="height">2</SimpleData></SchemaData></ExtendedData></Placemark><Placemark><name>c</name></Placemark></Folder>
</Document></kml>`
  it('同じ名前の Schema が 2 つあっても、開いた表の Schema に足す', () => {
    const d = parseKml(two)
    const saved = serializeKml(applyDataEdits(d, [edit(d, [1], [1, 1], 'trail/height', '5')]))
    expect(saved).toContain('<name>c</name><ExtendedData><SchemaData schemaUrl="#t2"><SimpleData name="height">5</SimpleData>')
  })
  it('1 つの表に両方あれば、別の列になる', () => {
    expect(dataTable(parseKml(two), [])!.columns.map((c) => c.header)).toEqual(['trail/height', 'trail/height#2'])
  })
  it('名前が #2 で終わる項目があっても、取り違えない', () => {
    const d = parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>a</name><ExtendedData><Data name="x"><value>1</value></Data><Data name="x"><value>2</value></Data><Data name="x#2"><value>3</value></Data></ExtendedData></Placemark></Document></kml>`)
    const t = dataTable(d, [0])!
    expect(t.columns.map((c) => c.header)).toEqual(['x', 'x#2', 'x#2#2'])
    expect([...t.rows[0].cells.values()].map((f) => f.value)).toEqual(['1', '2', '3'])
    const next = applyDataEdits(d, [{ path: [0], column: t.columns[2], value: '9' }])
    expect([...dataTable(next, [0])!.rows[0].cells.values()].map((f) => f.value)).toEqual(['1', '2', '9'])
  })
})

describe('同じ schemaUrl の SchemaData が複数ある地物', () => {
  const group = (body: string) => `<SchemaData schemaUrl="#s">${body}</SchemaData>`
  const sd = (v: string) => `<SimpleData name="x">${v}</SimpleData>`
  const place = (name: string, body: string) => `<Placemark><name>${name}</name><ExtendedData>${body}</ExtendedData></Placemark>`
  const d = () => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>${place('two', group(sd('1')) + group(sd('2')))}${place('three', group(sd('a') + sd('b') + sd('c')))}</Document></kml>`)

  it('足した重複項目は、既にある同名の項目の後に並ぶ', () => {
    const before = d()
    const column = dataTable(before, [])!.columns[2]
    const after = parseKml(serializeKml(applyDataEdits(before, [{ path: [0], column, value: 'new' }])))
    const table = dataTable(after, [])!
    expect(table.columns.map((c) => table.rows[0].cells.get(c.id)?.value)).toEqual(['1', '2', 'new'])
  })
})

describe('toCsv', () => {
  it('BOM・CRLF・引用符。編集中の値を書き、数式は実行させない', () => {
    const d = doc()
    const t = dataTable(d, [0])!
    const edits = [edit(d, [0], [0, 0], 'par', '=1+1'), edit(d, [0], [0, 1], 'par', 'x,"y"'), edit(d, [0], [0, 2], 'par', '-3.5')]
    const csv = toCsv(t, new Map(edits.map((e) => [cellKey(e.path, e.column.id), e])))
    expect(csv).toBe('\ufeffname,par,camp:number,trail/height\r\na,\'=1+1,14,\r\nb,"x,""y""",,10\r\nc,-3.5,,\r\n')
  })
})
