import { useKmlStore, linkKey, type KmlEntry } from '../store/kmlStore'
import { readKmlFile } from './kmz'
import { appendQuery, buildLinkUrl, findNetworkLinks, nextRefreshDelayMs, normalizeArchivePath, resolveHref, type FoundLink, type LinkBase } from './networkLink'
import { FetchQueue } from './fetchQueue'
import { parseKml } from './parse'
import { rebaseArchiveHrefs } from './archive-hrefs'
import { regionActive, type RegionView } from './region'
import { validateKmlSemantics } from './validate'
import { fetchViaProxy, proxyBase, proxyHrefs } from './proxy'
import { serializeKml } from './serialize'
import { writeKmz } from './kmz'
import { applyUpdate, readLinkControl, type LinkControl } from './update'
import { featureAtPath } from './target'
import { childrenOf, type Feature, type KmlDocument } from './types'
import { t } from '../i18n'

// NetworkLink の取得・更新を行う。取得した文書は「派生エントリ」として kmlStore へ積み、
// MapLibre / Navara は既存の購読（syncKml）でそのまま描画する。Cesium は、NetworkLink を取り除いた KML を
// KmlDataSource に渡し（cesium-prep）、派生エントリの file を別の KmlDataSource で描く。

/**
 * NetworkLink をたどる最大の深さ（暴走の打ち切り）。循環参照は取得元の照合で別に止める。
 * 階層タイル（zoom 8〜16 の NetworkLink の入れ子など。habs の迅速測図）が途中で止まらないよう、十分な深さにする
 */
const MAX_DEPTH = 20
/** 取得する KML/KMZ の上限サイズ */
const MAX_BYTES = 50 * 1024 * 1024
/**
 * KML の同時取得数の上限。HTTP/2 のサーバーなら十分に大きく、遠くへ引いた画面で数百件が一度に有効になるときの暴走だけを防ぐ。
 * 待っているものは、画面の中心に近い Region から取る
 */
const MAX_CONCURRENT_FETCHES = 16
const fetchQueue = new FetchQueue(MAX_CONCURRENT_FETCHES)
/** 1 回の取得のタイムアウト */
const FETCH_TIMEOUT_MS = 30_000

interface Controller {
  /** 担当する NetworkLink */
  link: FoundLink
  entryId: string
  timer?: ReturnType<typeof setTimeout>
  /** viewRefreshMode=onStop の、カメラ停止後の再取得タイマー */
  viewTimer?: ReturnType<typeof setTimeout>
  /** 取得中（重なって取得しない） */
  loading?: boolean
  /** 一度でも取得できたか（flyToView は最初の取得だけ） */
  everLoaded?: boolean
  /** 最後の取得に使った表示範囲（変わっていなければ onStop で再取得しない） */
  lastViewKey?: string
  abort?: AbortController
  /** NetworkLinkControl の cookie。次の取得の URL に付ける */
  cookie?: string
  /** NetworkLinkControl の minRefreshPeriod（秒）と、最後に取得した時刻。表示範囲の変化による再取得にも守らせる */
  minPeriod?: number
  fetchedAt?: number
  /** 現在の派生エントリ（更新のたびに作り替える） */
  derivedId?: string
  /** 領域の外へ出たので中止した（取得の失敗として扱わない） */
  cancelled?: boolean
  /** 停止済みなら true（非同期の取得が戻ってきても何もしない） */
  stopped: boolean
}

const controllers = new Map<string, Controller>()

const clientContext = () => ({
  clientName: 'KMLEarthPro',
  clientVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0',
  language: globalThis.navigator?.language ?? 'en',
})

/** エントリとその子孫（派生エントリ）をすべて取り除く */
export function removeEntryTree(id: string): void {
  const { entries, remove } = useKmlStore.getState()
  const descendants = (pid: string): string[] =>
    entries.filter((e) => e.parent?.id === pid).flatMap((e) => [e.id, ...descendants(e.id)])
  for (const d of descendants(id)) remove(d)
  remove(id)
}

