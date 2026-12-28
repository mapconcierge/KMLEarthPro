import { useState, type ReactNode } from 'react'
import ExtendedDataPanel from './ExtendedDataPanel'
import type { DataTableState } from './useDataTable'
import { t } from '../i18n'

/** タブの無いダイアログに、ExtendedData があるときだけ「全般」「拡張データ」のタブを足す */
export default function DataTabs({ data, readOnly, fileName, children }: { data: DataTableState; readOnly?: boolean; fileName: string; children: ReactNode }) {
  const [tab, setTab] = useState<'general' | 'data'>('general')
  if (!data.table) return <>{children}</>
  return (
    <>
      <div className="pm-tabs" role="tablist">
        {([['general', t('全般')], ['data', t('拡張データ')]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'general' ? children : <ExtendedDataPanel data={data} readOnly={readOnly} fileName={fileName} />}
    </>
  )
}
