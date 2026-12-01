import { describe, expect, it } from 'vitest'
import { FetchQueue } from '../src/kml/fetchQueue'

const gate = () => {
  let open!: () => void
  const p = new Promise<void>((r) => (open = r))
  return { p, open }
}

describe('FetchQueue', () => {
  it('同時数の上限を超えず、待っているものは優先度の小さい順に実行する', async () => {
    const q = new FetchQueue(2)
    const order: string[] = []
    const gates = new Map<string, ReturnType<typeof gate>>()
    const job = (name: string, prio: number) => {
      const g = gate()
      gates.set(name, g)
      return q.enqueue(async () => { order.push(name); await g.p; return name }, () => prio)
    }
    const all = [job('a', 5), job('b', 5), job('far', 9), job('near', 1), job('mid', 4)]
    expect(q.running).toBe(2)
    expect(q.queued).toBe(3)
    expect(order).toEqual(['a', 'b'])
    gates.get('a')!.open()
    await Promise.resolve(); await Promise.resolve(); await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['a', 'b', 'near']) // 待ちの中で最も小さい
    gates.get('b')!.open() // 枠が 1 つ空く → 残りの中で最も小さい mid
    await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['a', 'b', 'near', 'mid'])
    gates.get('near')!.open() // さらに空く → 最後の far
    await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['a', 'b', 'near', 'mid', 'far'])
    for (const g of gates.values()) g.open()
    expect(await Promise.all(all)).toEqual(['a', 'b', 'far', 'near', 'mid'])
    expect(q.running).toBe(0)
  })

  it('優先度は取り出す時点で評価する（待つ間の変化に追従）', async () => {
    const q = new FetchQueue(1)
    const g = gate()
    const order: string[] = []
    let x = 1
    const first = q.enqueue(async () => { order.push('first'); await g.p }, () => 0)
    const p1 = q.enqueue(async () => { order.push('p1') }, () => x)
    const p2 = q.enqueue(async () => { order.push('p2') }, () => 2)
    x = 3 // p1 が後回しになる
    g.open()
    await Promise.all([first, p1, p2])
    expect(order).toEqual(['first', 'p2', 'p1'])
  })

  it('待っている間に中止されたら、実行せずに AbortError で拒否する', async () => {
    const q = new FetchQueue(1)
    const g = gate()
    const ac = new AbortController()
    let ran = false
    const first = q.enqueue(() => g.p, () => 0)
    const waiting = q.enqueue(async () => { ran = true }, () => 0, ac.signal)
    ac.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    g.open()
    await first
    expect(ran).toBe(false)
    expect(q.queued).toBe(0)
  })

  it('失敗しても枠を解放し、次が走る', async () => {
    const q = new FetchQueue(1)
    const bad = q.enqueue(async () => { throw new Error('x') }, () => 0)
    const ok = q.enqueue(async () => 7, () => 1)
    await expect(bad).rejects.toThrow('x')
    expect(await ok).toBe(7)
  })
})
