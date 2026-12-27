import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { clipFromPanelFolder } from '../kml/clipboard'
import { clearFolderLayers, deleteFolder, moveFeatureToPanelFolder, pasteIntoPanelFolder, startOverlayDraft, startPathDraft, startModelDraft, startPhotoDraft, startPlacemarkDraft, startTourDraft } from '../kml/entry-actions'
import { buildMergeTree, countLayers, mergeLayers, PENDING_NAME } from '../kml/merge'
import { fileStamp, saveMerged } from '../kml/save'
import { folderOf, PENDING_ID, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { copyToClipboard, useClipboard } from '../store/clipboardStore'
import { useTreeDrag } from '../store/treeDragStore'
import FolderPropertiesDialog from './FolderPropertiesDialog'
import KmlContextMenu from './KmlContextMenu'

/** レイヤーのドラッグで使う MIME（地図へのファイルのドロップと干渉しない独自の型） */
const DRAG_MIME = 'application/x-kmlearthpro-entry'

interface Props {
  /** レイヤー 1 行の描画（li）。ドラッグの属性（liProps）を li に渡すこと */
  renderEntry: (e: KmlEntry, liProps: HTMLAttributes<HTMLLIElement>) => ReactNode
}

type Over = { kind: 'entry'; id: string; pos: 'before' | 'after' } | { kind: 'folder'; id: string } | null

/**
 * 「保留」フォルダと、その下に作ったフォルダ（再帰）。ドロップで読み込んだ KML/KMZ はここに並ぶ。
 * フォルダは右クリックでメニュー（追加・削除・保存・プロパティ）、レイヤーはドラッグで別のフォルダ・位置へ動かせる
 */
export default function PendingTree({ renderEntry }: Props) {
  const entries = useKmlStore((s) => s.entries)
  const folders = useKmlStore((s) => s.folders)
  const roots = entries.filter((e) => !e.parent)
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const isOpen = (id: string) => !closed[id]
  const toggle = (id: string) => setClosed((c) => ({ ...c, [id]: !c[id] }))
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [propsId, setPropsId] = useState<string | null>(null)
  const [over, setOver] = useState<Over>(null)
  const dragId = useRef<string | null>(null)
  const clip = useClipboard((s) => s.clip)
  // KML の中の地物のドラッグが終わったら、フォルダの強調を消す
  const featureDrag = useTreeDrag((s) => s.drag)
  useEffect(() => {
    if (!featureDrag && !dragId.current) setOver(null)
  }, [featureDrag])

  // 読み込みが増えたら「保留」を開く
  useEffect(() => {
    if (roots.length > 0) setClosed((c) => (c[PENDING_ID] ? { ...c, [PENDING_ID]: false } : c))
  }, [roots.length])

  const nameOf = (id: string) => (id === PENDING_ID ? PENDING_NAME : folders.find((f) => f.id === id)?.name ?? '')

  const createFolder = (parentId: string) => {
    const name = window.prompt('フォルダ名', '新しいフォルダ')
    if (name === null) return
    useKmlStore.getState().addFolder(parentId, name.trim() || '新しいフォルダ')
    setClosed((c) => ({ ...c, [parentId]: false }))
  }
  const removeFolder = (id: string) => {
    const n = countLayers(id, entries, folders)
    const msg = n > 0 ? `「${nameOf(id)}」と、中の ${n} 件のレイヤーを削除しますか？` : `「${nameOf(id)}」を削除しますか？`
    if (window.confirm(`${msg}\n（読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）`)) deleteFolder(id)
  }
  const clearPending = () => {
    const n = countLayers(PENDING_ID, entries, folders)
    if (n === 0) {
      window.alert('保留フォルダ内に、レイヤーはありません')
      return
    }
    if (window.confirm(`保留フォルダ内の ${n} 件のレイヤー（作ったフォルダの中も含む）をすべて削除しますか？\n（フォルダは残ります。読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）`)) clearFolderLayers(PENDING_ID)
  }
  const saveFolder = (id: string, format: 'kml' | 'kmz') => {
    const tree = buildMergeTree(id, nameOf(id), entries, folders)
    if (countLayers(id, entries, folders) === 0) {
      window.alert('このフォルダには、保存できるレイヤーがありません')
      return
    }
    // 「保留」は、保存のたびに別のファイルになるよう、保存時の年月日時分秒を接尾語にする（保留_20261206T173045.kml）
    const fileName = id === PENDING_ID ? `${nameOf(id)}_${fileStamp()}` : nameOf(id)
    saveMerged(fileName, mergeLayers(tree), format)
  }

  const dropOn = (target: Over) => {
    const id = dragId.current
    dragId.current = null
    setOver(null)
    if (!id || !target) return
    const { moveEntry, entries: all } = useKmlStore.getState()
    if (target.kind === 'folder') return moveEntry(id, target.id, null)
    const t = all.find((e) => e.id === target.id)
    if (!t) return
    const folder = folderOf(t)
    let before: string | null = t.id
    if (target.pos === 'after') {
      const siblings = all.filter((e) => !e.parent && folderOf(e) === folder)
      before = siblings[siblings.findIndex((e) => e.id === t.id) + 1]?.id ?? null
    }
    moveEntry(id, folder, before)
  }

  const liProps = (e: KmlEntry): HTMLAttributes<HTMLLIElement> => ({
    draggable: true,
    onDragStart: (ev) => {
      dragId.current = e.id
      ev.dataTransfer.setData(DRAG_MIME, e.id)
      ev.dataTransfer.effectAllowed = 'move'
    },
    onDragEnd: () => {
      dragId.current = null
      setOver(null)
    },
    onDragOver: (ev) => {
      if (!dragId.current) return
      ev.preventDefault()
      ev.stopPropagation()
      const row = (ev.currentTarget.firstElementChild ?? ev.currentTarget).getBoundingClientRect()
      const pos = ev.clientY < row.top + row.height / 2 ? 'before' : 'after'
      setOver((o) => (o?.kind === 'entry' && o.id === e.id && o.pos === pos ? o : { kind: 'entry', id: e.id, pos }))
    },
    onDrop: (ev) => {
      if (!dragId.current) return
      ev.preventDefault()
      ev.stopPropagation()
      dropOn(over?.kind === 'entry' && over.id === e.id ? over : { kind: 'entry', id: e.id, pos: 'before' })
    },
    className: `kml-entry${dragId.current === e.id ? ' dragging' : ''}${over?.kind === 'entry' && over.id === e.id ? ` drop-${over.pos}` : ''}`,
  })

  // コンポーネントにはしない（描画のたびに作り直されて、ドラッグ中の要素が壊れるため）。ただの描画関数
  const renderFolder = (id: string, depth: number): ReactNode => {
    const subfolders = folders.filter((f) => f.parentId === id)
    const layers = roots.filter((e) => folderOf(e) === id)
    const total = countLayers(id, entries, folders)
    const open = isOpen(id)
    return (
      <div>
        <div
          className={`folder${over?.kind === 'folder' && over.id === id ? ' drop-into' : ''}`}
          onContextMenu={(ev) => {
            ev.preventDefault()
            setMenu({ x: ev.clientX, y: ev.clientY, id })
          }}
          onDragOver={(ev) => {
            // レイヤーのドラッグ、または KML の中の地物のドラッグ（フォルダの中に、新しいレイヤーとして置く）
            if (!dragId.current && !useTreeDrag.getState().drag) return
            ev.preventDefault()
            setOver((o) => (o?.kind === 'folder' && o.id === id ? o : { kind: 'folder', id }))
          }}
          onDrop={(ev) => {
            const feature = useTreeDrag.getState().drag
            if (feature && !dragId.current) {
              ev.preventDefault()
              useTreeDrag.getState().setDrag(null)
              setOver(null)
              if (moveFeatureToPanelFolder(feature, id)) setClosed((c) => ({ ...c, [id]: false }))
              return
            }
            if (!dragId.current) return
            ev.preventDefault()
            dropOn({ kind: 'folder', id })
          }}
        >
          <button className="folder-header" onClick={() => toggle(id)} aria-expanded={open}>
            <span className="folder-caret">{open ? '▾' : '▸'}</span>
            {nameOf(id)}
            {total > 0 && <span className="folder-count">{total}</span>}
          </button>
        </div>
        {open && (
          <div className="subfolder">
            {subfolders.map((f) => (
              <div key={f.id}>{renderFolder(f.id, depth + 1)}</div>
            ))}
            {layers.length > 0 && <ul className="kml-list">{layers.map((e) => renderEntry(e, liProps(e)))}</ul>}
            {id === PENDING_ID && layers.length === 0 && subfolders.length === 0 && (
              <p className="placeholder-text">KML/KMZ ファイルを地図へドロップして開く</p>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {renderFolder(PENDING_ID, 0)}
      {menu && (
        <KmlContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: '追加',
              submenu: [
                { label: 'フォルダを作成', onSelect: () => createFolder(menu.id) },
                { label: '目印', onSelect: () => void startPlacemarkDraft({ kind: 'panel', folderId: menu.id }) },
                { label: 'パス', onSelect: () => startPathDraft({ kind: 'panel', folderId: menu.id }) },
                { label: 'ポリゴン', onSelect: () => startPathDraft({ kind: 'panel', folderId: menu.id }, 'polygon') },
                { label: 'イメージ オーバーレイ', onSelect: () => void startOverlayDraft({ kind: 'panel', folderId: menu.id }) },
                { label: 'フォト オーバーレイ', onSelect: () => void startPhotoDraft({ kind: 'panel', folderId: menu.id }) },
                { label: '3Dモデル', onSelect: () => void startModelDraft({ kind: 'panel', folderId: menu.id }) },
                { label: 'ツアー', onSelect: () => startTourDraft({ kind: 'panel', folderId: menu.id }) },
              ],
            },
            { label: 'コピー', disabled: countLayers(menu.id, entries, folders) === 0, onSelect: () => copyToClipboard(clipFromPanelFolder(menu.id, nameOf(menu.id), entries, folders)) },
            {
              label: '貼り付け',
              disabled: !clip,
              onSelect: () => {
                if (pasteIntoPanelFolder(menu.id)) setClosed((c) => ({ ...c, [menu.id]: false }))
              },
            },
            ...(menu.id === PENDING_ID ? [] : [{ label: '削除', danger: true, onSelect: () => removeFolder(menu.id) }]),
            { label: '場所をKML保存...', onSelect: () => saveFolder(menu.id, 'kml') },
            { label: '場所をKMZ保存...', onSelect: () => saveFolder(menu.id, 'kmz') },
            ...(menu.id === PENDING_ID ? [{ label: '保留フォルダ内をクリア', danger: true, onSelect: clearPending }] : []),
            { label: 'プロパティ/情報を取得', onSelect: () => setPropsId(menu.id) },
          ]}
        />
      )}
      {propsId && (
        <FolderPropertiesDialog
          key={propsId}
          name={nameOf(propsId)}
          readOnly={propsId === PENDING_ID}
          layers={countLayers(propsId, entries, folders)}
          subfolders={folders.filter((f) => f.parentId === propsId).length}
          onClose={() => setPropsId(null)}
          onApply={(name) => {
            if (name.trim()) useKmlStore.getState().renameFolder(propsId, name.trim())
            setPropsId(null)
          }}
        />
      )}
    </>
  )
}
