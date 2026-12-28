import { useEffect, useState } from 'react'
import { ALTITUDE_MODES, canExtrude, canTessellate, isClamp, isSeaFloor, withAltitudeMode } from '../kml/altitude-mode'
import type { AltitudeMode } from '../kml/types'
import { t } from '../i18n'

/** 「高度」タブの値。altitude が null は「点ごとに異なる」（既存の線。触らなければ、各点の元の高度を保つ） */
export interface AltitudeValue {
  altitudeMode: AltitudeMode
  extrude: boolean
  tessellate: boolean
  altitude: number | null
}

interface Props {
  value: AltitudeValue
  onChange: (patch: Partial<AltitudeValue>) => void
  /** 目印は 1 点の高度、パス・ポリゴンは全点に同じ高度 */
  shape: 'point' | 'line' | 'polygon'
  readOnly?: boolean
}

const numberOk = (t: string) => /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t.trim())

/**
 * 高度（Z 座標）の指定。Google Earth Pro の「高度」タブに合わせる:
 * 高度モード（KML の 5 種）・高度（m。clamp 系では無効）・地面に接続（extrude。clamp 系では無効）・
 * 地表に沿わせる（tessellate。パス・ポリゴンのみ。clamp 系のときだけ有効）
 */
export default function AltitudeFields({ value, onChange, shape, readOnly = false }: Props) {
  const mode = value.altitudeMode
  const clamp = isClamp(mode)
  // 高度は、入力の途中（"-" など）を許すため、文字列で持つ。外で値が変わったら、入力欄も追従する
  const [text, setText] = useState(value.altitude === null ? '' : String(value.altitude))
  useEffect(() => {
    setText((t) => (value.altitude !== null && numberOk(t) && Number(t) === value.altitude ? t : value.altitude === null ? '' : String(value.altitude)))
  }, [value.altitude])
  const altOk = text.trim() === '' ? value.altitude === null : numberOk(text)
  const hint = ALTITUDE_MODES.find((m) => m.value === mode)?.hint

  return (
    <div className="pm-body" data-testid="altitude-fields">
      <label>
        {t('高度モード')}
        <select
          aria-label={t('高度モード')}
          value={mode}
          disabled={readOnly}
          onChange={(e) => onChange(withAltitudeMode(value, e.target.value as AltitudeMode))}
        >
          {ALTITUDE_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {t(m.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="path-hint">{hint && t(hint)}</p>
      <label>
        {t('高度（m）{0}', shape === 'point' ? '' : t('（全点に同じ高度）'))}
        <input
          aria-label={t('高度（m）')}
          inputMode="decimal"
          className={altOk ? '' : 'invalid'}
          value={text}
          placeholder={value.altitude === null ? t('（点ごとに異なる）') : '0'}
          disabled={readOnly || clamp}
          onChange={(e) => {
            setText(e.target.value)
            if (numberOk(e.target.value)) onChange({ altitude: Number(e.target.value) })
          }}
        />
      </label>
      <label className="pm-check">
        <input
          type="checkbox"
          aria-label={t('地面に接続')}
          checked={value.extrude}
          disabled={readOnly || !canExtrude(mode)}
          onChange={(e) => onChange({ extrude: e.target.checked })}
        />{t(' 地面に接続（extrude: 地面までの壁・柱を描く）')}
      </label>
      {shape !== 'point' && (
        <label className="pm-check">
          <input
            type="checkbox"
            aria-label={t('地表に沿わせる')}
            checked={value.tessellate}
            disabled={readOnly || !canTessellate(mode)}
            onChange={(e) => onChange({ tessellate: e.target.checked })}
          />{t(' 地表に沿わせる（tessellate: 地表に貼る線・面のみ）')}
        </label>
      )}
      {isSeaFloor(mode) && (
        <p className="path-hint" data-testid="seafloor-note">
          {t('海底の標高データがないため、陸上は地表と同じ、海上は海面（0 m）で描きます。')}
        </p>
      )}
      {!clamp && <p className="path-hint">{t('編集中の点・線は、地表の位置に表示されます（OK のあと、指定した高度の位置に描かれます）。')}</p>}
    </div>
  )
}
