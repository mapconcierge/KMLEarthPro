import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GOOGLE_ICON_CATEGORIES, googleCategoryOf, googleIconUrl, isGoogleIcon } from '../kml/google-icons'
import { formatCoordinate, ICON_PRESETS, parseCoordinate, presetHref, presetIdOf, type PlacemarkStyleSpec } from '../kml/placemark-style'
import { parseGlyphHref } from '../kml/glyph-icon'
import GlyphIconPicker from './GlyphIconPicker'
import TintedIcon from './TintedIcon'
import AltitudeFields, { type AltitudeValue } from './AltitudeFields'
import FloatingDialog from './FloatingDialog'
import ExtendedDataPanel from './ExtendedDataPanel'
import type { DataTableState } from './useDataTable'
import { t } from '../i18n'

/** ダイアログが編集する値（下書きでは、ストアの値。ピンのドラッグで経緯度が変わる） */
export interface PlacemarkValue {
  name: string
  description: string
  lng: number
  lat: number
  style: PlacemarkStyleSpec
}

interface Props {
  /** ダイアログの見出し（Google Earth Pro: 新しいプレイスマーク／プレイスマークの編集） */
  title: string
  value: PlacemarkValue
  /** 値の変更（名前・説明・位置・スタイル）。下書きではストアへ、既存の Placemark では、ダイアログの内部の状態へ */
  onChange: (patch: Partial<PlacemarkValue>) => void
  onOk: () => void
  onCancel: () => void
  /** NetworkLink の先など、編集できないとき（OK を出さない） */
  readOnly?: boolean
  /** 経緯度の入力欄を出すか（Point のとき） */
  hasPosition?: boolean
  /** 「高度」タブ（高度モード・高度・extrude）。渡したときだけ、タブを出す */
  altitude?: AltitudeValue
  onAltitudeChange?: (patch: Partial<AltitudeValue>) => void
  /** 「拡張データ」タブ。ExtendedData があるときだけ、タブを出す */
  data?: DataTableState
}

type Tab = 'general' | 'style' | 'altitude' | 'data'

const hexOk = (h: string) => /^#[0-9a-fA-F]{6}$/.test(h)

/**
 * 目印（Point の Placemark）のダイアログ。Google Earth Pro の「プレイスマーク」ダイアログに合わせ、モードレス（地図を操作できる。暗幕なし）。
 * タブ「全般」: 名前・緯度・経度・説明。タブ「高度」: 高度モード（5 種）・高度・地面に接続。タブ「スタイル」: アイコン（形・URL・色・不透明度・拡大縮小）とラベル（色・不透明度・拡大縮小）。
 * 「追加 ▸ 目印」の下書きと、既存の Placemark の「プロパティ/情報を取得」で、同じダイアログを使う
 */
