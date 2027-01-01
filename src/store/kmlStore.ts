import { create } from 'zustand'
import type { FeaturePath } from '../kml/target'
import type { LinkBase } from '../kml/networkLink'
import type { RegionView } from '../kml/region'
import type { AbstractView, KmlDocument } from '../kml/types'
import type { Engine } from './engineStore'
import { registerDebug } from '../debug'

export type KmlStatus = 'loading' | 'loaded' | 'error'

export interface KmlEntry {
  id: string
  name: string
  status: KmlStatus
  /** status が 'error' のときの理由 */
  message?: string
  /** エンジン共通の文書モデル。切替後の再描画と保存の元になる */
  doc?: KmlDocument
  /** KMZ 内リソース（相対パス → Blob URL） */
  resources?: Record<string, string>
  /** KMZ 内の同梱ファイルの中身。KMZ 保存で書き戻す */
  files?: Record<string, Uint8Array>
  /** 読み込んだ原本。Cesium の KmlDataSource（NetworkLink 等の完全実装）へ渡す */
  file?: File
  /**
   * NetworkLink から取得した文書（派生エントリ）のとき、取得元の NetworkLink の位置。
   * サイドバーの一覧には出さず、親のツリーの NetworkLink の下に出す。Cesium は自前の NetworkLink 処理で描くため file を持たない
   */
  parent?: { id: string; path: FeaturePath }
  /** 取得元の識別子（URL からクエリを除いたもの、または `file:` + KMZ 内のパス）。循環参照の検出に使う */
  source?: string
  /** URL から取得した文書の、書かれていたままの URL（クエリつき、'#' より後は除く）。Update の対象を見分ける */
  href?: string
  /** KMZ のメイン文書の名前（アーカイブ内の文書からの Update が、これを指せるようにする） */
  mainPath?: string
  /** この文書内の相対 href を解決する基準 */
  base?: LinkBase
  /** 追加時にその文書へ飛ぶか（既定 true。NetworkLink の更新や flyToView=0 のときは false） */
  autoFly?: boolean
  /** NetworkLink をたどった深さ（ルートは 0）。循環参照の打ち切りに使う */
  depth?: number
  /** ユーザーがサイドバーのチェックで隠したか（描かない。KML の visibility とは別で、保存内容は変えない）。派生エントリは祖先の値を引き継ぐ */
  hidden?: boolean
  /** 編集（replace）で ID が変わっても、一覧の同じ項目として扱うための、最初の ID（ツリーの開閉の引き継ぎに使う） */
  lineage?: string
  /** ツアーの AnimatedUpdate を適用して表示している間の、元のエントリ（保存は元の内容。編集はできない） */
  original?: KmlEntry
  /** Update の適用・取り消しで差し替えたエントリ（CesiumJS は、描けるまで前の表示を残す） */
  swapped?: boolean
  /** 「場所」パネルで入っているフォルダ（PanelFolder の ID。省略は「保留」）。同じフォルダ内の順序は entries の順 */
  folderId?: string
}

/** 「場所」パネルのフォルダ（整理用。KML の中身には影響しない）。「保留」は仮想のルート（PENDING_ID）で、配列には持たない */
export interface PanelFolder {
  id: string
  name: string
  /** 親フォルダの ID（PENDING_ID なら「保留」の直下） */
  parentId: string
}
/** 「保留」フォルダの ID（ドロップで読み込んだ KML/KMZ の既定の置き場） */
export const PENDING_ID = 'pending'

export const folderOf = (e: Pick<KmlEntry, 'folderId'>): string => e.folderId ?? PENDING_ID

/** フォルダとその子孫フォルダの ID（id 自身を含む） */
export function folderSubtreeIds(folders: PanelFolder[], id: string): Set<string> {
  const ids = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const f of folders) if (ids.has(f.parentId) && !ids.has(f.id)) ids.add(f.id), (grew = true)
  }
  return ids
}

/**
 * レイヤーを folderId のフォルダへ動かす。beforeId があればそのレイヤーの手前、無ければそのフォルダの末尾（同じフォルダ内の並びの最後）。
 * 派生エントリは動かさない。beforeId が自分自身・無いときは末尾。entries の配列順が、フォルダ内の順序
 */
export function moveEntryIn(entries: KmlEntry[], id: string, folderId: string, beforeId: string | null): KmlEntry[] {
  const moving = entries.find((e) => e.id === id)
  if (!moving || moving.parent) return entries
  const rest = entries.filter((e) => e.id !== id)
  const moved: KmlEntry = { ...moving, folderId }
  const at = beforeId && beforeId !== id ? rest.findIndex((e) => e.id === beforeId) : -1
  if (at >= 0) return [...rest.slice(0, at), moved, ...rest.slice(at)]
  // 末尾: そのフォルダの最後のレイヤーの直後（無ければ配列の末尾）
  let last = -1
  rest.forEach((e, i) => {
    if (!e.parent && folderOf(e) === folderId) last = i
  })
  const index = last >= 0 ? last + 1 : rest.length
  return [...rest.slice(0, index), moved, ...rest.slice(index)]
}

