import type { Bounds } from '../kml/target'
import type { Place } from '../store/placeStore'
import { placeFromBounds } from './view'
import { t } from '../i18n'

/** 地名検索（Nominatim）の 1 件。place は、その範囲が画面中央に収まるカメラ位置（view.ts） */
export interface GeocodeHit {
  name: string
  place: Place
}

export type GeocodeResult = { ok: true; hits: GeocodeHit[] } | { ok: false; message: string }

const ENDPOINT = 'https://nominatim.openstreetmap.org/search'
const TIMEOUT_MS = 15_000

interface NominatimItem {
  lat?: string
  lon?: string
  display_name?: string
  name?: string
  /** [south, north, west, east] の文字列 */
  boundingbox?: string[]
}

/** Nominatim の 1 件を GeocodeHit へ。座標が不正なら null */
export function toHit(item: NominatimItem): GeocodeHit | null {
  const lat = Number(item.lat)
  const lng = Number(item.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  const bb = item.boundingbox?.map(Number)
  let bounds: Bounds
  if (bb && bb.length === 4 && bb.every(Number.isFinite)) bounds = [bb[2], bb[0], bb[3], bb[1]]
  else bounds = [lng, lat, lng, lat]
  const name = item.display_name ?? item.name ?? `${lat}, ${lng}`
  return { name, place: placeFromBounds(name, bounds) }
}

/**
 * 地名を Nominatim（OSM の公開ジオコーダ）で検索する。入力した文字列だけを送る。
 * 利用方針（自動補完なし・1 秒 1 回以内）を守るのは呼び出し側。signal で取り消せる
 */
export async function geocode(query: string, signal?: AbortSignal, language = 'ja'): Promise<GeocodeResult> {
  const url = `${ENDPOINT}?${new URLSearchParams({ format: 'jsonv2', q: query, limit: '8', 'accept-language': language })}`
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS)
  const onAbort = () => timeout.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(url, { signal: timeout.signal })
    if (!res.ok) return { ok: false, message: t('地名検索に失敗しました（HTTP {0}）', res.status) }
    const items = (await res.json()) as NominatimItem[]
    const hits = items.map(toHit).filter((h): h is GeocodeHit => h !== null)
    return { ok: true, hits }
  } catch (err) {
    if (signal?.aborted) throw err
    if (err instanceof DOMException && err.name === 'AbortError') return { ok: false, message: t('地名検索がタイムアウトしました（{0} 秒）', TIMEOUT_MS / 1000) }
    return { ok: false, message: t('地名検索に接続できませんでした（ネットワークの問題の可能性があります）') }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
