import type { KeyboardEvent } from 'react'
import { cellKey, toCsv } from '../kml/data-edit'
import './ExtendedDataPanel.css'
import type { DataTableState } from './useDataTable'
import { t } from '../i18n'

/** 画面に出す行の上限（CSV には全部を書く） */
const MAX_ROWS = 500

/** Enter は、OK（送信）ではなく、下のセルへ移る */
function onEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return
  e.preventDefault()
  if (e.nativeEvent.isComposing) return
  const cell = e.currentTarget.closest('td')!
  const below = cell.parentElement!.nextElementSibling?.children[cell.cellIndex]
  below?.querySelector('input')?.focus()
}

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'attributes'}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * 「拡張データ」タブ: ExtendedData の表。セルの値を直接編集でき、OK で反映する。
 * 1 つの地物は「項目・値」の縦の表、フォルダ・文書は 1 地物 1 行の属性テーブル
 */
export default function ExtendedDataPanel({ data, readOnly, fileName }: { data: DataTableState; readOnly?: boolean; fileName: string }) {
  const { table, edits, setCell } = data
  if (!table) return null
  const { columns, rows, multiple } = table
  const input = (row: (typeof rows)[number], column: (typeof columns)[number]) => (
    <input
      type="text"
      aria-label={multiple ? t('{0} の {1}', row.name || t('(名称なし)'), column.label) : column.label}
      value={edits.get(cellKey(row.path, column.id))?.value ?? row.cells.get(column.id)?.value ?? ''}
      readOnly={readOnly || row.cells.get(column.id)?.structured}
      title={row.cells.get(column.id)?.structured ? t('中に要素を持つ値は、編集できません') : undefined}
      onChange={(e) => setCell(row.path, column, e.target.value)}
      onKeyDown={onEnter}
    />
  )
  return (
    <div className="data-panel">
      <div className="data-grid">
        <table>
          <thead>
            <tr>
              {multiple ? (
                <>
                  <th scope="col">{t('名前')}</th>
                  {columns.map((c) => (
                    <th scope="col" key={c.id} title={c.header}>{c.label}</th>
                  ))}
                </>
              ) : (
                <>
                  <th scope="col">{t('項目')}</th>
                  <th scope="col">{t('値')}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {multiple
              ? rows.slice(0, MAX_ROWS).map((r) => (
                  <tr key={r.path.join('/')}>
                    <th scope="row">{r.name || t('(名称なし)')}</th>
                    {columns.map((c) => (
                      <td key={c.id}>{input(r, c)}</td>
                    ))}
                  </tr>
                ))
              : columns.map((c) => (
                  <tr key={c.id}>
                    <th scope="row" title={c.header}>{c.label}</th>
                    <td>{input(rows[0], c)}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {multiple && rows.length > MAX_ROWS && <p className="data-note">{t('{0} 行のうち、先頭の {1} 行を表示しています（CSV には全部を書き出します）', rows.length, MAX_ROWS)}</p>}
      <button type="button" className="data-download" onClick={() => download(fileName, toCsv(table, edits))}>
        {t('CSVでダウンロード')}
      </button>
    </div>
  )
}
