import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { canCommitPath, commitPathDraft } from '../kml/entry-actions'
import { formatArea, formatDistance, minPoints, PATH_WIDTH_MAX, PATH_WIDTH_MIN, pathLength, polygonArea } from '../kml/path'
import { usePathDraft } from '../store/pathDraftStore'
import AltitudeFields from './AltitudeFields'
import FloatingDialog from './FloatingDialog'
import { useKmlStore } from '../store/kmlStore'
import ExtendedDataPanel from './ExtendedDataPanel'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

type Tab = 'general' | 'style' | 'altitude' | 'data'

const hexOk = (h: string) => /^#[0-9a-fA-F]{6}$/.test(h)
/** 文字を入力する欄（Undo / Redo / Delete は、その欄の編集に任せる） */
const isTextField = (t: EventTarget | null) => t instanceof HTMLInputElement ? !['color', 'range', 'checkbox', 'radio'].includes(t.type) : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement

/**
 * パスの編集ダイアログ（Google Earth Pro の「新しいパス」）。モードレス（地図を操作できる。暗幕なし）。
 * 上部に、編集のツールバー（元に戻す・やり直す・選択した点を削除・全消去）。タブ「全般」: 名前・距離（点を結んだ長さ）・説明、
 * タブ「スタイル」: 線の色・不透明度・幅。OK は、点が 2 つ以上のときだけ。ショートカット: Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z（Ctrl+Y）、Delete、Esc
 */