/** KMZ の中の文書の基準。URL から取得した KMZ なら、その URL と、中継したかも持つ */
function archiveBase(base: LinkBase, proxied: boolean): LinkBase {
  const out: LinkBase = { dir: base.dir ?? '' }
  const kmzUrl = base.kmzUrl ?? base.url
  if (kmzUrl) out.kmzUrl = kmzUrl
  if (base.proxied || proxied) out.proxied = true
  return out
}

/** 同じ地物か（id があれば id、無ければ名前と種類） */
const sameFeature = (a: Feature | undefined, b: Feature | undefined) => !!a && !!b && a.kind === b.kind && (a.id || b.id ? a.id === b.id : a.name === b.name)

/** doc の中身を持つ、新しい ID のエントリ。kml は doc の元になる KML */
export function entryWithDoc(entry: KmlEntry, doc: KmlDocument, kml: string): KmlEntry {
  // 中継して読んだ文書は、Update で足された画像などの参照も、中継を通す
  const relayBase = entry.base?.proxied ? (entry.base.url ?? entry.base.kmzUrl) : undefined
  const relayed = relayBase ? proxyHrefs(kml, relayBase, entry.files ?? {}) : null
  if (relayed !== null) {
    kml = relayed
    doc = parseKml(relayed)
  }
  const name = entry.file?.name ?? 'update.kml'
  const file = /\.kmz$/i.test(name) && entry.files ? new File([writeKmz(kml, entry.files) as BlobPart], name) : new File([kml], name.replace(/\.kmz$/i, '.kml'))
  // レイヤー名が文書の名前そのままなら、Update で変わった名前に合わせる（付け直した名前は変えない）
  const renamed = entry.doc && entry.name === entry.doc.root.name && doc.root.name ? doc.root.name : entry.name
  return { ...entry, name: renamed, id: crypto.randomUUID(), doc, file, autoFly: false, lineage: entry.lineage ?? entry.id }
}

/**
 * 表示中のエントリを、中身だけ変わったエントリに差し替える（Update の適用と、その取り消し）。
 * 中の NetworkLink が変わっていなければ取り直さず、派生エントリ・取得状態・選択を引き継ぐ。視点は動かさない
 */
export function swapEntry(oldId: string, next: KmlEntry): void {
  const store = useKmlStore.getState()
  const old = store.entries.find((e) => e.id === oldId)
  if (!old?.doc || !next.doc) return
  const found = findNetworkLinks(next.doc)
  const paths = new Map<string, FoundLink['path']>()
  const dropped: Controller[] = []
  // kmlStore の更新で sync が走る前に、管理を新しい ID へ付け替える
  for (const [key, c] of [...controllers]) {
    if (c.entryId !== oldId) continue
    controllers.delete(key)
    const same = found.filter((l) => sameFeature(l.feature, c.link.feature) && JSON.stringify(l.feature.link) === JSON.stringify(c.link.feature.link))
    const match = same.find((l) => l.path.join('/') === c.link.path.join('/')) ?? same[0]
    if (match && !controllers.has(linkKey(next.id, match.path))) {
      paths.set(c.link.path.join('/'), match.path)
      c.entryId = next.id
      c.link = match
      controllers.set(linkKey(next.id, match.path), c)
    } else dropped.push(c)
  }
  for (const c of controllers.values()) if (c.derivedId === oldId) c.derivedId = next.id

  const sel = store.selection
  let selection: FoundLink['path'] | null = null
  if (sel?.id === oldId) {
    const before = featureAtPath(old.doc, sel.path)
    if (sameFeature(featureAtPath(next.doc, sel.path), before)) selection = sel.path
  }
  store.swap(oldId, { ...next, swapped: true }, paths, selection)
  for (const c of dropped) {
    c.stopped = true
    clearTimeout(c.timer)
    clearTimeout(c.viewTimer)
    c.abort?.abort()
    if (c.derivedId) removeEntryTree(c.derivedId)
  }
}

/** 読み込み中で、まだ対象の無い Update（同時に読み込んでいる文書が対象のことがある） */
let pending: { source: string; files: KmlEntry['files']; control: LinkControl; changes: string }[] = []

