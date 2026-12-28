import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { EXAGGERATION_RANGE, JUMP_SPEED_RANGE, useSettings, type CoordFormat, type NavScheme, type Settings, type UnitSystem } from '../store/settingsStore'
import FloatingDialog from './FloatingDialog'

const COORDS: [CoordFormat, string][] = [
  ['dd', '度（10進法）'],
  ['dms', '度、分、秒'],
  ['dm', '度、分（10進法）'],
  ['utm', 'ユニバーサル横メルカトル図法'],
  ['mgrs', 'Military Grid Reference System（MGRS）'],
]
const UNITS: [UnitSystem, string][] = [
  ['system', 'システムのデフォルト'],
  ['metric', 'メートル、キロメートル'],
  ['imperial', 'フィート、マイル'],
]
/** 操作体系の名前と、Ctrl・Shift を押しながらドラッグしたときの動き */
const SCHEMES: [NavScheme, string, string, string][] = [
  ['gep', 'Google Earth Pro', '上: ズームアウト、下: ズームイン', '上: 直下視へ、下: 地平線へ、右: 反時計回り、左: 時計回り'],
  ['maplibre', 'MapLibre GL JS', '上: 地平線へ、下: 直下視へ、右: 時計回り、左: 反時計回り', 'ドラッグした範囲にズーム'],
  ['navara', 'Navara', '上: 地平線へ、下: 直下視へ、右: 反時計回り、左: 時計回り', '割り当てなし'],
  ['cesium', 'Cesium JS', '上: 地平線へ、下: 直下視へ、右: 反時計回り、左: 時計回り', 'カメラの位置はそのまま、視線を上下左右へ'],
]

type Tab = 'view' | 'nav'

const inRange = (text: string, [min, max]: readonly [number, number]) => text.trim() !== '' && Number(text) >= min && Number(text) <= max

/** 「設定...」。OK で反映する */
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const current = useSettings()
  const [tab, setTab] = useState<Tab>('view')
  const [value, setValue] = useState<Settings>(() => ({ coordFormat: current.coordFormat, units: current.units, exaggeration: current.exaggeration, jumpSpeed: current.jumpSpeed, navScheme: current.navScheme }))
  const [exaggeration, setExaggeration] = useState(String(current.exaggeration))
  const [jumpSpeed, setJumpSpeed] = useState(String(current.jumpSpeed))
  const valid = inRange(exaggeration, EXAGGERATION_RANGE) && inRange(jumpSpeed, JUMP_SPEED_RANGE)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const radios = <T extends string>(name: keyof Settings, options: [T, string][]) =>
    options.map(([id, label]) => (
      <label key={id}>
        <input type="radio" name={name} checked={value[name] === id} onChange={() => setValue({ ...value, [name]: id })} />
        {label}
      </label>
    ))
  const number = (label: string, text: string, set: (t: string) => void, range: readonly [number, number]) => (
    <label>
      {label}
      <input type="text" inputMode="decimal" className={inRange(text, range) ? '' : 'invalid'} value={text} onChange={(e) => set(e.target.value)} />
      <span>倍（{range[0]}〜{range[1]}）</span>
    </label>
  )

  return createPortal(
    <FloatingDialog
      className="dialog settings-dialog"
      heading="設定"
      storageKey="kmlearthpro.dialog.settings"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid) return
        current.apply({ ...value, exaggeration: Number(exaggeration), jumpSpeed: Number(jumpSpeed) })
        onClose()
      }}
    >
      <div className="pm-tabs" role="tablist">
        {([['view', '表示'], ['nav', 'ナビゲーション']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'view' ? (
        <>
          <fieldset>
            <legend>緯度経度を表示</legend>
            {radios('coordFormat', COORDS)}
          </fieldset>
          <fieldset>
            <legend>測定単位</legend>
            {radios('units', UNITS)}
          </fieldset>
          <fieldset>
            <legend>地形</legend>
            {number('起伏の強調度', exaggeration, setExaggeration, EXAGGERATION_RANGE)}
          </fieldset>
        </>
      ) : (
        <>
          <fieldset>
            <legend>ジャンプ</legend>
            {number('ジャンプ速度', jumpSpeed, setJumpSpeed, JUMP_SPEED_RANGE)}
          </fieldset>
          <fieldset>
            <legend>ショートカット・操作体系</legend>
            {radios('navScheme', SCHEMES.map(([id, label]) => [id, label]))}
            <table aria-label="Ctrl・Shift を押しながらドラッグしたときの動き">
              <tbody>
                {SCHEMES.filter(([id]) => id === value.navScheme).map(([id, , ctrl, shift]) => (
                  <tr key={id}>
                    <th>Ctrl＋ドラッグ</th>
                    <td>{ctrl}</td>
                    <th>Shift＋ドラッグ</th>
                    <td>{shift}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </fieldset>
        </>
      )}
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>キャンセル</button>
        <button type="submit" className="primary" disabled={!valid}>OK</button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
