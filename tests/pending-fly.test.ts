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

  it('利用者が別の場所へ移動すると取り消す', () => {
    useKmlStore.getState().registerFlyer('3d-navara', () => {})
    put(entry('a'))
    useKmlStore.getState().flyers['3d-navara']!('x')
    expect(isFlyPending('a')).toBe(false)
  })
})
