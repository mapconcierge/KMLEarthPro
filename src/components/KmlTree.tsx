import { useEffect, useMemo, useRef, useState } from 'react'
import { useEngineStore } from '../store/engineStore'
import { linkKey, useKmlStore } from '../store/kmlStore'
import { useClipboard } from '../store/clipboardStore'
import { TREE_DRAG_MIME, useTreeDrag } from '../store/treeDragStore'
import { isDropAllowed } from '../kml/doc-edit'
import { addSubmenu, copy, openProperties, paste, remove, save, type PlaceTarget } from '../kml/placeCommands'
import { moveFeatureAction } from '../kml/entry-actions'
import { featureAtPath, resolveFlyView, type FeaturePath } from '../kml/target'
import { childrenOf, type Feature, type KmlDocument } from '../kml/types'
import { useKmlTourStore } from '../store/kmlTourStore'
import KmlContextMenu from './KmlContextMenu'
import './KmlTree.css'
import { t } from '../i18n'

/** 1 フォルダで一度に描画する子の上限（数千件の Placemark でサイドバーが重くなるのを防ぐ） */
const MAX_CHILDREN_RENDERED = 200

interface Props {
  /** 文書の ID。地図クリックの選択（kmlStore.selection）と突き合わせる */
  entryId: string
  doc: KmlDocument
  /** null のときは飛べない（エンジン未初期化など） */
  onFly: ((path: FeaturePath) => void) | null
  /** 項目の右クリック（画面座標）。ツリーの根が受けてメニューを出す */
  onContext?: (path: FeaturePath, x: number, y: number) => void
}


/**
 * ツリーの行のドラッグ・アンド・ドロップ（地物を、同じレイヤーの別の場所、または別のレイヤーへ移す）。
 * 行の上下の位置で、手前・後ろ・（フォルダなら）中へ。NetworkLink の先（読み取り専用の派生ツリー）は、動かす側にも動かされる側にもならない
 */
function useRowDnd(entryId: string, doc: KmlDocument, path: FeaturePath, isFolder: boolean, openFolder: () => void) {
  const readOnly = useKmlStore((s) => {
    const e = s.entries.find((x) => x.id === entryId)
    return !!(e?.parent || e?.original)
  })
  const key = path.join('/')
  const over = useTreeDrag((s) => (s.over && s.over.entryId === entryId && s.over.path.join('/') === key ? s.over.pos : null))
  const dragging = useTreeDrag((s) => !!s.drag && s.drag.entryId === entryId && s.drag.path.join('/') === key)
  if (readOnly) return { props: {}, cls: '' }
  /** ドロップ先（入れ先のフォルダと位置）。許されない先は null */
  const target = (pos: 'before' | 'after' | 'into') => {
    const drag = useTreeDrag.getState().drag
    if (!drag || (pos === 'into' && !isFolder)) return null
    const folderPath = pos === 'into' ? path : path.slice(0, -1)
    const index = pos === 'into' ? null : path[path.length - 1] + (pos === 'after' ? 1 : 0)
    // 同じレイヤーの中の移動は、自分自身・子孫の中へは入れない（別のレイヤーへは、移動元が NetworkLink の先でなければ可）
    if (drag.entryId === entryId && !isDropAllowed(doc, drag.path, folderPath)) return null
    return { drag, folderPath, index }
  }
  const posOf = (e: React.DragEvent): 'before' | 'after' | 'into' => {
    const r = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - r.top) / Math.max(r.height, 1)
    if (isFolder) return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
    return y < 0.5 ? 'before' : 'after'
  }
  const props = {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation()
      useTreeDrag.getState().setDrag({ entryId, path })
      e.dataTransfer.setData(TREE_DRAG_MIME, key)
      e.dataTransfer.effectAllowed = 'move'
    },
    onDragEnd: () => useTreeDrag.getState().setDrag(null),
    onDragOver: (e: React.DragEvent) => {
      if (!useTreeDrag.getState().drag) return
      const pos = posOf(e)
      if (!target(pos)) {
        useTreeDrag.getState().setOver(null)
        return
      }
      e.preventDefault()
      e.stopPropagation()
      useTreeDrag.getState().setOver({ entryId, path, pos })
    },
    onDrop: (e: React.DragEvent) => {
      const t = target(posOf(e))
      useTreeDrag.getState().setDrag(null)
      if (!t) return
      e.preventDefault()
      e.stopPropagation()
      if (moveFeatureAction(t.drag, { entryId, folderPath: t.folderPath, index: t.index }) && t.folderPath.length > 0 && t.folderPath.join('/') === key) openFolder()
    },
  }
  return { props, cls: `${dragging ? ' dragging' : ''}${over ? ` drop-${over}` : ''}` }
}

