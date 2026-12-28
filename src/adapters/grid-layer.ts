// 緯度経度グリッドを、各エンジンに描く。KML とは別の層で、一覧・保存・クリックの対象にしない

import { buildGrid, type Grid, type GridExtent } from '../kml/grid'
import { useSettings } from '../store/settingsStore'
import { registerDebug } from '../debug'

export const GRID_LINE_COLOR = '#e8710a'
export const GRID_LINE_OPACITY = 0.85
export const GRID_LINE_WIDTH = 1.5
export const GRID_TEXT_COLOR = '#fff2a8'

/**
 * グリッドを描き直す関数を作る。extent が null（非表示のエンジンなど）のとき、および設定がオフのときは消す。
 * 内容が変わらないときは、何もしない
 */
export function gridDrawer(engine: string, extent: () => (GridExtent & { center?: [number, number] }) | null, draw: (grid: Grid | null) => void): () => void {
  let last = ''
  let shown: Grid | null = null
  registerDebug(`grid-${engine}`, () => shown)
  return () => {
    const { grid, coordFormat } = useSettings.getState()
    const e = grid ? extent() : null
    const key = e ? JSON.stringify([coordFormat, e]) : ''
    if (key === last) return
    last = key
    shown = e ? buildGrid(e, coordFormat, e.center) : null
    draw(shown)
  }
}

/** 全周の範囲では、中心が決まらないので、カメラの真下にラベルを寄せる */
export const gridCenter = (e: GridExtent, camera: [number, number]): [number, number] | undefined => (e.east - e.west >= 360 ? camera : undefined)
