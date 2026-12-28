import { useRef, useState } from 'react'
import { add, canAdd, canClearAll, canClearContents, canCopy, canPaste, canRemove, canSave, clearAll, clearContents, copy, openFiles, openProperties, paste, remove, save, selectedTarget, type AddKind } from '../kml/placeCommands'
import { useClipboard } from '../store/clipboardStore'
import { useKmlStore } from '../store/kmlStore'
import { usePlaceSelection } from '../store/placeSelectionStore'
import AboutDialog from './AboutDialog'
import KmlContextMenu, { type MenuItem } from './KmlContextMenu'
import SettingsDialog from './SettingsDialog'
import './MenuBar.css'

const MENUS = ['KML Earth Pro', 'ファイル', '編集', '追加'] as const
type Menu = (typeof MENUS)[number]

const ADD_ITEMS: [AddKind, string][] = [
  ['folder', 'フォルダ'],
  ['placemark', '目印'],
  ['path', 'パス'],
  ['polygon', 'ポリゴン'],
  ['model', 'モデル'],
  ['photo', '写真オーバーレイ'],
  ['overlay', 'イメージ オーバーレイ'],
  ['tour', 'ツアー'],
]

/** 画面の上のメニュー。「編集」「追加」「保存」は、「場所」で選んでいる項目に対して働く */
export default function MenuBar() {
  const [open, setOpen] = useState<{ menu: Menu; x: number; y: number; keyboard: boolean } | null>(null)
  const [dialog, setDialog] = useState<'about' | 'settings' | null>(null)
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({})
  const bar = useRef<HTMLElement>(null)
  const file = useRef<HTMLInputElement>(null)
  // 開いたあとの変化（選択・クリップボード・読み込み）で、項目の有効・無効を作り直す
  usePlaceSelection((s) => s.selected)
  useKmlStore((s) => s.entries)
  useKmlStore((s) => s.folders)
  useClipboard((s) => s.clip)

  const show = (menu: Menu, keyboard = false) => {
    const r = buttons.current[menu]!.getBoundingClientRect()
    setOpen({ menu, x: r.left, y: r.bottom, keyboard })
  }
  const items = (menu: Menu): MenuItem[] => {
    const t = selectedTarget()
    if (menu === 'KML Earth Pro') {
      return [
        { label: 'KML Earth Pro のバージョン情報', onSelect: () => setDialog('about') },
        { label: '設定...', onSelect: () => setDialog('settings') },
      ]
    }
    if (menu === 'ファイル') {
      return [
        { label: '開く', onSelect: () => file.current?.click() },
        {
          label: '保存',
          disabled: !canSave(t),
          submenu: [
            { label: '名前を付けて場所をKML保存', onSelect: () => save(t!, 'kml') },
            { label: '名前を付けて場所をKMZ保存', onSelect: () => save(t!, 'kmz') },
          ],
        },
      ]
    }
    if (menu === '編集') {
      return [
        { label: 'コピー', disabled: !canCopy(t), onSelect: () => copy(t!) },
        { label: '貼り付け', disabled: !canPaste(t), onSelect: () => paste(t) },
        { label: '削除', danger: true, disabled: !canRemove(t), onSelect: () => remove(t!) },
        { label: '場所全体のクリア', danger: true, disabled: !canClearAll(), onSelect: clearAll },
        { label: 'コンテンツを削除', danger: true, disabled: !canClearContents(t), onSelect: () => clearContents(t!) },
        { label: 'プロパティ', disabled: !t, onSelect: () => openProperties(t!) },
      ]
    }
    return ADD_ITEMS.map(([kind, label]) => ({ label, disabled: !canAdd(t), onSelect: () => add(kind, selectedTarget()) }))
  }
  const side = (from: Menu, dir: -1 | 1) => show(MENUS[(MENUS.indexOf(from) + dir + MENUS.length) % MENUS.length], true)

  return (
    <header className="menubar" role="menubar" aria-label="メニュー" ref={bar}>
      {MENUS.map((menu) => (
        <button
          key={menu}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.menu === menu}
          ref={(el) => {
            buttons.current[menu] = el
          }}
          onClick={(e) => (open?.menu === menu ? setOpen(null) : show(menu, e.detail === 0))}
          onMouseEnter={() => open && open.menu !== menu && show(menu)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              show(menu, true)
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              buttons.current[MENUS[(MENUS.indexOf(menu) + (e.key === 'ArrowLeft' ? -1 : 1) + MENUS.length) % MENUS.length]]?.focus()
            }
          }}
        >
          {menu}
        </button>
      ))}
      <input
        ref={file}
        type="file"
        accept=".kml,.kmz"
        multiple
        hidden
        data-testid="open-file"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) void openFiles(files, selectedTarget())
        }}
      />
      {open && (
        <KmlContextMenu
          key={open.menu}
          x={open.x}
          y={open.y}
          anchor={bar.current}
          autoFocus={open.keyboard}
          onSide={(dir) => side(open.menu, dir)}
          onClose={() => setOpen(null)}
          items={items(open.menu)}
        />
      )}
      {dialog === 'about' && <AboutDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
    </header>
  )
}