/** KML のフォルダ/Placemark の木。Placemark（やフォルダ）を選ぶとその位置へ飛ぶ */
export default function KmlTree({ entryId, doc, onFly }: Props) {
  const entry = useKmlStore((s) => s.entries.find((e) => e.id === entryId))
  // NetworkLink で取得した文書（派生エントリ）の中は、取得し直すと元に戻るので編集できない
  const readOnly = !!entry?.parent
  const clip = useClipboard((s) => s.clip)
  const [menu, setMenu] = useState<{ x: number; y: number; path: FeaturePath } | null>(null)
  const menuFeature = menu ? featureAtPath(doc, menu.path) : undefined
  const menuTarget: PlaceTarget | null = menu && menuFeature && entry ? { kind: 'item', entry: { ...entry, doc }, path: menu.path, feature: menuFeature } : null
  const sel = useKmlStore((s) => s.selection)
  const selected = sel?.id === entryId ? sel.path.join('/') : null
  const setSelected = (key: string) =>
    useKmlStore.getState().select({ id: entryId, path: key === '' ? [] : key.split('/').map(Number) })
  const root = doc.root
  return (
    <ul className="kml-tree">
      <Children entryId={entryId} doc={doc} parent={root} path={[]} selected={selected} setSelected={setSelected} onFly={onFly} onContext={(path, x, y) => setMenu({ x, y, path })} />
      {menu && menuTarget && menuFeature && (
        <KmlContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menuFeature.kind === 'Folder' || menuFeature.kind === 'Document' ? [{ label: t('追加'), disabled: readOnly, submenu: addSubmenu(menuTarget) }] : []),
            { label: t('コピー'), onSelect: () => copy(menuTarget) },
            { label: t('貼り付け'), disabled: readOnly || !clip, onSelect: () => paste(menuTarget) },
            { label: t('削除'), danger: true, disabled: readOnly, onSelect: () => remove(menuTarget) },
            { label: t('場所をKML保存...'), onSelect: () => save(menuTarget, 'kml') },
            { label: t('場所をKMZ保存...'), onSelect: () => save(menuTarget, 'kmz') },
            { label: t('プロパティ/情報を取得'), onSelect: () => openProperties(menuTarget) },
          ]}
        />
      )}
    </ul>
  )
}

interface ChildrenProps extends Props {
  parent: Feature
  path: FeaturePath
  selected: string | null
  setSelected: (key: string) => void
}

function Children({ entryId, doc, parent, path, selected, setSelected, onFly, onContext }: ChildrenProps) {
  const all = childrenOf(parent)
  const shown = all.slice(0, MAX_CHILDREN_RENDERED)
  const rest = all.length - shown.length
  return (
    <>
      {shown.map((f, i) => (
        <Node key={i} entryId={entryId} doc={doc} feature={f} path={[...path, i]} selected={selected} setSelected={setSelected} onFly={onFly} onContext={onContext} />
      ))}
      {rest > 0 && <li className="kml-tree-more">{t('ほか {0} 件（省略）', rest)}</li>}
    </>
  )
}

interface NodeProps extends Props {
  feature: Feature
  path: FeaturePath
  selected: string | null
  setSelected: (key: string) => void
}

