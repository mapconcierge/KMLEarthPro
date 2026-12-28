import { useRef, useState } from 'react'
import { useEngineStore } from '../store/engineStore'
import { useKmlStore } from '../store/kmlStore'
import { usePlaceStore, type Place } from '../store/placeStore'
import type { FeaturePath } from '../kml/target'
import { geocode } from '../search/geocode'
import { searchDocument } from '../search/localSearch'
import { parseCoords } from '../search/parseCoords'
import { placeFromBounds } from '../search/view'
import { currentLang, t } from '../i18n'

// 座標入力・読み込み済み KML の名前（どちらもローカル）と、地名（Nominatim。Enter 押下時だけ送信）を 1 つの欄から検索する。
// 選ぶとそこへ飛ぶだけ（ピンや KML 化はしない）。

/** 地名検索（外部）の最短間隔。Nominatim の利用方針（1 秒に 1 回まで） */
const MIN_INTERVAL_MS = 1000

type Result =
  | { type: 'coords'; label: string; place: Place }
  | { type: 'kml'; label: string; sub: string; entryId: string; path: FeaturePath }
  | { type: 'place'; label: string; place: Place }

const TYPE_LABEL: Record<Result['type'], string> = { coords: '座標', kml: 'KML', place: '地名' }

export default function SearchBox() {
  const engine = useEngineStore((s) => s.engine)
  const fliers = usePlaceStore((s) => s.fliers)
  const flyers = useKmlStore((s) => s.flyers)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sentToNominatim, setSentToNominatim] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const lastAt = useRef(0)

  const run = async () => {
    const q = query.trim()
    abort.current?.abort()
    setMessage(null)
    setSentToNominatim(false)
    setBusy(false)
    if (!q) {
      setResults([])
      return
    }
    const local: Result[] = []
    const c = parseCoords(q)
    if (c) {
      local.push({
        type: 'coords',
        label: `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`,
        place: placeFromBounds(`${c.lat}, ${c.lng}`, [c.lng, c.lat, c.lng, c.lat]),
      })
    }
    for (const e of useKmlStore.getState().entries) {
      if (!e.doc) continue
      for (const h of searchDocument(e.doc, q)) local.push({ type: 'kml', label: h.name, sub: e.name, entryId: e.id, path: h.path })
    }
    setResults(local)
    // 座標として読めた入力は、地名として外部に送らない
    if (c) return

    const ctl = new AbortController()
    abort.current = ctl
    setBusy(true)
    try {
      const wait = lastAt.current + MIN_INTERVAL_MS - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      if (ctl.signal.aborted) return
      lastAt.current = Date.now()
      const r = await geocode(q, ctl.signal, currentLang())
      if (ctl.signal.aborted) return
      setSentToNominatim(true)
      if (!r.ok) {
        setMessage(r.message)
        return
      }
      const places: Result[] = r.hits.map((h) => ({
        type: 'place',
        label: h.name,
        place: h.place,
      }))
      setResults([...local, ...places])
      if (local.length + places.length === 0) setMessage(t('見つかりませんでした'))
    } catch {
      // 取り消し（次の検索が始まった）。何もしない
    } finally {
      if (abort.current === ctl) setBusy(false)
    }
  }

  const canFly = (r: Result) => (r.type === 'kml' ? flyers[engine] !== undefined : fliers[engine] !== undefined)
  const go = (r: Result) => {
    if (r.type === 'kml') {
      useKmlStore.getState().flyers[engine]?.(r.entryId, r.path)
      return
    }
    usePlaceStore.getState().setCurrentId(null)
    usePlaceStore.getState().fliers[engine]?.(r.place)
  }

  return (
    <div className="search-box">
      <input
        type="search"
        placeholder={t('地名・座標・KML の名前（Enter で検索）')}
        className="search-input"
        aria-label={t('場所を検索')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) void run()
        }}
      />
      {busy && <p className="search-note">{t('検索中…')}</p>}
      {message && <p className="search-note">{message}</p>}
      {results.length > 0 && (
        <ul className="search-results">
          {results.map((r, i) => (
            <li key={i}>
              <button className="search-result" disabled={!canFly(r)} onClick={() => go(r)} title={r.label}>
                <span className="search-type">{t(TYPE_LABEL[r.type])}</span>
                <span className="search-label">{r.label}</span>
                {r.type === 'kml' && <span className="search-sub">{r.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {sentToNominatim && (
        <p className="search-note">
          {t('地名: © OpenStreetMap contributors（Nominatim）。入力した文字列は Enter 押下時に Nominatim へ送られます')}
        </p>
      )}
    </div>
  )
}
