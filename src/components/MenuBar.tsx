import { useRef, useState } from 'react'
import { add, canAdd, canClearAll, canClearContents, canCopy, canPaste, canRemove, canSave, clearAll, clearContents, copy, openFiles, openProperties, paste, remove, save, selectedTarget, type AddKind } from '../kml/placeCommands'
import { useClipboard } from '../store/clipboardStore'
import { useKmlStore } from '../store/kmlStore'
import { usePlaceSelection } from '../store/placeSelectionStore'
import { useSettings } from '../store/settingsStore'
import AboutDialog from './AboutDialog'
import KmlContextMenu, { type MenuItem } from './KmlContextMenu'
import SettingsDialog from './SettingsDialog'
import './MenuBar.css'
import { t } from '../i18n'

const MENUS = ['KML Earth Pro', 'ファイル', '表示', '編集', '追加'] as const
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
    const target = selectedTarget()
    if (menu === 'KML Earth Pro') {
      return [
        { label: t('KML Earth Pro のバージョン情報'), onSelect: () => setDialog('about') },
        { label: t('設定...'), onSelect: () => setDialog('settings') },
      ]
    }
    if (menu === 'ファイル') {
      return [
        { label: t('開く'), onSelect: () => file.current?.click() },
        {
          label: t('保存'),
          disabled: !canSave(target),
          submenu: [
            { label: t('名前を付けて場所をKML保存'), onSelect: () => save(target!, 'kml') },
            { label: t('名前を付けて場所をKMZ保存'), onSelect: () => save(target!, 'kmz') },
          ],
        },
      ]
    }
    if (menu === '表示') {
      const { sidebar, grid, apply } = useSettings.getState()
      return [
        { label: t('サイドバー'), checked: sidebar, onSelect: () => apply({ sidebar: !sidebar }) },
        { label: t('グリッド'), checked: grid, onSelect: () => apply({ grid: !grid }) },
      ]
    }
    if (menu === '編集') {
      return [
        { label: t('コピー'), disabled: !canCopy(target), onSelect: () => copy(target!) },
        { label: t('貼り付け'), disabled: !canPaste(target), onSelect: () => paste(target) },
        { label: t('削除'), danger: true, disabled: !canRemove(target), onSelect: () => remove(target!) },
        { label: t('場所全体のクリア'), danger: true, disabled: !canClearAll(), onSelect: clearAll },
        { label: t('コンテンツを削除'), danger: true, disabled: !canClearContents(target), onSelect: () => clearContents(target!) },
        { label: t('プロパティ'), disabled: !target, onSelect: () => openProperties(target!) },
      ]
    }
    return ADD_ITEMS.map(([kind, label]) => ({ label: t(label), disabled: !canAdd(target), onSelect: () => add(kind, selectedTarget()) }))
  }
  const side = (from: Menu, dir: -1 | 1) => show(MENUS[(MENUS.indexOf(from) + dir + MENUS.length) % MENUS.length], true)

  return (
    <header className="menubar" role="menubar" aria-label={t('メニュー')} ref={bar}>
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
          {t(menu)}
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
