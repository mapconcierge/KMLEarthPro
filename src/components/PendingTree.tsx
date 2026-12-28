import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { moveFeatureToPanelFolder } from '../kml/entry-actions'
import { countLayers } from '../kml/merge'
import { addSubmenu, canClearContents, canCopy, clearContents, copy, folderName as nameOf, openProperties, paste, remove, save } from '../kml/placeCommands'
import { folderOf, PENDING_ID, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { useClipboard } from '../store/clipboardStore'
import { usePlaceSelection } from '../store/placeSelectionStore'
import { useTreeDrag } from '../store/treeDragStore'
import KmlContextMenu from './KmlContextMenu'
import { t } from '../i18n'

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
  const closed = usePlaceSelection((s) => s.closed)
  const setFolderOpen = usePlaceSelection((s) => s.setFolderOpen)
  const selected = usePlaceSelection((s) => (s.selected?.kind === 'folder' ? s.selected.id : null))
  const isOpen = (id: string) => !closed[id]
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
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
    if (roots.length > 0 && usePlaceSelection.getState().closed[PENDING_ID]) setFolderOpen(PENDING_ID, true)
  }, [roots.length, setFolderOpen])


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
            usePlaceSelection.getState().selectFolder(id)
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
              if (moveFeatureToPanelFolder(feature, id)) setFolderOpen(id, true)
              return
            }
            if (!dragId.current) return
            ev.preventDefault()
            dropOn({ kind: 'folder', id })
          }}
        >
          <button
            className={`folder-header${selected === id ? ' selected' : ''}`}
            onClick={() => {
              usePlaceSelection.getState().selectFolder(id)
              setFolderOpen(id, !open)
            }}
            aria-expanded={open}
          >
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
              <p className="placeholder-text">{t('KML/KMZ ファイルを地図へドロップして開く')}</p>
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
          items={(() => {
            const target = { kind: 'folder' as const, id: menu.id }
            return [
              { label: t('追加'), submenu: addSubmenu(target) },
              { label: t('コピー'), disabled: !canCopy(target), onSelect: () => copy(target) },
              { label: t('貼り付け'), disabled: !clip, onSelect: () => paste(target) },
              ...(menu.id === PENDING_ID ? [] : [{ label: t('削除'), danger: true, onSelect: () => remove(target) }]),
              { label: t('場所をKML保存...'), onSelect: () => save(target, 'kml') },
              { label: t('場所をKMZ保存...'), onSelect: () => save(target, 'kmz') },
              ...(menu.id === PENDING_ID
                ? [{ label: t('保留フォルダ内をクリア'), danger: true, onSelect: () => (canClearContents(target) ? clearContents(target) : window.alert(t('保留フォルダ内に、レイヤーはありません'))) }]
                : []),
              { label: t('プロパティ/情報を取得'), onSelect: () => openProperties(target) },
            ]
          })()}
        />
      )}
    </>
  )
}
