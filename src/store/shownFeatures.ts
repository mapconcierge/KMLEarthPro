// いま表示する地物（Region と時間の範囲）。3 エンジン・3D モデル・画面固定の画像が共通で使う
import { hasRegions, visiblePlacemarkKeys, type RegionView } from '../kml/region'
import { docTimes, inTime, type Interval } from '../kml/time'
import { childrenOf, type Feature, type KmlDocument } from '../kml/types'
import type { KmlEntry } from './kmlStore'
import { useTimeStore } from './timeStore'

/** NetworkLink の先の文書は、リンク（とその祖先）の時刻を引き継ぐ */
export function inheritedTime(entries: KmlEntry[], entry: KmlEntry): Interval | undefined {
  const seen = new Set<string>()
  for (let e = entry; e.parent && !seen.has(e.id); ) {
    seen.add(e.id)
    const parent = entries.find((x) => x.id === e.parent!.id)
    if (!parent?.doc) return undefined
    const t = docTimes(parent.doc).get(e.parent.path.join('/'))
    if (t) return t
    e = parent
  }
  return undefined
}

export const hasTimes = (entries: KmlEntry[], entry: KmlEntry) => !!entry.doc && (docTimes(entry.doc).size > 0 || !!inheritedTime(entries, entry))

/** 表示の絞り込みが要る文書か */
export const isFiltered = (entries: KmlEntry[], entry: KmlEntry) => !!entry.doc && (hasRegions(entry.doc) || hasTimes(entries, entry))

const allKeys = (doc: KmlDocument): string[] => {
  const out: string[] = []
  const walk = (f: Feature, path: number[]) => {
    out.push(path.join('/'))
    childrenOf(f).forEach((c, i) => walk(c, [...path, i]))
  }
  walk(doc.root, [])
  return out
}

/** 時間の範囲だけで見た、表示する地物の位置。絞らないときは null（地図画像・画面固定の画像用。Region は別に判定する） */
export function timeKeys(entries: KmlEntry[], entry: KmlEntry, range = useTimeStore.getState().range): Set<string> | null {
  const doc = entry.doc
  if (!doc || !range || !hasTimes(entries, entry)) return null
  const inherited = inheritedTime(entries, entry)
  return new Set(allKeys(doc).filter((k) => inTime(doc, k, range, inherited)))
}

/** 表示する Placemark・GroundOverlay・PhotoOverlay の位置（visibility・Region・時間）。view が無ければ Region は見ない */
export function shownKeys(entries: KmlEntry[], entry: KmlEntry, view: RegionView | null): Set<string> {
  const doc = entry.doc!
  const keys = visiblePlacemarkKeys(doc, view)
  const range = useTimeStore.getState().range
  if (!range) return keys
  const inherited = inheritedTime(entries, entry)
  for (const k of keys) if (!inTime(doc, k, range, inherited)) keys.delete(k)
  return keys
}
