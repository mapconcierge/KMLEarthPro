// 同時に走らせる取得の数を制限し、待っているものは「優先度の数値が小さい順」に取り出すキュー（エンジンにも DOM にも依存しない）。
// 階層タイルの NetworkLink は、遠くへ引いた画面で一度に数百件が有効になりうる。全部を同時に取ると、画面の中心の取得が後回しになるので、
// 優先度（取り出す時点で評価する。待つ間に視点が動いても追従する）で、近いものから取る。

export interface QueueTask<T> {
  run: () => Promise<T>
  /** 小さいほど先。取り出す時点で評価する */
  priority: () => number
  resolve: (v: T) => void
  reject: (e: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

export class FetchQueue {
  private active = 0
  private waiting: QueueTask<unknown>[] = []
  constructor(private limit: number) {}

  /** 実行中の数（テスト用） */
  get running(): number {
    return this.active
  }
  /** 待っている数（テスト用） */
  get queued(): number {
    return this.waiting.length
  }

  /** task を、同時数の上限の中で実行する。待っている間に signal が中止されたら、実行せずに AbortError で拒否する */
  enqueue<T>(run: () => Promise<T>, priority: () => number, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
      const task: QueueTask<T> = { run, priority, resolve, reject, signal }
      if (signal) {
        task.onAbort = () => {
          const i = this.waiting.indexOf(task as QueueTask<unknown>)
          if (i < 0) return // すでに実行中（取得そのものは signal で中止される）
          this.waiting.splice(i, 1)
          reject(new DOMException('Aborted', 'AbortError'))
        }
        signal.addEventListener('abort', task.onAbort, { once: true })
      }
      this.waiting.push(task as QueueTask<unknown>)
      this.pump()
    })
  }

  private pump(): void {
    while (this.active < this.limit && this.waiting.length > 0) {
      let best = 0
      let bestP = this.waiting[0].priority()
      for (let i = 1; i < this.waiting.length; i++) {
        const p = this.waiting[i].priority()
        if (p < bestP) {
          best = i
          bestP = p
        }
      }
      const [task] = this.waiting.splice(best, 1)
      if (task.signal && task.onAbort) task.signal.removeEventListener('abort', task.onAbort)
      this.active++
      task
        .run()
        .then(task.resolve, task.reject)
        .finally(() => {
          this.active--
          this.pump()
        })
    }
  }
}