function Node({ entryId, doc, feature, path, selected, setSelected, onFly, onContext }: NodeProps) {
  const [open, setOpen] = useState((feature.kind === 'Folder' || feature.kind === 'Document') && feature.open)
  const key = path.join('/')
  const ref = useRef<HTMLLIElement>(null)
  // 選択が自分の子孫なら開き、自分なら見える位置へスクロールする（地図クリックで選ばれたとき用）
  useEffect(() => {
    if (selected === null) return
    if (selected.startsWith(key + '/')) setOpen(true)
    else if (selected === key) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, key])
  const label = feature.name?.trim() || (feature.kind === 'Placemark' ? t('(名称なし)') : feature.kind === 'NetworkLink' ? t('(ネットワークリンク)') : feature.kind === 'GroundOverlay' ? t('(地図画像)') : feature.kind === 'ScreenOverlay' ? t('(画面オーバーレイ)') : feature.kind === 'PhotoOverlay' ? t('(写真)') : feature.kind === 'Tour' ? t('(ツアー)') : t('(フォルダ)'))
  // 視点もジオメトリも無いフィーチャは飛べない
  const canFly = useMemo(() => resolveFlyView(doc, path) !== undefined, [doc, path])
  const fly = () => {
    setSelected(key)
    if (canFly) onFly?.(path)
  }
  const ctx = onContext
    ? (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setSelected(key)
        onContext(path, e.clientX, e.clientY)
      }
    : undefined
  const isFolder = feature.kind === 'Folder' || feature.kind === 'Document'
  const dnd = useRowDnd(entryId, doc, path, isFolder, () => setOpen(true))
  const cls = `kml-tree-label ${selected === key ? 'selected' : ''} ${feature.visibility ? '' : 'hidden'}`

  if (feature.kind === 'Tour') {
    const playable = !!onFly && feature.items.length > 0
    return (
      <li className={`kml-tree-item${dnd.cls}`} ref={ref} onContextMenu={ctx} {...dnd.props}>
        <button
          className={cls}
          aria-disabled={!playable}
          title={t('{0}（クリックで再生）', label)}
          onClick={() => {
            if (!playable) return
            setSelected(key)
            void useKmlTourStore.getState().play(entryId, path)
          }}
        >
          <span className="kml-tree-icon">▷</span>
          {label}
        </button>
      </li>
    )
  }
  if (feature.kind === 'NetworkLink') {
    return <LinkNode entryId={entryId} path={path} label={label} cls={cls} canFly={canFly && !!onFly} fly={fly} liRef={ref} setParentOpen={setOpen} onContextMenu={ctx} dnd={dnd} />
  }
  if (feature.kind === 'Placemark' || feature.kind === 'GroundOverlay' || feature.kind === 'ScreenOverlay' || feature.kind === 'PhotoOverlay') {
    return (
      <li className={`kml-tree-item${dnd.cls}`} ref={ref} onContextMenu={ctx} {...dnd.props}>
        <button className={cls} aria-disabled={!canFly || !onFly} onClick={fly} title={label}>
          <span className="kml-tree-icon">{feature.kind === 'GroundOverlay' ? '▨' : feature.kind === 'ScreenOverlay' ? '▭' : feature.kind === 'PhotoOverlay' ? '▣' : feature.kind === 'Placemark' && feature.geometry?.type === 'Model' ? '⬢' : '●'}</span>
          {label}
        </button>
      </li>
    )
  }
  return (
    <li className="kml-tree-item">
      <div className={`kml-tree-folder${dnd.cls}`} onContextMenu={ctx} {...dnd.props}>
        <button
          className="kml-tree-caret"
          aria-label={open ? t('閉じる') : t('開く')}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '▾' : '▸'}
        </button>
        <button className={cls} aria-disabled={!canFly || !onFly} onClick={fly} title={label}>
          {label}
          <span className="kml-tree-count">{childrenOf(feature).length}</span>
        </button>
      </div>
      {open && (
        <ul className="kml-tree kml-tree-nested">
          <Children entryId={entryId} doc={doc} parent={feature} path={path} selected={selected} setSelected={setSelected} onFly={onFly} onContext={onContext} />
        </ul>
      )}
    </li>
  )
}

interface LinkNodeProps {
  entryId: string
  path: FeaturePath
  label: string
  cls: string
  canFly: boolean
  fly: () => void
  liRef: React.RefObject<HTMLLIElement | null>
  setParentOpen: (open: boolean) => void
  onContextMenu?: (e: React.MouseEvent) => void
  dnd?: { props: React.HTMLAttributes<HTMLElement>; cls: string }
}

/** NetworkLink の行。取得状態を出し、取得できた文書は子ツリーとして開ける */
function LinkNode({ entryId, path, label, cls, canFly, fly, liRef, onContextMenu, dnd }: LinkNodeProps) {
  const state = useKmlStore((s) => s.links[linkKey(entryId, path)])
  const derived = useKmlStore((s) => (state?.derivedId ? s.entries.find((e) => e.id === state.derivedId) : undefined))
  const sel = useKmlStore((s) => s.selection)
  const engine = useEngineStore((s) => s.engine)
  const flyer = useKmlStore((s) => s.flyers[engine])
  const [open, setOpen] = useState(false)
  // 取得した文書の中が選ばれたら（地図クリックなど）開く
  useEffect(() => {
    if (derived && sel?.id === derived.id) setOpen(true)
  }, [sel, derived])
  const status =
    !state ? '' : state.status === 'loading' ? t('読み込み中…') : state.status === 'error' ? t('エラー') : state.status === 'inactive' ? t('リージョン外') : ''
  return (
    <li className="kml-tree-item" ref={liRef}>
      <div className={`kml-tree-folder${dnd?.cls ?? ''}`} onContextMenu={onContextMenu} {...dnd?.props}>
        <button
          className="kml-tree-caret"
          aria-label={open ? t('閉じる') : t('開く')}
          aria-expanded={open}
          disabled={!derived?.doc}
          onClick={() => setOpen(!open)}
        >
          {derived?.doc ? (open ? '▾' : '▸') : ''}
        </button>
        <button className={cls} aria-disabled={!canFly} onClick={fly} title={state?.message ?? label}>
          <span className="kml-tree-icon">⛓</span>
          {label}
          {status && <span className={`kml-tree-linkstate ${state?.status}`}>{status}</span>}
        </button>
      </div>
      {state?.status === 'error' && state.message && <div className="kml-tree-linkmsg">{state.message}</div>}
      {open && derived?.doc && (
        <div className="kml-tree-nested">
          <KmlTree entryId={derived.id} doc={derived.doc} onFly={flyer ? (p) => flyer(derived.id, p) : null} />
        </div>
      )}
    </li>
  )
}