/** 隠されているか（自分か、NetworkLink の取得元をたどった祖先のどれかが hidden） */
export function isEntryHidden(entries: KmlEntry[], id: string): boolean {
  const seen = new Set<string>()
  for (let e = entries.find((x) => x.id === id); e && !seen.has(e.id); e = e.parent && entries.find((x) => x.id === e!.parent!.id)) {
    if (e.hidden) return true
    seen.add(e.id)
  }
  return false
}

/** 描く対象のエントリ（隠されていないもの）。各エンジンの同期は、entries の代わりにこれを見る */
export function visibleEntries(entries: KmlEntry[]): KmlEntry[] {
  return entries.some((e) => e.hidden) ? entries.filter((e) => !isEntryHidden(entries, e.id)) : entries
}

/** NetworkLink ごとの取得状態（キーは `${文書 ID}/${フィーチャのパス}`） */
export interface LinkState {
  /** inactive: Region が無効（viewRefreshMode=onRegion でリージョン外）のため取得していない */
  status: 'loading' | 'loaded' | 'error' | 'inactive'
  message?: string
  /** 最後に取得できた時刻（ms） */
  fetchedAt?: number
  /** 取得した文書の派生エントリ ID */
  derivedId?: string
}
export const linkKey = (id: string, path: FeaturePath) => `${id}/${path.join('/')}`

/**
 * path 無しは文書全体、あればそのフォルダ/Placemark へ飛ぶ。view を渡すと、そこへ飛ぶ。
 * 返す Promise は、移動が終わった（着いた、または割り込まれた）ときに解決する。すぐ終わる・飛ばないときは、何も返さなくてよい
 */
export type Flyer = (id: string, path?: FeaturePath, view?: AbstractView) => void | Promise<void>

/** 選択中の Placemark/フォルダ（サイドバーの木と地図クリックで共有） */
export interface KmlSelection {
  id: string
  path: FeaturePath
}

interface KmlState {
  entries: KmlEntry[]
  /** 「場所」パネルのフォルダ（「保留」の下） */
  folders: PanelFolder[]
  /** フォルダを作る（作ったフォルダの ID を返す） */
  addFolder: (parentId: string, name: string) => string
  renameFolder: (id: string, name: string) => void
  /** フォルダと、子孫フォルダ・その中のレイヤー（と NetworkLink の派生）を外す */
  removeFolder: (id: string) => void
  /** レイヤーを別のフォルダ・位置へ動かす（beforeId の手前。null ならフォルダの末尾）。描画には影響しない */
  moveEntry: (id: string, folderId: string, beforeId: string | null) => void
  selection: KmlSelection | null
  links: Record<string, LinkState>
  /** 2D（MapLibre）が表示中のとき、その表示範囲。Region と NetworkLink の viewRefresh が参照する。他のエンジンでは null */
  view: RegionView | null
  setView: (v: RegionView | null) => void
  setLink: (key: string, state: LinkState | null) => void
  select: (sel: KmlSelection | null) => void
  /** エンジンごとの「KML の範囲へ寄る」関数。各ビューが初期化時に登録する */
  flyers: Partial<Record<Engine, Flyer>>
  add: (entry: KmlEntry) => void
  update: (id: string, patch: Partial<Omit<KmlEntry, 'id'>>) => void
  remove: (id: string) => void
  /**
   * エントリを、新しい ID のエントリに置き換える（一覧の同じ位置。NetworkLink で取得した派生エントリは外す。選択は解除）。
   * 文書の構造・名前を変える編集は、位置（FeaturePath）で参照している各エンジンの描画・リンク管理を作り直すために、これを使う
   */
  replace: (oldId: string, entry: KmlEntry) => void
  /**
   * 文書の中身を差し替える（Update の適用）。replace と違い、NetworkLink の派生・取得状態・選択を引き継ぐ。
   * paths は NetworkLink の位置の対応（古い位置 `0/1` → 新しい位置）。linkManager の swapEntry から使う
   */
  swap: (oldId: string, entry: KmlEntry, paths: Map<string, FeaturePath>, selection: FeaturePath | null) => void
  /** レイヤーの表示/非表示を切り替える。隠すときは、再表示で視点が飛ばないよう autoFly を切り、選択が配下なら解除する */
  setHidden: (id: string, hidden: boolean) => void
  registerFlyer: (engine: Engine, fn: Flyer | null) => void
}

