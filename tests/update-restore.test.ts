// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildMergeTree } from '../src/kml/merge'
import { appendQuery } from '../src/kml/networkLink'
import { parseKml } from '../src/kml/parse'
import { itemTarget, restored } from '../src/kml/placeCommands'
import { PENDING_ID, useKmlStore, type KmlEntry } from '../src/store/kmlStore'

const doc = (body: string) => parseKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`)
const mark = (name: string, id = '') => `<Placemark${id && ` id="${id}"`}><name>${name}</name></Placemark>`

/** AnimatedUpdate が [A, B] を [B, C] にして表示している状態 */
function swapped(a: string, b: string, c: string) {
  const original: KmlEntry = { id: 'o', name: 'x', status: 'loaded', doc: doc(a + b) }
  const temp: KmlEntry = { ...original, id: 't', doc: doc(b + c), original }
  useKmlStore.setState({ entries: [original], links: {} })
  return { original, temp }
}

describe('AnimatedUpdate を適用中の文書への操作', () => {
  it.each([['id あり', 'a', 'b', 'c'], ['id なし', '', '', '']])('一時的な地物を、同じ位置の別の地物とみなさない（%s）', (_, a, b, c) => {
    const { temp } = swapped(mark('A', a), mark('B', b), mark('C', c))
    expect(restored(itemTarget(temp, [1])!)).toBeNull()
  })
  it('元の文書にある地物は、元の位置を対象にする', () => {
    const { temp } = swapped(mark('A', 'a'), mark('B', 'b'), mark('C', 'c'))
    expect(restored(itemTarget(temp, [0])!)).toMatchObject({ path: [1] })
    expect(restored(itemTarget(temp, [])!)).toMatchObject({ path: [] })
  })
  it('パネルのフォルダの保存・コピーは、元の内容をまとめる', () => {
    const { temp, original } = swapped(mark('A'), mark('B'), mark('C'))
    expect(buildMergeTree(PENDING_ID, 'p', [temp], []).children[0]).toMatchObject({ doc: original.doc })
  })
})

describe('appendQuery', () => {
  it("cookie などは '#' より前に足す", () => {
    expect(appendQuery('https://t.test/a.kml#view', 'session=1')).toBe('https://t.test/a.kml?session=1#view')
    expect(appendQuery('https://t.test/a.kml?x=1', 'session=1')).toBe('https://t.test/a.kml?x=1&session=1')
    expect(appendQuery('https://t.test/a.kml#view', '')).toBe('https://t.test/a.kml#view')
  })
})
