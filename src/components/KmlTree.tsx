import { useEffect, useMemo, useRef, useState } from 'react'
import { useEngineStore } from '../store/engineStore'
import { linkKey, useKmlStore } from '../store/kmlStore'
import { descendantCount, extractFeature, removeFeatureAt, renameFeatureAt } from '../kml/doc-edit'
import { addKmlFolder, editEntryDoc } from '../kml/entry-actions'
import { saveFeature } from '../kml/save'
import { featureAtPath, resolveFlyView, type FeaturePath } from '../kml/target'
import { childrenOf, type Feature, type KmlDocument } from '../kml/types'
import FeaturePropertiesDialog from './FeaturePropertiesDialog'
import KmlContextMenu from './KmlContextMenu'
import './KmlTree.css'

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

/** KML のフォルダ/Placemark の木。Placemark（やフォルダ）を選ぶとその位置へ飛ぶ */
export default function KmlTree({ entryId, doc, onFly }: Props) {
  const entry = useKmlStore((s) => s.entries.find((e) => e.id === entryId))
  // NetworkLink で取得した文書（派生エントリ）の中は、取得し直すと元に戻るので編集できない
  const readOnly = !!entry?.parent
  const [menu, setMenu] = useState<{ x: number; y: number; path: FeaturePath } | null>(null)
  const [propsPath, setPropsPath] = useState<FeaturePath | null>(null)
  const menuFeature = menu ? featureAtPath(doc, menu.path) : undefined
  const propsFeature = propsPath ? featureAtPath(doc, propsPath) : undefined
  const label = (f: Feature) => f.name?.trim() || '(名称なし)'
  const remove = (path: FeaturePath, f: Feature) => {
    if (!entry) return
    const n = descendantCount(f)
    const msg = n > 0 ? `「${label(f)}」と、中の ${n} 件を削除しますか？` : `「${label(f)}」を削除しますか？`
    if (!window.confirm(`${msg}\n（読み込んだ内容から外れます。元のファイルは変わりません）`)) return
    const next = removeFeatureAt(doc, path)
    if (next) editEntryDoc(entry, next)
  }
  const save = (path: FeaturePath, format: 'kml' | 'kmz') => {
    const part = entry && extractFeature(doc, path)
    if (entry && part) saveFeature(entry, part, format)
  }
  const sel = useKmlStore((s) => s.selection)
  const selected = sel?.id === entryId ? sel.path.join('/') : null
  const setSelected = (key: string) =>
    useKmlStore.getState().select({ id: entryId, path: key === '' ? [] : key.split('/').map(Number) })
  const root = doc.root
  return (
    <ul className="kml-tree">
      <Children entryId={entryId} doc={doc} parent={root} path={[]} selected={selected} setSelected={setSelected} onFly={onFly} onContext={(path, x, y) => setMenu({ x, y, path })} />
      {menu && menuFeature && (
        <KmlContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menuFeature.kind === 'Folder' || menuFeature.kind === 'Document'
              ? [
                  {
                    label: '追加',
                    disabled: readOnly,
                    submenu: [
                      {
                        label: 'フォルダを作成',
                        onSelect: () => {
                          const name = window.prompt('フォルダ名', '新しいフォルダ')
                          if (name !== null && entry) addKmlFolder(entry, menu.path, name)
                        },
                      },
                    ],
                  },
                ]
              : []),
            { label: '削除', danger: true, disabled: readOnly, onSelect: () => remove(menu.path, menuFeature) },
            { label: '場所をKML保存...', onSelect: () => save(menu.path, 'kml') },
            { label: '場所をKMZ保存...', onSelect: () => save(menu.path, 'kmz') },
            { label: 'プロパティ/情報を取得', onSelect: () => setPropsPath(menu.path) },
          ]}
        />
      )}
      {propsPath && propsFeature && (
        <FeaturePropertiesDialog
          key={propsPath.join('/')}
          feature={propsFeature}
          readOnly={readOnly}
          onClose={() => setPropsPath(null)}
          onApply={(props) => {
            const next = renameFeatureAt(doc, propsPath, props)
            if (next && entry) editEntryDoc(entry, next)
            setPropsPath(null)
          }}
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
      {rest > 0 && <li className="kml-tree-more">ほか {rest} 件（省略）</li>}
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
  const [open, setOpen] = useState(feature.kind !== 'Placemark' && feature.kind !== 'NetworkLink' && feature.kind !== 'GroundOverlay' && feature.kind !== 'ScreenOverlay' && feature.open)
  const key = path.join('/')
  const ref = useRef<HTMLLIElement>(null)
  // 選択が自分の子孫なら開き、自分なら見える位置へスクロールする（地図クリックで選ばれたとき用）
  useEffect(() => {
    if (selected === null) return
    if (selected.startsWith(key + '/')) setOpen(true)
    else if (selected === key) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, key])
  const label = feature.name?.trim() || (feature.kind === 'Placemark' ? '(名称なし)' : feature.kind === 'NetworkLink' ? '(ネットワークリンク)' : feature.kind === 'GroundOverlay' ? '(地図画像)' : feature.kind === 'ScreenOverlay' ? '(画面オーバーレイ)' : '(フォルダ)')
  // 視点もジオメトリも無いフィーチャは飛べない
  const canFly = useMemo(() => resolveFlyView(doc, path) !== undefined, [doc, path])
  const fly = () => {
    setSelected(key)
    onFly?.(path)
  }
  const ctx = onContext
    ? (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        onContext(path, e.clientX, e.clientY)
      }
    : undefined
  const cls = `kml-tree-label ${selected === key ? 'selected' : ''} ${feature.visibility ? '' : 'hidden'}`

  if (feature.kind === 'NetworkLink') {
    return <LinkNode entryId={entryId} path={path} label={label} cls={cls} canFly={canFly && !!onFly} fly={fly} liRef={ref} setParentOpen={setOpen} onContextMenu={ctx} />
  }
  if (feature.kind === 'Placemark' || feature.kind === 'GroundOverlay' || feature.kind === 'ScreenOverlay') {
    return (
      <li className="kml-tree-item" ref={ref} onContextMenu={ctx}>
        <button className={cls} aria-disabled={!canFly || !onFly} onClick={canFly && onFly ? fly : undefined} title={label}>
          <span className="kml-tree-icon">{feature.kind === 'GroundOverlay' ? '▨' : feature.kind === 'ScreenOverlay' ? '▭' : '●'}</span>
          {label}
        </button>
      </li>
    )
  }
  return (
    <li className="kml-tree-item">
      <div className="kml-tree-folder" onContextMenu={ctx}>
        <button
          className="kml-tree-caret"
          aria-label={open ? '閉じる' : '開く'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '▾' : '▸'}
        </button>
        <button className={cls} aria-disabled={!canFly || !onFly} onClick={canFly && onFly ? fly : undefined} title={label}>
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
}

/** NetworkLink の行。取得状態を出し、取得できた文書は子ツリーとして開ける */
function LinkNode({ entryId, path, label, cls, canFly, fly, liRef, onContextMenu }: LinkNodeProps) {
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
    !state ? '' : state.status === 'loading' ? '読み込み中…' : state.status === 'error' ? 'エラー' : state.status === 'inactive' ? 'リージョン外' : ''
  return (
    <li className="kml-tree-item" ref={liRef}>
      <div className="kml-tree-folder" onContextMenu={onContextMenu}>
        <button
          className="kml-tree-caret"
          aria-label={open ? '閉じる' : '開く'}
          aria-expanded={open}
          disabled={!derived?.doc}
          onClick={() => setOpen(!open)}
        >
          {derived?.doc ? (open ? '▾' : '▸') : ''}
        </button>
        <button className={cls} aria-disabled={!canFly} onClick={canFly ? fly : undefined} title={state?.message ?? label}>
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