/** 利用者の操作で別の場所へ移動するときに呼ぶ（pendingFly が、持ち越し中の移動を取り消す） */
export const userFly = { onStart: () => {} }

export const useKmlStore = create<KmlState>((set) => ({
  entries: [],
  folders: [],
  addFolder: (parentId, name) => {
    const id = crypto.randomUUID()
    set((s) => ({ folders: [...s.folders, { id, name, parentId }] }))
    return id
  },
  renameFolder: (id, name) => set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name } : f)) })),
  removeFolder: (id) =>
    set((s) => {
      const ids = folderSubtreeIds(s.folders, id)
      const roots = new Set(s.entries.filter((e) => !e.parent && ids.has(folderOf(e))).map((e) => e.id))
      const gone = new Set(roots)
      for (let grew = true; grew; ) {
        grew = false
        for (const e of s.entries) if (e.parent && gone.has(e.parent.id) && !gone.has(e.id)) gone.add(e.id), (grew = true)
      }
      return {
        folders: s.folders.filter((f) => !ids.has(f.id)),
        entries: s.entries.filter((e) => !gone.has(e.id)),
        selection: s.selection && gone.has(s.selection.id) ? null : s.selection,
      }
    }),
  moveEntry: (id, folderId, beforeId) => set((s) => ({ entries: moveEntryIn(s.entries, id, folderId, beforeId) })),
  selection: null,
  links: {},
  view: null,
  setView: (view) => set({ view }),
  setLink: (key, state) =>
    set((s) => {
      const links = { ...s.links }
      if (state) links[key] = state
      else delete links[key]
      return { links }
    }),
  select: (selection) => set({ selection }),
  flyers: {},
  add: (entry) => set((s) => ({ entries: [...s.entries, entry] })),
  update: (id, patch) =>
    set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
  remove: (id) =>
    set((s) => ({
      entries: s.entries.filter((e) => e.id !== id),
      selection: s.selection?.id === id ? null : s.selection,
    })),
  replace: (oldId, entry) =>
    set((s) => {
      const gone = new Set([oldId])
      for (let grew = true; grew; ) {
        grew = false
        for (const e of s.entries) if (e.parent && gone.has(e.parent.id) && !gone.has(e.id)) gone.add(e.id), (grew = true)
      }
      const at = s.entries.findIndex((e) => e.id === oldId)
      const rest = s.entries.filter((e) => !gone.has(e.id))
      const index = at < 0 ? rest.length : s.entries.slice(0, at).filter((e) => !gone.has(e.id)).length
      return {
        entries: [...rest.slice(0, index), entry, ...rest.slice(index)],
        selection: s.selection && gone.has(s.selection.id) ? null : s.selection,
      }
    }),
  swap: (oldId, entry, paths, selection) =>
    set((s) => {
      if (!s.entries.some((e) => e.id === oldId)) return {}
      const links = Object.fromEntries(
        Object.entries(s.links).flatMap(([key, state]) => {
          const next = state.derivedId === oldId ? { ...state, derivedId: entry.id } : state
          if (!key.startsWith(`${oldId}/`)) return [[key, next]]
          const path = paths.get(key.slice(oldId.length + 1))
          return path ? [[linkKey(entry.id, path), next]] : []
        }),
      )
      return {
        entries: s.entries.map((e) => {
          if (e.id === oldId) return entry
          if (e.parent?.id !== oldId) return e
          return { ...e, parent: { id: entry.id, path: paths.get(e.parent.path.join('/')) ?? e.parent.path } }
        }),
        links,
        selection: s.selection?.id !== oldId ? s.selection : selection && { id: entry.id, path: selection },
      }
    }),
  setHidden: (id, hidden) =>
    set((s) => {
      const ids = new Set([id])
      for (let grew = true; grew; ) {
        grew = false
        for (const e of s.entries) if (e.parent && ids.has(e.parent.id) && !ids.has(e.id)) ids.add(e.id), (grew = true)
      }
      return {
        entries: s.entries.map((e) => (e.id === id ? { ...e, hidden, autoFly: false } : e)),
        selection: hidden && s.selection && ids.has(s.selection.id) ? null : s.selection,
      }
    }),
  registerFlyer: (engine, fn) =>
    set((s) => ({ flyers: { ...s.flyers, [engine]: fn ? ((id, path, view) => { userFly.onStart(); return fn(id, path, view) }) as Flyer : undefined } })),
}))


// 開発時（DEV）だけ、E2E が読み込んだ文書の数などを確かめる窓口
registerDebug('kml-store', () => useKmlStore.getState())
