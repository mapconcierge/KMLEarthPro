import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ICON_WAIT_MS, lateIconRedraw, waitIcon } from '../src/adapters/icon-wait'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const pending = () => {
  let resolve!: (v: string) => void
  return { promise: new Promise<string>((r) => (resolve = r)), resolve }
}

describe('waitIcon', () => {
  it('間に合えば値を返し、onLate は呼ばない', async () => {
    const onLate = vi.fn()
    await expect(waitIcon(Promise.resolve('a'), onLate)).resolves.toBe('a')
    expect(onLate).not.toHaveBeenCalled()
  })

  it('間に合わなければ undefined。二度目は待たず、届いたら両方の onLate を呼ぶ', async () => {
    const p = pending()
    const first = vi.fn()
    const second = vi.fn()
    const r = waitIcon(p.promise, first)
    await vi.advanceTimersByTimeAsync(ICON_WAIT_MS)
    await expect(r).resolves.toBeUndefined()
    await expect(waitIcon(p.promise, second)).resolves.toBeUndefined() // 時間を進めなくても返る
    p.resolve('b')
    await vi.advanceTimersByTimeAsync(0)
    expect(first).toHaveBeenCalledWith('b')
    expect(second).toHaveBeenCalledWith('b')
    await expect(waitIcon(p.promise)).resolves.toBe('b') // 届いたあとは値を返す
  })
})

describe('lateIconRedraw', () => {
  it('描き終えた文書だけ外して描き直し、途中の文書は flush まで待つ', async () => {
    const drawn = new Set(['a'])
    const removed: string[] = []
    const sync = vi.fn()
    const late = lateIconRedraw((id) => drawn.has(id) && !!removed.push(id), sync)
    late.for('a')()
    late.for('a')()
    late.for('b')()
    await vi.advanceTimersByTimeAsync(200)
    expect(removed).toEqual(['a'])
    expect(sync).toHaveBeenCalledTimes(1)
    drawn.add('b')
    late.flush()
    expect(removed).toEqual(['a', 'b'])
    expect(sync).toHaveBeenCalledTimes(2)
  })
})
