// TimeStamp・TimeSpan の解析と、時間の範囲による絞り込み。エンジンに依存しない。
// 時刻の無い地物は、いつでも表示する。子は、自分の時刻が無ければ親の時刻を引き継ぐ
import { featureTime, type FeatureTime } from './feature-data'
import { childrenOf, type Feature, type KmlDocument } from './types'

/** [開始, 終了]（ms。両端を含む。片側が無ければ ±Infinity） */
export type Interval = [number, number]

const PATTERN = /^(-?\d{4})(?:-(\d\d)(?:-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?)?)?$/

/**
 * KML の日時（gYear・gYearMonth・date・dateTime）が表す期間。年・月・日だけのときは、その全体。
 * タイムゾーンの無い日時は UTC とする。読めなければ undefined
 */
export function parseKmlDate(text: string): Interval | undefined {
  const m = PATTERN.exec(text.trim())
  if (!m) return undefined
  const [, y, mo, d, h, mi, s, frac, zone] = m
  const utc = (year: number, month: number, day: number, hour = 0, min = 0, sec = 0, ms = 0) => {
    const t = new Date(Date.UTC(2000, month, day, hour, min, sec, ms))
    t.setUTCFullYear(year, month, day) // Date.UTC は 0〜99 年を 1900 年代にする
    return t.getTime()
  }
  const year = Number(y)
  if (!mo) return [utc(year, 0, 1), utc(year + 1, 0, 1) - 1]
  if (!d) return [utc(year, Number(mo) - 1, 1), utc(year, Number(mo), 1) - 1]
  if (!h) return [utc(year, Number(mo) - 1, Number(d)), utc(year, Number(mo) - 1, Number(d) + 1) - 1]
  let offset = 0
  if (zone && zone !== 'Z') offset = (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))) * 60_000
  const t = utc(year, Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0), Math.floor(Number(frac ?? 0) * 1000)) - offset
  return [t, t]
}

export function timeInterval(t: FeatureTime): Interval | undefined {
  if (t.when !== undefined) return parseKmlDate(t.when)
  const begin = t.begin === undefined ? undefined : parseKmlDate(t.begin)
  const end = t.end === undefined ? undefined : parseKmlDate(t.end)
  if (!begin && !end) return undefined
  return [begin ? begin[0] : -Infinity, end ? end[1] : Infinity]
}

const cache = new WeakMap<KmlDocument, Map<string, Interval>>()

/** 地物の位置（FeaturePath を '/' で連結）→ 有効な時刻（自分か、祖先の）。時刻の無い地物は含まない */
export function docTimes(doc: KmlDocument): Map<string, Interval> {
  let out = cache.get(doc)
  if (out) return out
  out = new Map()
  const walk = (f: Feature, path: number[], inherited: Interval | undefined) => {
    const t = featureTime(doc, f)
    const own = (t && timeInterval(t)) ?? inherited
    if (own) out!.set(path.join('/'), own)
    childrenOf(f).forEach((c, i) => walk(c, [...path, i], own))
  }
  walk(doc.root, [], undefined)
  cache.set(doc, out)
  return out
}

/** 文書の中の、表示する時刻。inherited は、この文書を読み込んだ NetworkLink の時刻 */
export function inTime(doc: KmlDocument, key: string, range: Interval | null, inherited?: Interval): boolean {
  if (!range) return true
  const t = docTimes(doc).get(key) ?? inherited
  return !t || (t[0] <= range[1] && t[1] >= range[0])
}

const INPUT = /^(-?\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2})(?:[ T](\d{1,2}):(\d\d)(?::(\d\d))?)?)?)?$/

export const DAY = 86_400_000

/** 時刻 t での、タイムゾーン zone（IANA 名）と UTC の差（ms）。'UTC' は 0 */
export function zoneOffset(t: number, zone: string): number {
  if (zone === 'UTC') return 0
  // 古い年は、紀元や地方平均時の扱いが要るので、1800 年の値を使う
  const at = Math.floor(Math.max(t, Date.UTC(1800, 0, 1)) / 1000) * 1000
  let format = formats.get(zone)
  if (!format) formats.set(zone, (format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })))
  const v = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, Number(p.value)]))
  return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - at
}
const formats = new Map<string, Intl.DateTimeFormat>()