/**
 * Update の対象 to（'#' を除いた URL か file:）の文書。
 * - アーカイブ内の文書（file:）は、同じアーカイブ（files を共有する）に限る
 * - URL はクエリまで比べる。to にクエリが無く一致が無ければ、パスの同じ文書が 1 通りだけのときに限り、それを対象にする
 */
export function updateTargets(entries: KmlEntry[], to: string, files: KmlEntry['files']): KmlEntry[] {
  if (to.startsWith('file:')) return entries.filter((e) => e.files === files && (e.source === to || `file:${e.mainPath}` === to))
  const exact = entries.filter((e) => (e.href ?? e.source) === to)
  if (exact.length || to.includes('?')) return exact
  const samePath = entries.filter((e) => e.source === to)
  return new Set(samePath.map((e) => e.href ?? e.source)).size === 1 ? samePath : []
}

/** <Update> の targetHref の指す先（updateTargets に渡す形）。解決できなければ理由 */
export function updateDestination(href: string, base: LinkBase, files: KmlEntry['files'], entries: KmlEntry[]): { to: string } | { reason: string } {
  // アーカイブ内の文書から KMZ のメイン文書を指す場合（files には、メイン文書が入っていない）
  if (base.dir !== undefined && !/^([a-z][a-z0-9+.-]*:|\/)/i.test(href.trim())) {
    const name = normalizeArchivePath(`${base.dir}/${href.trim().replace(/[?#].*$/, '')}`)
    if (name && entries.some((e) => e.files === files && e.mainPath === name)) return { to: `file:${name}` }
  }
  const to = resolveHref(href, base, files, globalThis.location?.protocol)
  if (to.kind === 'unresolved') return { reason: to.reason }
  return { to: to.kind === 'url' ? to.url.replace(/#.*$/, '') : `file:${to.name}` }
}

/** source の文書に、changes を適用する。対象の文書が読み込まれていなければ false */
function applyToSource(source: string, files: KmlEntry['files'], changes: string, control: LinkControl): boolean {
  const targets = updateTargets(useKmlStore.getState().entries, source, files).filter((e) => e.doc)
  /** 適用して内容が変わったエントリ。変わらなければ null */
  const applyTo = (entry: KmlEntry): KmlEntry | null => {
    const before = serializeKml(entry.doc!)
    const result = applyUpdate(before, changes, control.namespaces)
    for (const issue of result.issues) console.warn(`[Update] ${source}: ${issue}`)
    if (!result.applied) return null
    const doc = parseKml(result.kml)
    // 同じ内容なら、描き直さない
    return serializeKml(doc) === before ? null : entryWithDoc(entry, doc, result.kml)
  }
  for (const target of targets) {
    // ツアーの AnimatedUpdate を適用中なら、戻し先（元の内容）にも適用する。停止しても、この更新は残る
    const original = target.original && applyTo(target.original)
    const next = applyTo(target) ?? (original ? entryWithDoc(target, target.doc!, serializeKml(target.doc!)) : null)
    if (next) swapEntry(target.id, original ? { ...next, original } : next)
  }
  return targets.length > 0
}

function flushPending(): void {
  const loading = [...controllers.values()].some((c) => c.loading)
  const waiting = pending
  pending = []
  for (const p of waiting) {
    if (applyToSource(p.source, p.files, p.changes, p.control)) continue
    if (loading) pending.push(p)
    else console.warn(`[Update] ${p.source}: 対象の文書が読み込まれていません`)
  }
}

async function fetchResource(
  url: string,
  signal: AbortSignal,
  /** 更新（onInterval / onExpire）のある NetworkLink は、必ず取り直す。無いもの（階層タイルなど）はブラウザのキャッシュを使う */
  refreshing: boolean,
): Promise<{ file: File; headers: { cacheControl: string | null; expires: string | null }; proxied: boolean }> {
  const { res, proxied } = await fetchViaProxy(url, refreshing ? { signal, cache: 'no-store' } : { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim())
  const len = Number(res.headers.get('content-length'))
  if (Number.isFinite(len) && len > MAX_BYTES) throw new Error(t('サイズが大きすぎます（{0} MB）', Math.round(len / 1048576)))
  const buf = await res.arrayBuffer()
  if (buf.byteLength > MAX_BYTES) throw new Error(t('サイズが大きすぎます（{0} MB）', Math.round(buf.byteLength / 1048576)))
  const last = new URL(url).pathname.split('/').pop() || 'link.kml'
  return {
    file: new File([buf], last),
    headers: { cacheControl: res.headers.get('cache-control'), expires: res.headers.get('expires') },
    proxied,
  }
}

/** 1 つの NetworkLink を取得して派生エントリを作る。更新の予約もここで行う */
/** viewBoundScale（既定 1）で、表示範囲を中心から拡縮する */
function scaledBbox(v: RegionView, scale: number) {
  const cx = (v.west + v.east) / 2
  const cy = (v.south + v.north) / 2
  const hw = ((v.east - v.west) / 2) * scale
  const hh = ((v.north - v.south) / 2) * scale
  return { west: Math.max(cx - hw, -180), south: Math.max(cy - hh, -90), east: Math.min(cx + hw, 180), north: Math.min(cy + hh, 90) }
}

const viewMode = (c: Controller) => c.link.feature.link?.viewRefreshMode ?? 'never'

/**
 * Region で取得を制御する NetworkLink か。Region を持つ NetworkLink は、viewRefreshMode によらず、Region が有効なときだけ取得する
 * （KML の仕様。Google Earth Pro の SuperOverlay の KMZ は、Region を付けて viewRefreshMode を書かない）。
 * onStop は、停止後の再取得を優先する（従来どおり）
 */
function regionGated(c: Controller): boolean {
  return !!c.link.feature.region && viewMode(c) !== 'onStop'
}

/**
 * Region で制御する NetworkLink が、いま取得してよいか。表示範囲がまだ分からないときは、取得せずに待つ
 * （表示範囲が公開されたとき onViewChange が再評価する。分からないまま開けると、階層タイルの全部を一気にたどってしまう）
 */
function regionOpen(c: Controller): boolean {
  const view = useKmlStore.getState().view
  const region = c.link.feature.region
  if (!regionGated(c) || !region) return true
  return !!view && regionActive(region, view)
}

/** 取得の優先度: NetworkLink の Region の中心と、表示範囲の中心の距離（度）。小さいほど先。分からなければ 0 */
function distanceToView(c: Controller): number {
  const view = useKmlStore.getState().view
  const box = c.link.feature.region?.box
  if (!view || !box) return 0
  return Math.hypot((box.west + box.east) / 2 - (view.west + view.east) / 2, (box.south + box.north) / 2 - (view.south + view.north) / 2)
}

async function load(c: Controller, first: boolean): Promise<void> {
  if (c.loading) return
  const store = useKmlStore.getState()
  const parent = store.entries.find((e) => e.id === c.entryId)
  // 取得している間に、Update の適用でエントリの ID が変わることがある
  const key = () => linkKey(c.entryId, c.link.path)
  const link = c.link.feature.link
  if (!parent || !link?.href || c.stopped) return

  const depth = (parent.depth ?? 0) + 1
  const prev = store.links[key()]
  // Region で制御する NetworkLink: リージョンの外にいる間は取得せず、すでに取得した内容も外す
  if (!regionOpen(c)) {
    if (c.derivedId) removeEntryTree(c.derivedId)
    c.derivedId = undefined
    store.setLink(key(), { status: 'inactive', message: t('リージョンの外のため取得していません') })
    return
  }
  c.loading = true
  c.cancelled = false
  store.setLink(key(), { ...prev, status: 'loading' })
  c.abort = new AbortController()
  const timeout = setTimeout(() => c.abort?.abort(), FETCH_TIMEOUT_MS)
  try {
    if (depth > MAX_DEPTH) throw new Error(t('NetworkLink のたどり深さが上限（{0}）を超えました（循環参照の可能性）', MAX_DEPTH))
    const target = resolveHref(link.href, parent.base ?? {}, parent.files, globalThis.location?.protocol)
    if (target.kind === 'unresolved') throw new Error(target.reason)
    // 循環参照: 自分の祖先と同じ取得元をたどろうとしたら止める
    const source = target.kind === 'url' ? target.url.replace(/[?#].*$/, '') : `file:${target.name}`
    const all = store.entries
    for (let a: KmlEntry | undefined = parent; a; a = a.parent ? all.find((e) => e.id === a!.parent!.id) : undefined) {
      if (a.source === source) throw new Error(t('循環参照です（{0} は、すでにたどっている文書を参照しています）', link.href))
    }

    let file: File
    let headers: { cacheControl: string | null; expires: string | null } = { cacheControl: null, expires: null }
    let base: LinkBase
    /** 中継サーバーを通して読んだときの、元の URL */
    let proxiedFrom: string | undefined
    if (target.kind === 'file') {
      const bytes = parent.files?.[target.name]
      if (!bytes) throw new Error(t('KMZ 内に {0} がありません', target.name))
      file = new File([bytes as BlobPart], target.name.split('/').pop() ?? 'link.kml')
      // 入れ子の KML の相対参照は、そのファイルのあるディレクトリから
      const dir = target.name.includes('/') ? normalizeArchivePath(target.name.replace(/\/[^/]*$/, '')) : ''
      base = archiveBase({ ...parent.base, url: undefined, dir: dir ?? '' }, false)
    } else {
      // viewFormat（[bboxWest] など）は、表示範囲に連動するモード（onStop / onRegion）で、範囲が分かるときだけ付ける
      const view = useKmlStore.getState().view
      const useView = (viewMode(c) === 'onStop' || viewMode(c) === 'onRegion') && !!view
      const bbox = view && useView ? scaledBbox(view, link.viewBoundScale && link.viewBoundScale > 0 ? link.viewBoundScale : 1) : undefined
      // onStop の再取得判定は、拡縮前の表示範囲で比べる（onViewChange と同じ形）
      c.lastViewKey = view && useView ? [view.west, view.south, view.east, view.north].map((x) => x.toFixed(4)).join(',') : undefined
      // 中継サーバーには、https へ引き上げる前の URL を渡す（http しか無いサーバーがある）
      const written = resolveHref(link.href, parent.base ?? {}, parent.files, undefined)
      const requested = written.kind === 'url' ? written.url : target.url
      const built = buildLinkUrl(requested, link, { ...clientContext(), view: bbox }, useView)
      const url = appendQuery(built, c.cookie?.replace(/^[?&]/, '') ?? '')
      const refreshing = link.refreshMode === 'onInterval' || link.refreshMode === 'onExpire'
      const signal = c.abort.signal
      const r = await fetchQueue.enqueue(() => fetchResource(url, signal, refreshing), () => distanceToView(c), signal)
      file = r.file
      headers = r.headers
      // 相対参照は、書かれていたままの URL を基準にする
      base = r.proxied ? { url: requested, proxied: true } : { url: requested }
      if (r.proxied) proxiedFrom = requested
    }

    const read = await readKmlFile(file)
    const { files } = read
    let { kml, resources } = read
    if (target.kind === 'file') {
      // KMZ・フォルダ内の入れ子の KML: 画像の Blob URL は、アーカイブ全体で 1 つの map（親が持つもの）を共有する。
      // その KML のある dir を基準にした相対 href は、アーカイブのルートからのパスへ直しておく（Cesium へ渡す File にも反映する）
      resources = parent.resources ?? {}
      const rebased = rebaseArchiveHrefs(kml, base.dir ?? '')
      if (rebased !== null) {
        kml = rebased
        file = new File([rebased], file.name)
      }
      // 中継して読んだ KMZ の中の KML: 画像などの参照も、中継を通す
      const relayed = base.proxied && base.kmzUrl ? proxyHrefs(kml, base.kmzUrl, parent.files ?? {}) : null
      if (relayed !== null) {
        kml = relayed
        file = new File([relayed], file.name)
      }
    }
    // 取得した KMZ かは、中継のための書き換え（ファイル名が .kml になることがある）の前に決める
    const isKmz = Object.keys(files).length > 0 || /\.kmz$/i.test(file.name)
    if (proxiedFrom) {
      const rewritten = proxyHrefs(kml, proxiedFrom, files)
      if (rewritten !== null) {
        kml = rewritten
        file = Object.keys(files).length > 0 ? new File([writeKmz(rewritten, files) as BlobPart], file.name.replace(/\.[^.]*$/, '') + '.kmz') : new File([rewritten], file.name.replace(/\.kmz$/i, '.kml'))
      }
    }
    // 取得した KMZ（同梱ファイルがある）の相対参照は、その KMZ の中から解決する
    const inArchive = target.kind === 'file' || isKmz
    const doc = parseKml(kml)
    const issues = validateKmlSemantics(kml)
    if (issues.length) console.warn(`[NetworkLink] ${link.href}: 仕様の検査で ${issues.length} 件`, issues.map((i) => `${i.rule} ${i.message}`))
    if (c.stopped || !useKmlStore.getState().entries.some((e) => e.id === c.entryId)) return

    const control = readLinkControl(kml)
    // Update だけの応答は、表示中の文書を書き換えるためのもの。派生エントリを置き換えると、書き換える対象が消える
    const updateOnly = !!control?.updates.length && childrenOf(doc.root).length === 0 && useKmlStore.getState().entries.some((e) => e.id === c.derivedId)

    // 更新: 古い派生エントリ（と、その先の NetworkLink）を捨てて作り直す
    if (c.derivedId && !updateOnly) removeEntryTree(c.derivedId)
    const derived: KmlEntry = {
      id: crypto.randomUUID(),
      name: doc.root.name ?? c.link.feature.name ?? link.href,
      status: 'loaded',
      doc,
      resources,
      // NetworkLink は Cesium の KmlDataSource に任せず（cesium-prep 参照）こちらで取得する。
      // 派生エントリに file を持たせると、Cesium もそれを描く
      file,
      // 同じ KMZ の中から読んだ文書は、その KMZ の同梱ファイルを共有する
      files: target.kind === 'file' ? parent.files : files,
      base: inArchive ? archiveBase(base, !!proxiedFrom) : base,
      source,
      href: target.kind === 'url' ? target.url.replace(/#.*$/, '') : undefined,
      mainPath: target.kind === 'url' ? read.main : undefined,
      parent: { id: c.entryId, path: c.link.path },
      // flyToView は NetworkLink を有効にしたとき（最初の 1 回）だけ
      autoFly: first && !c.everLoaded && c.link.feature.flyToView,
      depth,
    }
    if (!updateOnly) {
      c.derivedId = derived.id
      c.everLoaded = true
      useKmlStore.getState().add(derived)
    }
    useKmlStore.getState().setLink(key(), { status: 'loaded', fetchedAt: Date.now(), derivedId: c.derivedId })
    c.cookie = control?.cookie ?? c.cookie
    c.minPeriod = control?.minRefreshPeriod ?? c.minPeriod
    c.fetchedAt = Date.now()
    for (const u of control?.updates ?? []) {
      const dest = updateDestination(u.targetHref, derived.base ?? {}, derived.files, useKmlStore.getState().entries)
      if ('reason' in dest) console.warn(`[Update] ${u.targetHref}: ${dest.reason}`)
      else if (!applyToSource(dest.to, derived.files, u.changes, control!)) pending.push({ source: dest.to, files: derived.files, control: control!, changes: u.changes })
    }
    let delay = nextRefreshDelayMs(link, control?.expires ? { expires: control.expires } : headers)
    if (delay !== undefined && control?.minRefreshPeriod) delay = Math.max(delay, control.minRefreshPeriod * 1000)
    if (delay !== undefined && !c.stopped) c.timer = setTimeout(() => void load(c, false), delay)
  } catch (err: unknown) {
    if (c.stopped) return
    if (c.cancelled) {
      useKmlStore.getState().setLink(key(), { status: 'inactive', message: t('リージョンの外へ出たため中止しました') })
      return
    }
    const aborted = err instanceof DOMException && err.name === 'AbortError'
    const msg = aborted ? t('タイムアウト（{0} 秒）', FETCH_TIMEOUT_MS / 1000) : err instanceof Error ? err.message : String(err)
    // fetch の失敗理由は CORS・ネットワーク断・混在コンテンツなどでブラウザが区別して教えない
    const hint = !(err instanceof TypeError) ? ''
      : proxyBase() ? t('（中継サーバーを通しても取得できませんでした。中継サーバーの URL と動作を確認してください）')
      : t('（取得できませんでした。相手のサーバーが CORS を許可していない、またはネットワークの問題の可能性があります。設定 ▸ 全般 の中継サーバーを使うと読めることがあります）')
    console.warn(`[NetworkLink] ${link.href}: ${msg}${hint}`)
    useKmlStore.getState().setLink(key(), { ...useKmlStore.getState().links[key()], status: 'error', message: `${msg}${hint}` })
    // 更新モードなら失敗しても次の周期でやり直す
    const delay = nextRefreshDelayMs(link)
    if (delay !== undefined) c.timer = setTimeout(() => void load(c, false), delay)
  } finally {
    clearTimeout(timeout)
    c.loading = false
    flushPending()
  }
}

function stop(key: string): void {
  const c = controllers.get(key)
  if (!c) return
  c.stopped = true
  clearTimeout(c.timer)
  clearTimeout(c.viewTimer)
  c.abort?.abort()
  controllers.delete(key)
  useKmlStore.getState().setLink(key, null)
  if (c.derivedId) removeEntryTree(c.derivedId)
}

const linksOfDoc = new WeakMap<object, FoundLink[]>()

/** kmlStore を購読し、文書に含まれる NetworkLink の取得を開始・停止する。アプリ起動時に 1 度だけ呼ぶ */
export function startNetworkLinks(): () => void {
  const sync = () => {
    const entries = useKmlStore.getState().entries
    const alive = new Set<string>()
    for (const e of entries) {
      if (!e.doc) continue
      let found = linksOfDoc.get(e.doc)
      if (!found) linksOfDoc.set(e.doc, (found = findNetworkLinks(e.doc)))
      for (const l of found) {
        const key = linkKey(e.id, l.path)
        alive.add(key)
        if (controllers.has(key)) continue
        const c: Controller = { link: l, entryId: e.id, stopped: false }
        controllers.set(key, c)
        void load(c, true)
      }
    }
    for (const key of [...controllers.keys()]) if (!alive.has(key)) stop(key)
  }
  // 表示範囲が変わったとき: onRegion はリージョンの出入りで取得・解除、onStop は停止後に再取得
  const onViewChange = () => {
    const view = useKmlStore.getState().view
    for (const c of controllers.values()) {
      const mode = viewMode(c)
      const link = c.link.feature.link
      if (regionGated(c)) {
        const open = regionOpen(c)
        if (open && !c.derivedId && !c.loading) void load(c, true)
        else if (!open && c.derivedId) void load(c, false) // 外す（load が inactive にする）
        else if (!open && c.loading && !c.derivedId) {
          // まだ取得していない（待っている・取得中の）ものは、領域の外へ出たら中止する。戻ったらまた取る
          c.cancelled = true
          c.abort?.abort()
        }
      } else if (mode === 'onStop' && view && c.derivedId) {
        const key = [view.west, view.south, view.east, view.north].map((x) => x.toFixed(4)).join(',')
        if (key === c.lastViewKey) continue
        clearTimeout(c.viewTimer)
        const sec = link?.viewRefreshTime !== undefined && link.viewRefreshTime >= 0 ? link.viewRefreshTime : 4
        // サーバーの minRefreshPeriod より早くは取り直さない
        const wait = c.minPeriod && c.fetchedAt ? c.fetchedAt + c.minPeriod * 1000 - Date.now() : 0
        c.viewTimer = setTimeout(() => void load(c, false), Math.max(sec * 1000, wait))
      }
    }
  }
  const unsub = useKmlStore.subscribe((s, prev) => {
    sync()
    if (s.view !== prev.view) onViewChange()
  })
  sync()
  return () => {
    unsub()
    for (const key of [...controllers.keys()]) stop(key)
  }
}