export default function PlacemarkDialog({ title, value, onChange, onOk, onCancel, readOnly = false, hasPosition = true, altitude, onAltitudeChange, data }: Props) {
  const [tab, setTab] = useState<Tab>('general')
  // 別の地物に切り替わって、拡張データが無くなったら、全般へ
  useEffect(() => {
    if (tab === 'data' && !data?.table) setTab('general')
  }, [tab, data?.table])
  // アイコンの種類: 標準（内蔵の形）／Google互換（Google Earth・マップのサンプルアイコンすべて）。いまのアイコンから初期化する
  const [iconSet, setIconSet] = useState<'standard' | 'google' | 'maki' | 'temaki'>(() => parseGlyphHref(value.style.iconHref)?.set ?? (isGoogleIcon(value.style.iconHref) ? 'google' : 'standard'))
  const [category, setCategory] = useState(() => googleCategoryOf(value.style.iconHref) ?? GOOGLE_ICON_CATEGORIES[0].name)
  const [filter, setFilter] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  // 経緯度は、入力の途中（"139." など）を許すため、文字列で持つ。外（ピンのドラッグ）で値が変わったら、入力欄も追従する
  const [lngText, setLngText] = useState(formatCoordinate(value.lng))
  const [latText, setLatText] = useState(formatCoordinate(value.lat))
  useEffect(() => {
    setLngText((t) => (parseCoordinate(t, 'lng') === value.lng ? t : formatCoordinate(value.lng)))
  }, [value.lng])
  useEffect(() => {
    setLatText((t) => (parseCoordinate(t, 'lat') === value.lat ? t : formatCoordinate(value.lat)))
  }, [value.lat])
  // 開いたとき、名前を選択状態にする（Google Earth Pro 同様、そのまま入力して置き換えられる）
  useEffect(() => {
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const lngOk = parseCoordinate(lngText, 'lng') !== null
  const latOk = parseCoordinate(latText, 'lat') !== null
  const st = value.style
  const setStyle = (p: Partial<PlacemarkStyleSpec>) => onChange({ style: { ...st, ...p } })
  const canOk = !readOnly && (!hasPosition || (lngOk && latOk))
  const selectedPreset = presetIdOf(st.iconHref)

  return createPortal(
    <FloatingDialog
      className="placemark-dialog"
      heading={title}
      storageKey="kmlearthpro.dialog.edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (canOk) onOk()
      }}
    >
      <div className="pm-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'general'} className={tab === 'general' ? 'active' : ''} onClick={() => setTab('general')}>
          {t('全般')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>
          {t('スタイル')}
        </button>
        {altitude && (
          <button type="button" role="tab" aria-selected={tab === 'altitude'} className={tab === 'altitude' ? 'active' : ''} onClick={() => setTab('altitude')}>
            {t('高度')}
          </button>
        )}
        {data?.table && (
          <button type="button" role="tab" aria-selected={tab === 'data'} className={tab === 'data' ? 'active' : ''} onClick={() => setTab('data')}>
            {t('拡張データ')}
          </button>
        )}
      </div>
      {tab === 'data' && data ? (
        <ExtendedDataPanel data={data} readOnly={readOnly} fileName={value.name} />
      ) : tab === 'altitude' && altitude ? (
        <AltitudeFields value={altitude} onChange={(p) => onAltitudeChange?.(p)} shape="point" readOnly={readOnly} />
      ) : tab === 'general' ? (
        <div className="pm-body">
          <label>
            {t('名前')}
            <input ref={nameRef} value={value.name} onChange={(e) => onChange({ name: e.target.value })} readOnly={readOnly} />
          </label>
          {hasPosition && (
            <div className="pm-coords">
              <label>
                {t('緯度')}
                <input
                  aria-label={t('緯度')}
                  inputMode="decimal"
                  className={latOk ? '' : 'invalid'}
                  value={latText}
                  readOnly={readOnly}
                  onChange={(e) => {
                    setLatText(e.target.value)
                    const n = parseCoordinate(e.target.value, 'lat')
                    if (n !== null) onChange({ lat: n })
                  }}
                />
              </label>
              <label>
                {t('経度')}
                <input
                  aria-label={t('経度')}
                  inputMode="decimal"
                  className={lngOk ? '' : 'invalid'}
                  value={lngText}
                  readOnly={readOnly}
                  onChange={(e) => {
                    setLngText(e.target.value)
                    const n = parseCoordinate(e.target.value, 'lng')
                    if (n !== null) onChange({ lng: n })
                  }}
                />
              </label>
            </div>
          )}
          <label>
            {t('説明')}
            <textarea value={value.description} onChange={(e) => onChange({ description: e.target.value })} rows={5} readOnly={readOnly} />
          </label>
        </div>
      ) : (
        <div className="pm-body">
          <fieldset>
            <legend>{t('アイコン')}</legend>
            <div className="pm-preview">
              <TintedIcon href={st.iconHref} hex={st.iconColor} opacity={st.iconOpacity} width={Math.round(32 * st.iconScale * 1.5)} />
            </div>
            <div className="pm-iconset" role="group" aria-label={t('アイコンの種類')}>
              <button type="button" aria-pressed={iconSet === 'standard'} className={iconSet === 'standard' ? 'active' : ''} onClick={() => setIconSet('standard')}>
                {t('標準')}
              </button>
              <button type="button" aria-pressed={iconSet === 'google'} className={iconSet === 'google' ? 'active' : ''} onClick={() => setIconSet('google')}>
                {t('Google互換')}
              </button>
              <button type="button" aria-pressed={iconSet === 'maki'} className={iconSet === 'maki' ? 'active' : ''} onClick={() => setIconSet('maki')}>
                maki
              </button>
              <button type="button" aria-pressed={iconSet === 'temaki'} className={iconSet === 'temaki' ? 'active' : ''} onClick={() => setIconSet('temaki')}>
                temaki
              </button>
            </div>
            {iconSet === 'maki' || iconSet === 'temaki' ? (
              <GlyphIconPicker set={iconSet} href={st.iconHref} disabled={readOnly} onPick={(href) => setStyle({ iconHref: href })} />
            ) : iconSet === 'standard' ? (
              <div className="pm-icons" role="listbox" aria-label={t('アイコンの形')}>
                {ICON_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="option"
                    aria-selected={selectedPreset === p.id}
                    aria-label={t(p.label)}
                    title={t(p.label)}
                    className={selectedPreset === p.id ? 'active' : ''}
                    disabled={readOnly}
                    onClick={() => setStyle({ iconHref: presetHref(p.id), ...(st.iconColor.toLowerCase() === '#ffffff' ? { iconColor: '#ffff00' } : {}) })}
                  >
                    <TintedIcon href={presetHref(p.id)} hex="#9aa0aa" opacity={1} width={26} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="pm-google">
                <div className="pm-google-head">
                  <select aria-label={t('アイコンのカテゴリ')} value={category} onChange={(e) => setCategory(e.target.value)}>
                    {GOOGLE_ICON_CATEGORIES.map((c) => (
                      <option key={c.name} value={c.name}>
                        {t('{0}（{1}）', t(c.name), c.icons.length)}
                      </option>
                    ))}
                  </select>
                  <input aria-label={t('アイコンを名前で絞り込む')} placeholder={t('名前で絞り込み')} value={filter} onChange={(e) => setFilter(e.target.value)} />
                </div>
                <div className="pm-icons pm-google-grid" role="listbox" aria-label={t('Google互換のアイコン')}>
                  {(GOOGLE_ICON_CATEGORIES.find((c) => c.name === category)?.icons ?? [])
                    .filter(([label, path]) => !filter.trim() || `${t(label)} ${label} ${path}`.toLowerCase().includes(filter.trim().toLowerCase()))
                    .map(([label, path]) => {
                      const url = googleIconUrl(path)
                      return (
                        <button
                          key={path}
                          type="button"
                          role="option"
                          aria-selected={st.iconHref === url}
                          aria-label={t('{0}（{1}）', t(label), path.split('/').pop())}
                          title={t('{0}（{1}）', t(label), path.split('/').pop())}
                          className={st.iconHref === url ? 'active' : ''}
                          disabled={readOnly}
                          // Google のアイコンは、すでに色がついているので、乗算の色は白（変えない）にする
                          onClick={() => setStyle({ iconHref: url, iconColor: '#ffffff' })}
                        >
                          <img src={url} alt="" width={26} height={26} loading="lazy" draggable={false} />
                        </button>
                      )
                    })}
                </div>
              </div>
            )}
            <label>
              {t('画像の URL')}
              <input
                aria-label={t('アイコンの画像の URL')}
                value={selectedPreset || parseGlyphHref(st.iconHref) ? '' : st.iconHref}
                placeholder={t('（形を選ぶか、http(s) の画像の URL）')}
                readOnly={readOnly}
                onChange={(e) => e.target.value.trim() && setStyle({ iconHref: e.target.value.trim() })}
              />
            </label>
            <div className="pm-row">
              <label>
                {t('色')}
                <input type="color" aria-label={t('アイコンの色')} value={hexOk(st.iconColor) ? st.iconColor : '#ffffff'} disabled={readOnly} onChange={(e) => setStyle({ iconColor: e.target.value })} />
              </label>
              <label>
                {t('不透明度')}
                <input type="range" aria-label={t('アイコンの不透明度')} min={0} max={1} step={0.05} value={st.iconOpacity} disabled={readOnly} onChange={(e) => setStyle({ iconOpacity: Number(e.target.value) })} />
              </label>
              <label>
                {t('拡大縮小')}
                <input type="number" aria-label={t('アイコンの拡大縮小')} min={0.1} max={10} step={0.1} value={st.iconScale} disabled={readOnly} onChange={(e) => Number(e.target.value) > 0 && setStyle({ iconScale: Number(e.target.value) })} />
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('ラベル')}</legend>
            <div className="pm-row">
              <label>
                {t('色')}
                <input type="color" aria-label={t('ラベルの色')} value={hexOk(st.labelColor) ? st.labelColor : '#ffffff'} disabled={readOnly} onChange={(e) => setStyle({ labelColor: e.target.value })} />
              </label>
              <label>
                {t('不透明度')}
                <input type="range" aria-label={t('ラベルの不透明度')} min={0} max={1} step={0.05} value={st.labelOpacity} disabled={readOnly} onChange={(e) => setStyle({ labelOpacity: Number(e.target.value) })} />
              </label>
              <label>
                {t('拡大縮小')}
                <input type="number" aria-label={t('ラベルの拡大縮小')} min={0} max={10} step={0.1} value={st.labelScale} disabled={readOnly} onChange={(e) => Number(e.target.value) >= 0 && setStyle({ labelScale: Number(e.target.value) })} />
              </label>
            </div>
          </fieldset>
        </div>
      )}
      <div className="pm-buttons">
        <button type="button" onClick={onCancel}>
          {readOnly ? t('閉じる') : t('キャンセル')}
        </button>
        {!readOnly && (
          <button type="submit" className="primary" disabled={!canOk}>
            OK
          </button>
        )}
      </div>
    </FloatingDialog>,
    document.body,
  )
}
