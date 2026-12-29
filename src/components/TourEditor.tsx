import { useState } from 'react'
import { createPortal } from 'react-dom'
import { commitTourDraft } from '../kml/entry-actions'
import { pathOf } from '../kml/tree-path'
import { uniqueImagePath } from '../kml/image-overlay'
import { mimeForResource } from '../kml/kmz'
import { resolveIconHref } from '../kml/style'
import { checkChanges, newEntry, writePlaylist, type EntryValue, type TourEntry } from '../kml/tour-edit'
import type { AbstractView, AltitudeMode, Tour } from '../kml/types'
import { currentLookAtValues } from '../store/cameraLookAt'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { goToView, useKmlTourStore } from '../store/kmlTourStore'
import { useKmlStore } from '../store/kmlStore'
import { useLayerStore } from '../store/layerStore'
import { geoidHeight } from '../adapters/geoid'
import { useTourDraft, type TourDraft } from '../store/tourDraftStore'
import DataTabs from './DataTabs'
import FloatingDialog from './FloatingDialog'
import { useDataTable } from './useDataTable'
import { useRecorder } from './useRecorder'
import './TourEditor.css'
import { t } from '../i18n'

const ALTITUDE_MODES: [AltitudeMode, string][] = [
  ['clampToGround', '地表に固定'],
  ['relativeToGround', '地表からの高さ'],
  ['absolute', '標高（絶対）'],
  ['clampToSeaFloor', '海底に固定'],
  ['relativeToSeaFloor', '海底からの高さ'],
]

const LABELS: Record<EntryValue['type'], string> = { flyTo: '視点', wait: '待ち', pause: '一時停止', sound: '音声', update: '更新', other: 'その他' }

function summary(v: EntryValue): string {
  if (v.type === 'flyTo') return t('{0} 秒 {1}', v.duration, v.view ? `${v.view.latitude.toFixed(4)}, ${v.view.longitude.toFixed(4)}` : t('（視点なし）'))
  if (v.type === 'wait') return t('{0} 秒', v.duration)
  if (v.type === 'sound') return v.href || t('（ファイル未指定）')
  if (v.type === 'update') return t('{0} 秒{1}', v.duration, v.targetHref ? ` ${v.targetHref}` : '')
  return v.type === 'other' ? v.name : ''
}

const round = (v: number, digits: number) => Number(v.toFixed(digits)) + 0

/** いまの画面の視点。kind が Camera なら、カメラの位置と向き。求まらなければ null */
async function capture(kind: AbstractView['kind']): Promise<AbstractView | null> {
  const terrain = useLayerStore.getState().terrain
  if (kind === 'Camera') {
    const pose = useCameraStore.getState().access[useEngineStore.getState().engine]?.get()
    if (!pose) return null
    const n = terrain ? ((await geoidHeight(pose.lng, pose.lat)) ?? 0) : 0
    return {
      kind: 'Camera',
      longitude: round(pose.lng, 6),
      latitude: round(pose.lat, 6),
      altitude: round(pose.height - n, 1),
      heading: round(pose.heading, 1),
      tilt: round(pose.pitch + 90, 1),
      roll: round(pose.roll, 1),
      // 地形を表示していないときは、地表が 0 m
      altitudeMode: terrain ? 'absolute' : 'relativeToGround',
    }
  }
  const v = await currentLookAtValues()
  if (!v) return null
  const fixed = terrain && v.altitude !== null
  return {
    kind: 'LookAt',
    longitude: round(v.longitude, 6),
    latitude: round(v.latitude, 6),
    altitude: fixed ? round(v.altitude!, 1) : 0,
    heading: round(v.heading, 1) % 360,
    tilt: round(v.tilt, 1),
    range: round(v.range, 0),
    altitudeMode: fixed ? 'absolute' : 'clampToGround',
  }
}

/** 数の欄。入力の途中（"-" や空欄）は文字のまま持ち、数として読めて範囲内のときだけ反映する */
function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const ok = (t: string) => t.trim() !== '' && Number.isFinite(Number(t)) && (min === undefined || Number(t) >= min) && (max === undefined || Number(t) <= max)
  return (
    <label>
      {label}
      <input
        type="text"
        inputMode="decimal"
        className={text !== null && !ok(text) ? 'invalid' : ''}
        value={text ?? String(value)}
        onChange={(e) => {
          setText(e.target.value)
          if (ok(e.target.value)) onChange(Number(e.target.value))
        }}
        onBlur={() => setText(null)}
      />
    </label>
  )
}

