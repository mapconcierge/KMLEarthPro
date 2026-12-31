// 外部のアイコン画像が返らないと、文書全体の描画（と移動）が止まる。少しだけ待ち、届かなければ円で先に描いて、
// あとから届いたら描き直す。打ち切らないので、遅い回線でもアイコンは出る。
// Navara のラベル用フォントも、同じ理由で同じ待ち方をする。

/** アイコン画像を待つ上限 */
export const ICON_WAIT_MS = 3000

/** 一度待ちきれず、まだ届いていない読み込み（描き直しで、もう一度待たない） */
const overdue = new WeakSet<Promise<unknown>>()

/** load を ICON_WAIT_MS まで待つ。間に合わなければ undefined を返し、届いた時点で onLate を呼ぶ。load は失敗しないこと */
export function waitIcon<T>(load: Promise<T>, onLate?: (value: T) => void): Promise<T | undefined> {
  if (overdue.has(load)) {
    void load.then((v) => onLate?.(v))
    return Promise.resolve(undefined)
  }
  return new Promise((resolve) => {
    let late = false
    const timer = setTimeout(() => {
      late = true
      overdue.add(load)
      resolve(undefined)
    }, ICON_WAIT_MS)
    void load.then((v) => {
      clearTimeout(timer)
      overdue.delete(load)
      if (late) onLate?.(v)
      else resolve(v)
    })
  })
}

/**
 * 遅れて届いたアイコンの描き直しを、まとめて行う。redraw は、描き終えた文書なら外して true を返す
 * （描いている途中なら false。描き終えた側が flush() を呼ぶ）。外したあとは sync() で描き直す
 */
export function lateIconRedraw(redraw: (id: string) => boolean, sync: () => void) {
  const waiting = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    let removed = false
    for (const id of waiting) {
      if (!redraw(id)) continue
      waiting.delete(id)
      removed = true
    }
    if (removed) sync()
  }
  return {
    flush,
    /** この文書のアイコンが遅れて届いたときに呼ぶ関数 */
    for: (id: string) => () => {
      waiting.add(id)
      timer ??= setTimeout(flush, 200)
    },
  }
}
