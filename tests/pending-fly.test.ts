// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEngineStore } from '../src/store/engineStore'
import { useKmlStore, type KmlEntry } from '../src/store/kmlStore'
import { cancelPendingFly, flyArrived, isFlyPending, resumePendingFly } from '../src/store/pendingFly'

const entry = (id: string, more: Partial<KmlEntry> = {}) => ({ id, name: id, status: 'loaded', doc: {}, ...more }) as KmlEntry
const put = (...entries: KmlEntry[]) => useKmlStore.setState({ entries })

describe('読み込んだ文書への移動の持ち越し', () => {
  afterEach(() => {
    put()
    cancelPendingFly()
    useKmlStore.getState().registerFlyer('3d-navara', null)
    useEngineStore.setState({ engine: '2d-maplibre' })
  })

  it('読み込むと未完了になり、表示中のエンジンが着くと解除する', () => {
    put(entry('a'))
    expect(isFlyPending('a')).toBe(true)
    flyArrived('a', '3d-navara') // 表示していないエンジンは数えない
    expect(isFlyPending('a')).toBe(true)
    flyArrived('a', '2d-maplibre')
    expect(isFlyPending('a')).toBe(false)
  })

  it('autoFly が無効な文書は対象にしない。隠すと取り消し、編集で id が変わっても追う', () => {
    put(entry('n', { autoFly: false }), entry('a'))
    expect(isFlyPending('n')).toBe(false)
    put(entry('b', { autoFly: false, lineage: 'a' }))
    expect(isFlyPending('b')).toBe(true)
    put(entry('b', { autoFly: false, hidden: true, lineage: 'a' }))
    expect(isFlyPending('b')).toBe(false)
  })

  it('切替先で飛び直し、着くまでは未完了のまま', () => {
    const flyer = vi.fn()
    useKmlStore.getState().registerFlyer('3d-navara', flyer)
    put(entry('a'), entry('b'))
    useEngineStore.setState({ engine: '3d-navara' })
    resumePendingFly('3d-navara')
    expect(flyer.mock.calls.map((c) => c[0])).toEqual(['b'])
    expect(isFlyPending('b')).toBe(true)
  })

  it('親を隠すと、配下の文書への移動も取り消す。隠した親の下に読み込んでも対象にしない', () => {
    const child = entry('c', { parent: { id: 'p', path: '0' } } as Partial<KmlEntry>)
    put(entry('p', { autoFly: false }), child)
    expect(isFlyPending('c')).toBe(true)
    put(entry('p', { autoFly: false, hidden: true }), child)
    expect(isFlyPending('c')).toBe(false)
    put(entry('p', { autoFly: false, hidden: true }))
    put(entry('p', { autoFly: false, hidden: true }), child)
    expect(isFlyPending('c')).toBe(false)
  })

  it('新しい文書に着いたら、前の文書への移動は持ち越さない', () => {
    put(entry('a'))
    put(entry('a'), entry('b'))
    flyArrived('b', '2d-maplibre')
    expect([isFlyPending('a'), isFlyPending('b')]).toEqual([false, false])
  })

  it('入力欄での文字入力では取り消さず、カメラのキー操作で取り消す', () => {
    const input = document.body.appendChild(document.createElement('input'))
    const press = (target: Element, code: string) => target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }))
    put(entry('a'))
    press(input, 'KeyN')
    press(document.body, 'KeyT')
    press(document.body, 'ArrowUp') // 地図の外の矢印キー（一覧のスクロールなど）
    expect(isFlyPending('a')).toBe(true)
    press(document.body, 'KeyN')
    expect(isFlyPending('a')).toBe(false)
    input.remove()
  })

  it('利用者が別の場所へ移動すると取り消す', () => {
    useKmlStore.getState().registerFlyer('3d-navara', () => {})
    put(entry('a'))
    useKmlStore.getState().flyers['3d-navara']!('x')
    expect(isFlyPending('a')).toBe(false)
  })
})