export default function PathDialog() {
  const draft = usePathDraft((s) => s.draft)
  const [tab, setTab] = useState<Tab>('general')
  const nameRef = useRef<HTMLInputElement>(null)
  const active = !!draft

  useEffect(() => {
    if (!active) return
    setTab('general')
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const st = usePathDraft.getState()
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') return st.cancel()
      if (isTextField(e.target)) return // 文字入力の中では、その欄の元に戻す・削除に任せる
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return e.shiftKey ? st.redo() : st.undo()
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        return st.redo()
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.draft?.selected !== null && st.draft?.selected !== undefined) {
        e.preventDefault()
        st.deletePoint(st.draft.selected)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  // 「拡張データ」は、既存の地物の編集のときだけ
  const target = draft?.target.kind === 'edit' ? draft.target : undefined
  const targetDoc = useKmlStore((s) => s.entries.find((e) => e.id === target?.entryId)?.doc)
  const data = useDataTable(targetDoc, target?.path, target?.entryId)
  if (!draft) return null
  const st = usePathDraft.getState()
  const editing = draft.target.kind === 'edit'
  const canOk = canCommitPath(draft)
  const s = draft.style
  const setStyle = (p: Partial<typeof s>) => st.patch({ style: { ...s, ...p } })
  const polygon = draft.shape === 'polygon'
  const need = minPoints(draft.shape)
  const length = pathLength(draft.points, polygon)
  const noun = polygon ? t('ポリゴン') : t('パス')

  return createPortal(
    <FloatingDialog
      className="placemark-dialog path-dialog"
      heading={editing ? t('{0}の編集', noun) : t('新しい{0}', noun)}
      storageKey="kmlearthpro.dialog.edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (canOk && !commitPathDraft(draft, data.changed)) window.alert(editing ? t('{0}を更新できませんでした（レイヤーが削除された可能性があります）', noun) : t('この場所には{0}を追加できません（ネットワークリンクの先は編集できません）', noun))
      }}
    >
      <div className="path-toolbar" role="toolbar" aria-label={t('パスの編集')}>
        <button type="button" onClick={() => st.undo()} disabled={draft.past.length === 0} title={t('元に戻す（Ctrl/Cmd+Z）')} aria-label={t('元に戻す')}>
          {t('↶ 元に戻す')}
        </button>
        <button type="button" onClick={() => st.redo()} disabled={draft.future.length === 0} title={t('やり直す（Ctrl/Cmd+Shift+Z）')} aria-label={t('やり直す')}>
          {t('↷ やり直す')}
        </button>
        <button type="button" onClick={() => draft.selected !== null && st.deletePoint(draft.selected)} disabled={draft.selected === null} title={t('選択した点を削除（Delete）')} aria-label={t('選択した点を削除')}>
          {t('点を削除')}
        </button>
        <button type="button" onClick={() => st.clear()} disabled={draft.points.length === 0} title={t('すべての点を消す')} aria-label={t('全消去')}>
          {t('全消去')}
        </button>
      </div>
      <p className="path-hint">{t('地図をクリックして点を追加／点をドラッグして移動（右クリックで削除）／{0}の中点をドラッグして点を挿入{1}', polygon ? t('辺') : t('線').toLowerCase(), polygon ? t('（最後の点と最初の点は、自動でつながります）') : '')}</p>
      <div className="pm-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'general'} className={tab === 'general' ? 'active' : ''} onClick={() => setTab('general')}>
          {t('全般')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>
          {t('スタイル')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'altitude'} className={tab === 'altitude' ? 'active' : ''} onClick={() => setTab('altitude')}>
          {t('高度')}
        </button>
        {data.table && (
          <button type="button" role="tab" aria-selected={tab === 'data'} className={tab === 'data' ? 'active' : ''} onClick={() => setTab('data')}>
            {t('拡張データ')}
          </button>
        )}
      </div>
      {tab === 'data' ? (
        <ExtendedDataPanel data={data} fileName={draft.name} />
      ) : tab === 'altitude' ? (
        <AltitudeFields value={draft.geom} shape={polygon ? 'polygon' : 'line'} onChange={(p) => st.patch({ geom: { ...draft.geom, ...p } })} />
      ) : tab === 'general' ? (
        <div className="pm-body">
          <label>
            {t('名前')}
            <input ref={nameRef} value={draft.name} onChange={(e) => st.patch({ name: e.target.value })} />
          </label>
          <div className="path-measure" data-testid="path-measure">
            <span>{t('点の数 ')}<b data-testid="path-count">{draft.points.length}</b></span>
            <span>{polygon ? t('周囲') : t('距離')} <b data-testid="path-length">{formatDistance(length)}</b></span>
            {polygon && <span>{t('面積 ')}<b data-testid="path-area">{formatArea(polygonArea(draft.points))}</b></span>}
          </div>
          <label>
            {t('説明')}
            <textarea value={draft.description} onChange={(e) => st.patch({ description: e.target.value })} rows={4} />
          </label>
        </div>
      ) : (
        <div className="pm-body">
          {polygon && (
            <fieldset>
              <legend>{t('塗りつぶし')}</legend>
              <label className="pm-check">
                <input type="checkbox" aria-label={t('塗りつぶす')} checked={s.fill} onChange={(e) => setStyle({ fill: e.target.checked })} />{t(' 塗りつぶす')}
              </label>
              <div className="pm-row">
                <label>
                  {t('色')}
                  <input type="color" aria-label={t('塗りの色')} value={hexOk(s.fillColor) ? s.fillColor : '#ffff00'} disabled={!s.fill} onChange={(e) => setStyle({ fillColor: e.target.value })} />
                </label>
                <label>
                  {t('不透明度')}
                  <input type="range" aria-label={t('塗りの不透明度')} min={0} max={1} step={0.05} value={s.fillOpacity} disabled={!s.fill} onChange={(e) => setStyle({ fillOpacity: Number(e.target.value) })} />
                </label>
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend>{polygon ? t('輪郭線') : t('線')}</legend>
            {polygon && (
              <label className="pm-check">
                <input type="checkbox" aria-label={t('輪郭線を描く')} checked={s.outline} onChange={(e) => setStyle({ outline: e.target.checked })} />{t(' 輪郭線を描く')}
              </label>
            )}
            <svg className="path-preview" viewBox="0 0 200 24" aria-hidden="true">
              {polygon && s.fill && <rect x="10" y="3" width="180" height="18" fill={s.fillColor} fillOpacity={s.fillOpacity} />}
              {(!polygon || s.outline) && <line x1="10" y1="12" x2="190" y2="12" stroke="#000" strokeOpacity={0.45} strokeWidth={s.width + 2} strokeLinecap="round" />}
              {(!polygon || s.outline) && <line x1="10" y1="12" x2="190" y2="12" stroke={s.color} strokeOpacity={s.opacity} strokeWidth={s.width} strokeLinecap="round" />}
            </svg>
            <div className="pm-row">
              <label>
                {t('色')}
                <input type="color" aria-label={t('線の色')} value={hexOk(s.color) ? s.color : '#ffff00'} disabled={polygon && !s.outline} onChange={(e) => setStyle({ color: e.target.value })} />
              </label>
              <label>
                {t('不透明度')}
                <input type="range" aria-label={t('線の不透明度')} min={0} max={1} step={0.05} value={s.opacity} disabled={polygon && !s.outline} onChange={(e) => setStyle({ opacity: Number(e.target.value) })} />
              </label>
              <label>
                {t('幅')}
                <input
                  type="number"
                  aria-label={t('線の幅')}
                  min={PATH_WIDTH_MIN}
                  max={PATH_WIDTH_MAX}
                  step={1}
                  value={s.width}
                  disabled={polygon && !s.outline}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (n >= PATH_WIDTH_MIN && n <= PATH_WIDTH_MAX) setStyle({ width: n })
                  }}
                />
              </label>
            </div>
          </fieldset>
        </div>
      )}
      <div className="pm-buttons">
        {!canOk && <span className="path-need">{t('OK には、点が {0} つ以上必要です', need)}</span>}
        <button type="button" onClick={() => st.cancel()}>
          {t('キャンセル')}
        </button>
        <button type="submit" className="primary" disabled={!canOk}>
          OK
        </button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