/** 表示・入力用の日時。YYYY-MM-DD HH:mm:ss（zone の時刻） */
export function formatTime(t: number, zone = 'UTC'): string {
  const d = new Date(t + zoneOffset(t, zone))
  const y = d.getUTCFullYear()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${y < 0 ? '-' : ''}${String(Math.abs(y)).padStart(4, '0')}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
}

/**
 * 手入力の日時（zone の時刻）。年・年月・年月日・時分・時分秒まで。side が start なら期間の始め、end なら終わりを返す
 * （'2000' の end は 2000 年の最後）。読めない・実在しない日時は undefined
 */
export function parseTimeInput(text: string, side: 'start' | 'end', zone = 'UTC'): number | undefined {
  const m = INPUT.exec(text.trim())
  if (!m) return undefined
  const [, y, mo, d, h, mi, s] = m
  const two = (v: string) => v.padStart(2, '0')
  let kml = y
  if (mo) kml += `-${two(mo)}`
  if (d) kml += `-${two(d)}`
  if (h) kml += `T${two(h)}:${mi}:${s ?? '00'}`
  const range = parseKmlDate(kml)
  if (!range) return undefined
  // 2 月 30 日・25 時などは、繰り上がるので、書き戻して確かめる
  if (!formatTime(range[0]).replace(' ', 'T').startsWith(kml)) return undefined
  // 読んだ値は zone の壁時計の時刻なので、UTC へ直す（夏時間の境目のために 2 回）
  const utc = (wall: number) => wall - zoneOffset(wall - zoneOffset(wall, zone), zone)
  // 夏時間の始まりで飛ばされる時刻は、存在しない（日付だけの指定は、0 時が飛ぶ地域でも受け付ける）
  if (h && !formatTime(utc(range[0]), zone).replace(' ', 'T').startsWith(kml)) return undefined
  if (side === 'start') return utc(range[0])
  // 時分まで・秒までの指定は、その分・秒の終わりまで含める
  return utc(h ? range[0] + (s ? 999 : 59_999) : range[1])
}

/**
 * 再生で出す期間。at から幅 width だが、次に進む量 step の方が大きければ step まで広げる（間の地物を飛ばさない）。
 * 次の回は、返した期間の始め + step から
 */
export function playFrame(at: number, width: number, step: number, [min, max]: Interval): Interval {
  const start = Math.max(min, Math.min(at, max - width))
  return [start, Math.min(start + Math.max(width, step), max)]
}

/** 利用者が選んだ期間。default は、データの最初の時刻から 1 日未満 */
export type TimeSelection = { mode: 'default' } | { mode: 'user'; range: Interval | null }

/** 実際に絞り込む期間（null は全期間）。選んだ期間がデータの範囲と重ならなければ、既定に戻る */
export function resolveRange(selected: TimeSelection, [min, max]: Interval): Interval | null {
  if (selected.mode === 'user') {
    const r = selected.range
    if (!r) return null
    if (r[0] <= max && r[1] >= min) return fitRange(r, [min, max])
  }
  return max - min < DAY ? null : [min, min + DAY - 1]
}

/** 選んでいる期間を、スライダーの範囲に合わせる。重ならない・全体を覆うときは null（全期間） */
export function fitRange(range: Interval | null, [min, max]: Interval): Interval | null {
  if (!range) return null
  const a = Math.max(range[0], min)
  const b = Math.min(range[1], max)
  if (a > b || (a <= min && b >= max)) return null
  return a === range[0] && b === range[1] ? range : [a, b]
}

/** 時刻の端の最小・最大（時間スライダーの範囲）。時刻が無ければ undefined */
export function timeDomain(intervals: Iterable<Interval>): Interval | undefined {
  let min = Infinity
  let max = -Infinity
  for (const t of intervals) {
    for (const v of t) {
      if (!Number.isFinite(v)) continue
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
  }
  return min <= max ? [min, max] : undefined
}
