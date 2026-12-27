import { useEffect, useMemo, useState } from 'react'
import { cellKey, dataTable, type DataColumn, type DataEdit, type DataTable } from '../kml/data-edit'
import type { FeaturePath } from '../kml/target'
import type { KmlDocument } from '../kml/types'

export interface DataTableState {
  table: DataTable | null
  edits: ReadonlyMap<string, DataEdit>
  setCell: (path: FeaturePath, column: DataColumn, value: string) => void
  /** 元の値から変わったセル（OK で反映する） */
  changed: DataEdit[]
}

/**
 * 「拡張データ」タブの状態。対象（scope の文書の path の地物）が変わったら、編集中の値は捨てる。
 * 同じ対象の文書が変わっただけ（表示の切り替えなど）では、捨てない
 */
export function useDataTable(doc: KmlDocument | undefined, path: FeaturePath | undefined, scope?: string): DataTableState {
  const at = path?.join('/')
  const [edits, setEdits] = useState<ReadonlyMap<string, DataEdit>>(new Map())
  // path は毎回新しい配列なので、文字列で比べる
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const table = useMemo(() => (doc && path ? dataTable(doc, path) : null), [doc, at])
  useEffect(() => setEdits(new Map()), [scope, at])
  const setCell = (p: FeaturePath, column: DataColumn, value: string) => setEdits((m) => new Map(m).set(cellKey(p, column.id), { path: p, column, value }))
  const original = new Map(table?.rows.flatMap((r) => [...r.cells].map(([id, d]) => [cellKey(r.path, id), d.value] as const)))
  const changed = [...edits].filter(([key, e]) => e.value !== (original.get(key) ?? '')).map(([, e]) => e)
  return { table, edits, setCell, changed }
}