function ViewFields({ view, onChange }: { view: AbstractView | undefined; onChange: (v: AbstractView) => void }) {
  const capturing = async () => {
    const next = await capture(view?.kind ?? 'LookAt')
    if (next) onChange(next)
    else window.alert(t('いまの視点を取り込めません（空を向いているときは、地表が見えるように傾けてください）'))
  }
  const set = (p: Partial<Record<string, unknown>>) => view && onChange({ ...view, ...p } as AbstractView)
  return (
    <>
      <div className="tour-editor-actions">
        <button type="button" onClick={() => void capturing()}>
          {t('いまの視点を取り込む')}
        </button>
        <button type="button" disabled={!view} onClick={() => view && void goToView(view)}>
          {t('この視点へ移動')}
        </button>
      </div>
      {view && (
        <>
          <label>
            {t('視点の種類')}
            <select
              value={view.kind}
              onChange={(e) => {
                const { longitude, latitude, altitude, heading, tilt, altitudeMode } = view
                const common = { longitude, latitude, altitude, heading, tilt, altitudeMode }
                onChange(e.target.value === 'Camera' ? { kind: 'Camera', ...common, roll: 0 } : { kind: 'LookAt', ...common, range: 1000 })
              }}
            >
              <option value="LookAt">{t('LookAt（注視点）')}</option>
              <option value="Camera">{t('Camera（カメラの位置）')}</option>
            </select>
          </label>
          <div className="tour-editor-grid">
            <NumberField label={t('緯度')} value={view.latitude} min={-90} max={90} onChange={(v) => set({ latitude: v })} />
            <NumberField label={t('経度')} value={view.longitude} min={-180} max={180} onChange={(v) => set({ longitude: v })} />
            <NumberField label={t('高度（m）')} value={view.altitude} onChange={(v) => set({ altitude: v })} />
            <NumberField label={t('方位（度）')} value={view.heading} onChange={(v) => set({ heading: v })} />
            <NumberField label={t('傾き（度）')} value={view.tilt} min={0} max={180} onChange={(v) => set({ tilt: v })} />
            {view.kind === 'LookAt' ? (
              <NumberField label={t('距離（m）')} value={view.range} min={0} onChange={(v) => set({ range: v })} />
            ) : (
              <NumberField label={t('ロール（度）')} value={view.roll} min={-180} max={180} onChange={(v) => set({ roll: v })} />
            )}
          </div>
          <label>
            {t('高度の基準')}
            <select value={view.altitudeMode} onChange={(e) => set({ altitudeMode: e.target.value })}>
              {ALTITUDE_MODES.map(([v, label]) => (
                <option key={v} value={v}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  )
}

function Editor({ draft }: { draft: TourDraft }) {
  const { patch, cancel } = useTourDraft.getState()
  const target = draft.target
  const entry = useKmlStore((s) => (target.kind === 'panel' ? undefined : s.entries.find((e) => e.id === target.entryId || e.lineage === target.lineage)))
  const [selected, setSelected] = useState<number | null>(draft.entries[0]?.key ?? null)
  // 「拡張データ」は、既存のツアーの編集のときだけ
  const path = target.kind === 'edit' && entry?.doc ? (pathOf(entry.doc.root, target.original) ?? undefined) : undefined
  const data = useDataTable(entry?.doc, path, entry?.id)
  const current = draft.entries.find((e) => e.key === selected)
  const ns = entry?.doc?.namespaces
  const errors = new Map(draft.entries.flatMap((e) => (e.value.type === 'update' ? [[e.key, checkChanges(e.value.changes, ns)] as const] : [])).filter(([, m]) => m))

  const setEntries = (entries: TourEntry[]) => patch({ entries })
  // 視点の取り込みは非同期なので、そのときの下書きを元にする（待つ間の編集を失わない。閉じた下書きには書かない）
  const latest = () => {
    const now = useTourDraft.getState().draft
    return now?.id === draft.id ? now.entries : undefined
  }
  const setValue = (value: EntryValue) => {
    const entries = latest()
    if (entries) setEntries(entries.map((e) => (e.key === selected ? { ...e, value } : e)))
  }
  const setView = (view: AbstractView) => {
    const entries = latest()
    if (entries) setEntries(entries.map((e) => (e.key === selected && e.value.type === 'flyTo' ? { ...e, value: { ...e.value, view } } : e)))
  }
  const add = (value: Exclude<EntryValue, { type: 'other' }>) => {
    const entries = latest()
    if (!entries) return
    const next = newEntry(value, draft.tag)
    const at = entries.findIndex((e) => e.key === selected)
    const list = [...entries]
    list.splice(at < 0 ? list.length : at + 1, 0, next)
    setEntries(list)
    setSelected(next.key)
  }
  const addView = async () => add({ type: 'flyTo', duration: 5, mode: 'bounce', view: (await capture('LookAt')) ?? undefined })
  const move = (i: number, d: number) => {
    const list = [...draft.entries]
    ;[list[i], list[i + d]] = [list[i + d], list[i]]
    setEntries(list)
  }
  const remove = (i: number) => {
    const list = draft.entries.filter((_, j) => j !== i)
    setEntries(list)
    if (draft.entries[i].key === selected) setSelected(list[Math.min(i, list.length - 1)]?.key ?? null)
  }

  const preview = () => {
    const base: Tour = target.kind === 'edit' ? target.original : { kind: 'Tour', tag: draft.tag, visibility: true, open: false, items: [] }
    const { items } = writePlaylist(base, draft.entries, { ...ns })
    void useKmlTourStore.getState().preview(draft.name, items, { resources: { ...entry?.resources, ...draft.resources }, baseUrl: entry?.base?.url, entryId: entry?.id })
  }
  const close = () => {
    useKmlTourStore.getState().stop()
    cancel()
  }

  const chooseSound = (file: File) =>
    void file.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer)
      const now = useTourDraft.getState().draft
      if (now?.id !== draft.id) return
      const path = uniqueImagePath(file.name, { ...entry?.files, ...now.files })
      const mime = mimeForResource(path, bytes)
      if (!mime?.startsWith('audio/')) return window.alert(t('音声ファイル（mp3・m4a・aac・ogg・opus・wav・flac）を選んでください'))
      patch({
        files: { ...now.files, [path]: bytes },
        resources: { ...now.resources, [path]: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })) },
        entries: now.entries.map((e) => (e.key === selected && e.value.type === 'sound' ? { ...e, value: { ...e.value, href: path } } : e)),
      })
    })

  const v = current?.value
  const recorder = useRecorder()
  // 録音中と変換中は、録った音を入れる先が変わらないように、ほかの操作を止める
  const busy = recorder.state !== 'idle'
  const record = () => {
    // 再生中の音を、録り込まない
    useKmlTourStore.getState().stop()
    void recorder.start(chooseSound)
  }
  const listen = v?.type === 'sound' && v.href ? resolveIconHref(v.href, { ...entry?.resources, ...draft.resources }, entry?.base?.url) : undefined

  return (
    <FloatingDialog
      className="placemark-dialog tour-editor"
      heading={target.kind === 'edit' ? t('ツアーの編集') : t('新しいツアー')}
      storageKey="kmlearthpro.dialog.edit"
      onKeyDown={(e) => {
        // 欄の Enter で、OK にならないように
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!errors.size && !commitTourDraft(draft, data.changed)) window.alert(t('ツアーを保存できませんでした（レイヤーやフォルダが、削除または変更された可能性があります）'))
      }}
    >
      <DataTabs data={data} fileName={draft.name || 'tour'}>
        <label>
          {t('名前')}
          <input type="text" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <label>
          {t('説明')}
          <textarea rows={2} value={draft.description} onChange={(e) => patch({ description: e.target.value })} />
        </label>

        <fieldset className="tour-editor-lock" disabled={busy}>
        <div className="tour-editor-actions" role="toolbar" aria-label={t('項目の追加')}>
          <button type="button" onClick={() => void addView()}>{t('＋視点')}</button>
          <button type="button" onClick={() => add({ type: 'wait', duration: 2 })}>{t('＋待ち')}</button>
          <button type="button" onClick={() => add({ type: 'pause' })}>{t('＋一時停止')}</button>
          <button type="button" onClick={() => add({ type: 'sound', href: '', delayedStart: 0 })}>{t('＋音声')}</button>
          <button type="button" onClick={() => add({ type: 'update', duration: 0, delayedStart: 0, targetHref: '', changes: '' })}>{t('＋更新')}</button>
        </div>

        <ol className="tour-editor-list" aria-label={t('ツアーの項目')}>
          {draft.entries.map((e, i) => (
            <li key={e.key} className={`${e.key === selected ? 'selected' : ''}${errors.has(e.key) ? ' invalid' : ''}`}>
              <button type="button" className="tour-editor-item" aria-pressed={e.key === selected} onClick={() => setSelected(e.key)}>
                <b>{t(LABELS[e.value.type])}</b> {summary(e.value)}
              </button>
              <button type="button" aria-label={t('{0} 番目を上へ', i + 1)} title={t('上へ')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label={t('{0} 番目を下へ', i + 1)} title={t('下へ')} disabled={i === draft.entries.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" aria-label={t('{0} 番目を削除', i + 1)} title={t('削除')} onClick={() => remove(i)}>✕</button>
            </li>
          ))}
        </ol>
        </fieldset>
        {!draft.entries.length && <p className="placeholder-text">{t('地図を見たい向きにして「＋視点」を押すと、視点が追加されます')}</p>}

        {current && v && (
          <fieldset key={current.key}>
            <legend>{t(LABELS[v.type])}</legend>
            {(v.type === 'flyTo' || v.type === 'wait' || v.type === 'update') && <NumberField label={t('時間（秒）')} value={v.duration} min={0} onChange={(duration) => setValue({ ...v, duration })} />}
            {v.type === 'flyTo' && (
              <>
                <label>
                  {t('飛び方')}
                  <select value={v.mode} onChange={(e) => setValue({ ...v, mode: e.target.value === 'smooth' ? 'smooth' : 'bounce' })}>
                    <option value="bounce">{t('bounce（引いて着地）')}</option>
                    <option value="smooth">{t('smooth（なめらかに通過）')}</option>
                  </select>
                </label>
                <ViewFields view={v.view} onChange={setView} />
              </>
            )}
            {v.type === 'pause' && <p>{t('ここで再生が一時停止します。▶ を押すと続きます')}</p>}
            {v.type === 'sound' && (
              <>
                <label>
                  {t('音声の URL・パス')}
                  <input type="text" value={v.href} onChange={(e) => setValue({ ...v, href: e.target.value })} />
                </label>
                <label>
                  {t('ファイルを選ぶ（KMZ に同梱）')}
                  <input type="file" accept="audio/*" disabled={busy} onChange={(e) => e.target.files?.[0] && chooseSound(e.target.files[0])} />
                </label>
                {recorder.supported && (
                  <div className="tour-editor-actions">
                    {recorder.state === 'recording' ? (
                      <button type="button" onClick={recorder.stop}>{t('■ 録音を終える')}</button>
                    ) : (
                      <button type="button" disabled={busy} onClick={record}>{t('● マイクで録音')}</button>
                    )}
                    {busy && (
                      <span className="tour-editor-recording" role="status">
                        {recorder.state === 'recording' ? t('録音中 {0} 秒', recorder.seconds) : recorder.state === 'starting' ? t('マイクを準備中…') : t('変換中…')}
                      </span>
                    )}
                  </div>
                )}
                {listen && !busy && <audio controls preload="metadata" crossOrigin="anonymous" src={listen} aria-label={t('音声の確認')} />}
                <NumberField label={t('開始の遅れ（秒）')} value={v.delayedStart} min={0} onChange={(delayedStart) => setValue({ ...v, delayedStart })} />
              </>
            )}
            {v.type === 'update' && (
              <>
                <p className="tour-editor-note">{t('地物の変化は、時間の終わりに切り替えて再生します（途中の補間はしません）')}</p>
                <NumberField label={t('開始の遅れ（秒）')} value={v.delayedStart} min={0} onChange={(delayedStart) => setValue({ ...v, delayedStart })} />
                <label>
                  {t('対象ファイル（targetHref。同じ文書なら空欄）')}
                  <input type="text" value={v.targetHref} onChange={(e) => setValue({ ...v, targetHref: e.target.value })} />
                </label>
                <label>
                  {t('変更内容（Change・Create・Delete の XML）')}
                  <textarea rows={6} spellCheck={false} value={v.changes} placeholder={'<Change>\n  <Placemark targetId="p1"><visibility>0</visibility></Placemark>\n</Change>'} onChange={(e) => setValue({ ...v, changes: e.target.value })} />
                </label>
                {errors.has(current.key) && (
                  <p className="tour-editor-error" role="alert">
                    {errors.get(current.key)}
                  </p>
                )}
              </>
            )}
            {v.type === 'other' && <p>{t('&lt;{0}&gt; は編集できません（保存ではそのまま残ります）', v.name)}</p>}
          </fieldset>
        )}

      </DataTabs>

      <div className="pm-buttons">
        <button type="button" className="tour-editor-preview" disabled={busy || !draft.entries.length || errors.size > 0} onClick={preview}>
          {t('▶ 試し再生')}
        </button>
        <button type="button" onClick={close}>
          {t('キャンセル')}
        </button>
        <button type="submit" className="primary" disabled={busy || errors.size > 0}>
          OK
        </button>
      </div>
    </FloatingDialog>
  )
}

/** ツアー（gx:Tour）のエディタ。モードレスで、開いたまま地図を操作して視点を決める */
export default function TourEditor() {
  const draft = useTourDraft((s) => s.draft)
  return draft ? createPortal(<Editor key={draft.id} draft={draft} />, document.body) : null
}
