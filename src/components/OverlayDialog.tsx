import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { addOverlayFiles, applyGeoref, canCommitOverlay, chooseOverlayImage, commitOverlayDraft, fitOverlayToScreen, overlayImageFromUrl, setGeorefCrs } from '../kml/entry-actions'
import { CRS_LIST, crsName } from '../kml/crs'
import { M_PER_DEG, minControlPoints, quadFitBox, type BoxSpec, type LngLat, type Quad } from '../kml/georef'
import { geomQuad, IMAGE_ACCEPT, LARGE_IMAGE_PX, type OverlayGeom } from '../kml/image-overlay'
import { fitOf, useOverlayDraft } from '../store/overlayDraftStore'
import FloatingDialog from './FloatingDialog'
import { useKmlStore } from '../store/kmlStore'
import ExtendedDataPanel from './ExtendedDataPanel'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

type Tab = 'general' | 'display' | 'position' | 'data'
const DEFAULT_NAME = '無題 - イメージ オーバーレイ'

/** 読み込み中を示す、くるくる回るアイコン（読み込みが終わると、描かれなくなる） */
const Spinner = () => <span className="ov-spinner" role="status" aria-label={t('読み込み中')} data-testid="overlay-loading" />

/** 文字を入力する欄（Undo / Redo は、その欄の編集に任せる） */
export const isTextField = (t: EventTarget | null) => (t instanceof HTMLInputElement ? !['color', 'range', 'checkbox', 'radio', 'file'].includes(t.type) : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)

/** 数値の入力（途中の "139." などを許す）。数値でなければ null */
const num = (t: string): number | null => (/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t.trim()) && Number.isFinite(Number(t)) ? Number(t) : null)
const fmt = (n: number) => String(Math.round(n * 1e7) / 1e7)

/** 数値の欄。確定（Enter・フォーカスを外す）したときだけ、範囲に反映する（打つたびに、履歴を積まない） */
export function NumField({ label, value, onCommit, range }: { label: string; value: number; onCommit: (n: number) => void; range?: [number, number] }) {
  const [text, setText] = useState(fmt(value))
  useEffect(() => setText(fmt(value)), [value])
  const n = num(text)
  const bad = n === null || (range ? n < range[0] || n > range[1] : false)
  const commit = () => {
    if (!bad && n !== null && Math.abs(n - value) > 1e-12) onCommit(n)
    else setText(fmt(value))
  }
  return (
    <label>
      {label}
      <input
        aria-label={label}
        inputMode="decimal"
        className={bad ? 'invalid' : ''}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
        }}
      />
    </label>
  )
}

/**
 * イメージ オーバーレイ（GroundOverlay）のダイアログ（Google Earth Pro の「新しいイメージ オーバーレイ」）。モードレス（地図を操作できる）。
 * タブ「全般」: 名前・画像（ファイル or URL）・説明。「表示」: 透明度。「位置」: 位置合わせの方法（ハンドル / コントロールポイント）・数値入力。
 * 位置は、地図の上の層（OverlayDraftLayer）でも編集できる。OK で確定、キャンセル（Esc）で破棄。ショートカット: Ctrl/Cmd+Z・Shift+Z = 元に戻す・やり直す
 */
export default function OverlayDialog() {
  const draft = useOverlayDraft((s) => s.draft)
  const [tab, setTab] = useState<Tab>('general')
  const [urlText, setUrlText] = useState('')
  const [error, setError] = useState('')
  const [notes, setNotes] = useState<string[]>([])
  /** 読み込み中の、ファイル選択（どの欄の右端に、くるくるを出すか） */
  const [loading, setLoading] = useState<'file' | 'sidecar' | 'url' | null>(null)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const active = !!draft

  useEffect(() => {
    if (!active) return
    setTab('general')
    setUrlText('')
    setError('')
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const st = useOverlayDraft.getState()
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') return st.cancel()
      if (isTextField(e.target)) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return e.shiftKey ? st.redo() : st.undo()
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        return st.redo()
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
  const st = useOverlayDraft.getState()
  const editing = draft.target.kind === 'edit'
  const canOk = canCommitOverlay(draft) && !busy
  const img = draft.image
  const geom = draft.geom
  const free = draft.free || geom?.kind === 'quad'
  const fit = fitOf(draft)
  const complete = draft.gcps.filter((g) => g.lng !== undefined)
  const need = minControlPoints(draft.gcpModel)

  const nameFromImage = (image: { kind: string; name?: string } | null) => {
    // 名前が既定のままなら、画像のファイル名にする
    const cur = useOverlayDraft.getState().draft
    if (cur && image?.kind === 'file' && image.name && (cur.name === t(DEFAULT_NAME) || cur.name === '')) useOverlayDraft.getState().patch({ name: image.name.replace(/\.[^.]+$/, '') })
  }
  /** 画像・ワールドファイル・.prj をまとめて取り込む */
  const setFiles = async (files: File[], from: 'file' | 'sidecar') => {
    setBusy(true)
    setLoading(from)
    setError('')
    setNotes([])
    try {
      const r = await addOverlayFiles(files)
      setError(r.errors.join('\n'))
      setNotes(r.messages)
      nameFromImage(r.image)
    } finally {
      setBusy(false)
      setLoading(null) // 完了（成功も失敗も）で、くるくるを止める
    }
  }
  const setUrlImage = async (url: string) => {
    setBusy(true)
    setLoading('url')
    setError('')
    setNotes([])
    try {
      const image = await overlayImageFromUrl(url)
      if (!image) {
        setError(t('画像を読み込めません。URL の画像は、取得が許可されていない場合は読み込めません（画像ファイルを選ぶと、確実です）。'))
        return
      }
      chooseOverlayImage(image)
      useOverlayDraft.getState().patch({ georef: null })
    } finally {
      setBusy(false)
      setLoading(null)
    }
  }

  const setBox = (patch: Partial<BoxSpec>) => geom?.kind === 'box' && st.setGeom({ kind: 'box', box: { ...geom.box, ...patch } })
  const setCorner = (i: number, ll: Partial<{ lng: number; lat: number }>) => {
    if (!geom) return
    const q = geomQuad(geom).map((p) => [...p]) as Quad
    q[i] = [ll.lng ?? q[i][0], ll.lat ?? q[i][1]] as LngLat
    st.setGeom({ kind: 'quad', quad: q })
  }
  const toBox = () => {
    if (geom?.kind === 'quad') st.setGeom({ kind: 'box', box: quadFitBox(geom.quad) })
    st.patch({ free: false })
  }
  const geomLabel: Record<OverlayGeom['kind'], string> = { box: t('矩形（LatLonBox）'), quad: t('4 隅（gx:LatLonQuad）') }

  return createPortal(
    <FloatingDialog
      className="placemark-dialog overlay-dialog"
      heading={editing ? t('イメージ オーバーレイの編集') : t('新しいイメージ オーバーレイ')}
      storageKey="kmlearthpro.dialog.edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (canOk && !commitOverlayDraft(draft, data.changed)) window.alert(editing ? t('イメージ オーバーレイを更新できませんでした（レイヤーが削除された可能性があります）') : t('この場所にはイメージ オーバーレイを追加できません（ネットワークリンクの先は編集できません）'))
      }}
    >
      <div className="path-toolbar" role="toolbar" aria-label={t('位置の編集')}>
        <button type="button" onClick={() => st.undo()} disabled={draft.past.length === 0} title={t('元に戻す（Ctrl/Cmd+Z）')} aria-label={t('元に戻す')}>
          {t('↶ 元に戻す')}
        </button>
        <button type="button" onClick={() => st.redo()} disabled={draft.future.length === 0} title={t('やり直す（Ctrl/Cmd+Shift+Z）')} aria-label={t('やり直す')}>
          {t('↷ やり直す')}
        </button>
      </div>
      <div className="pm-tabs" role="tablist">
        {(
          [
            ['general', t('全般')],
            ['display', t('表示')],
            ['position', t('位置')],
            ...(data.table ? [['data', t('拡張データ')] as const] : []),
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'data' && <ExtendedDataPanel data={data} fileName={draft.name} />}
      {tab === 'general' && (
        <div className="pm-body">
          <label>
            {t('名前')}
            <input ref={nameRef} aria-label={t('名前')} value={draft.name} onChange={(e) => st.patch({ name: e.target.value })} />
          </label>
          <fieldset>
            <legend>{t('画像')}</legend>
            <label className="ov-file">
              {t('画像ファイル（png・jpeg・webp・gif・TIFF / GeoTIFF。KMZ に同梱して保存）。ワールドファイル（.pgw・.jgw・.tfw・.wld など）と座標系の .prj も、一緒に選べます')}
              <span className="ov-file-row">
                <input
                  type="file"
                  multiple
                  aria-label={t('画像ファイル')}
                  data-testid="overlay-file"
                  accept={IMAGE_ACCEPT}
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])]
                    e.target.value = '' // 同じファイルを選び直せるように
                    if (files.length) void setFiles(files, 'file')
                  }}
                />
                {loading === 'file' && <Spinner />}
              </span>
            </label>
            {img && (
              <label className="ov-file">
                {t('ワールドファイル・.prj を追加（この画像の座標情報。画像と同じ名前のものを、まとめて選べます）')}
                <span className="ov-file-row">
                  <input
                    type="file"
                    multiple
                    aria-label={t('ワールドファイル・.prj を追加')}
                    data-testid="overlay-sidecar"
                    accept=".wld,.pgw,.pngw,.jgw,.jpgw,.jpegw,.gfw,.gifw,.tfw,.tifw,.tiffw,.wpw,.webpw,.prj"
                    onChange={(e) => {
                      const files = [...(e.target.files ?? [])]
                      e.target.value = ''
                      if (files.length) void setFiles(files, 'sidecar')
                    }}
                  />
                  {loading === 'sidecar' && <Spinner />}
                </span>
              </label>
            )}
            <div className="ov-url">
              <label>
                {t('または 画像の URL')}
                <input aria-label={t('画像の URL')} placeholder="https://…/map.png" value={urlText} onChange={(e) => setUrlText(e.target.value)} />
              </label>
              <button type="button" disabled={!/^https?:\/\//i.test(urlText.trim()) || busy} onClick={() => void setUrlImage(urlText.trim())}>
                {t('読み込む')}
              </button>
              {loading === 'url' && <Spinner />}
            </div>
            {img && (
              <p className="path-hint" data-testid="overlay-image-info">
                {t('{0}（{1} × {2} px）', img.kind === 'file' ? img.name : img.kind === 'url' ? img.url : img.href, img.width, img.height)}
              </p>
            )}
            {draft.georef && (
              <p className="path-hint" data-testid="overlay-georef-info">
                {t('座標情報: {0}（{1}）／ 座標系: {2}', draft.georef.source === 'geotiff' ? 'GeoTIFF' : t('ワールドファイル'), draft.georef.fileName, crsName(draft.georef.crs))}
              </p>
            )}
            {notes.map((n, i) => (
              <p key={i} className="path-hint" data-testid="overlay-note">
                {n}
              </p>
            ))}
            {img && Math.max(img.width, img.height) > LARGE_IMAGE_PX && <p className="path-need">{t('大きな画像（{0} px 超）は、描画が重くなることがあります', LARGE_IMAGE_PX)}</p>}
            {error && (
              <p className="path-need" role="alert">
                {error}
              </p>
            )}
          </fieldset>
          <label>
            {t('説明')}
            <textarea aria-label={t('説明')} value={draft.description} onChange={(e) => st.patch({ description: e.target.value })} rows={4} />
          </label>
        </div>
      )}

      {tab === 'display' && (
        <div className="pm-body">
          <label>
            {t('不透明度（{0}%）', Math.round(draft.opacity * 100))}
            <input type="range" aria-label={t('不透明度')} min={0} max={1} step={0.05} value={draft.opacity} onChange={(e) => st.patch({ opacity: Number(e.target.value) })} />
          </label>
          <p className="path-hint">{t('0% で、画像が見えなくなります。位置を合わせるときは、半透明にして、地図と重ねて確認すると、合わせやすくなります。')}</p>
        </div>
      )}

      {tab === 'position' && (
        <div className="pm-body">
          <div className="ov-modes" role="radiogroup" aria-label={t('位置合わせの方法')}>
            <button type="button" role="radio" aria-checked={draft.mode === 'handles'} className={draft.mode === 'handles' ? 'active' : ''} onClick={() => st.patch({ mode: 'handles' })}>
              {t('ハンドルで合わせる')}
            </button>
            <button type="button" role="radio" aria-checked={draft.mode === 'control-points'} className={draft.mode === 'control-points' ? 'active' : ''} onClick={() => st.patch({ mode: 'control-points' })}>
              {t('コントロールポイントで合わせる')}
            </button>
          </div>
          {draft.georef && (
            <fieldset className="ov-georef" data-testid="overlay-georef">
              <legend>{t('座標情報')}</legend>
              <p className="path-hint">
                {t('{0}（{1}）の座標情報があります。座標系を選ぶと、その座標で、位置を合わせます。', draft.georef.source === 'geotiff' ? 'GeoTIFF' : t('ワールドファイル'), draft.georef.fileName)}
              </p>
              <label>
                {t('座標系')}
                <select
                  aria-label={t('座標系')}
                  data-testid="overlay-crs"
                  value={draft.georef.crs ?? ''}
                  onChange={(e) => {
                    if (!e.target.value) return
                    setError('')
                    void setGeorefCrs(Number(e.target.value)).then((ok) => !ok && setError(t('この座標系では、位置を求められません（値が範囲外です）。座標系を選び直してください')))
                  }}
                >
                  <option value="">{t('（選んでください）')}</option>
                  {[...new Set(CRS_LIST.map((c) => c.group))].map((g) => (
                    <optgroup key={g} label={g}>
                      {CRS_LIST.filter((c) => c.group === g).map((c) => (
                        <option key={c.epsg} value={c.epsg}>
                          {t('{0}（EPSG:{1}）', c.name, c.epsg)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {draft.georef.note && <p className="path-need">{draft.georef.note}</p>}
              {draft.georef.crs == null && <p className="path-need">{t('座標系を選ぶと、位置が決まります')}</p>}
              <div className="ov-actions">
                <button
                  type="button"
                  disabled={draft.georef.crs == null}
                  onClick={() => {
                    setError('')
                    void applyGeoref().then((ok) => !ok && setError(t('座標情報から、位置を求められません（座標系を選び直してください）')))
                  }}
                >
                  {t('座標情報から位置を合わせる')}
                </button>
              </div>
              {error && (
                <p className="path-need" role="alert">
                  {error}
                </p>
              )}
            </fieldset>
          )}
          {!geom && <p className="path-need">{t('先に、「全般」タブで画像を選んでください')}</p>}

          {geom && draft.mode === 'handles' && (
            <>
              <p className="path-hint">{t('地図の上の、隅（拡大縮小）・辺の中点（伸縮）・中心（移動）・上の丸（回転）のハンドルをドラッグして合わせます。')}</p>
              <label className="pm-check">
                <input type="checkbox" aria-label={t('縦横比を保つ')} checked={draft.lockAspect} disabled={free} onChange={(e) => st.patch({ lockAspect: e.target.checked })} />{t(' 縦横比を保つ（隅の拡大縮小）')}
              </label>
              <label className="pm-check">
                <input type="checkbox" aria-label={t('自由変形')} checked={free} onChange={(e) => (e.target.checked ? st.patch({ free: true }) : toBox())} />{t(' 自由変形（4 隅を個別に動かす。台形・平行四辺形）')}
              </label>
              <div className="ov-actions">
                <button type="button" onClick={() => void fitOverlayToScreen()}>
                  {t('画面に合わせる')}
                </button>
                {geom.kind === 'quad' && (
                  <button type="button" onClick={toBox}>
                    {t('矩形に戻す')}
                  </button>
                )}
              </div>
              <p className="path-hint">{t('範囲の形式: {0}', geomLabel[geom.kind])}</p>
              {geom.kind === 'box' ? (
                <div className="ov-grid">
                  <NumField label={t('北（緯度）')} value={geom.box.north} range={[-90, 90]} onCommit={(n) => setBox({ north: n })} />
                  <NumField label={t('南（緯度）')} value={geom.box.south} range={[-90, 90]} onCommit={(n) => setBox({ south: n })} />
                  <NumField label={t('東（経度）')} value={geom.box.east} range={[-180, 180]} onCommit={(n) => setBox({ east: n })} />
                  <NumField label={t('西（経度）')} value={geom.box.west} range={[-180, 180]} onCommit={(n) => setBox({ west: n })} />
                  <NumField label={t('回転（度）')} value={geom.box.rotation} range={[-360, 360]} onCommit={(n) => setBox({ rotation: n })} />
                </div>
              ) : (
                <div className="ov-grid">
                  {([t('左下'), t('右下'), t('右上'), t('左上')] as const).map((name, i) => (
                    <div key={name} className="ov-corner-row">
                      <NumField label={t('{0}の経度', name)} value={geom.quad[i][0]} range={[-180, 180]} onCommit={(n) => setCorner(i, { lng: n })} />
                      <NumField label={t('{0}の緯度', name)} value={geom.quad[i][1]} range={[-90, 90]} onCommit={(n) => setCorner(i, { lat: n })} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {geom && draft.mode === 'control-points' && (
            <>
              <p className="path-hint">
                {t('左上の画像に点を打ち、地図の対応する場所をクリックして、1 組を作ります。{0} 組以上で、位置が自動で決まります（古地図・スキャン画像向け）。', need)}
              </p>
              <label>
                {t('変換の種類')}
                <select aria-label={t('変換の種類')} value={draft.gcpModel} onChange={(e) => st.patch({ gcpModel: e.target.value as 'affine' | 'projective' })}>
                  <option value="affine">{t('アフィン（3 組以上。回転・拡大縮小・ゆがみ）')}</option>
                  <option value="projective">{t('射影（4 組以上。台形のゆがみも）')}</option>
                </select>
              </label>
              <ul className="ov-gcps" data-testid="overlay-gcp-list">
                {draft.gcps.map((g, i) => (
                  <li key={i}>
                    <b>{i + 1}</b>
                    <span>
                      {t('画像 ({0}, {1})', Math.round(g.u), Math.round(g.v))}
                    </span>
                    <span>{g.lng === undefined ? t('← 地図をクリックしてください') : `${g.lng.toFixed(5)}, ${g.lat!.toFixed(5)}`}</span>
                    {g.lng !== undefined && fit && fit.residuals[complete.indexOf(g)] !== undefined && <span className="ov-resid">{t('誤差 {0} m', fit.residuals[complete.indexOf(g)].toFixed(fit.residuals[complete.indexOf(g)] < 10 ? 1 : 0))}</span>}
                    <button type="button" aria-label={t('点 {0} を削除', i + 1)} onClick={() => st.removeGcp(i)}>
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              {complete.length < need && <p className="path-need">{t('あと {0} 組で、位置が決まります', need - complete.length)}</p>}
              {complete.length >= need && !fit && <p className="path-need">{t('点の配置から、位置を決められません（一直線・同じ位置に近い点、または射影で隅が裏返る）。点を足す・動かしてください')}</p>}
              {fit && (
                <p className="path-hint" data-testid="overlay-fit-info">
                  {t('最大の誤差 {0} m（{1}）。範囲の形式: {2}', Math.max(...fit.residuals).toFixed(1), fit.model === 'affine' ? t('アフィン') : t('射影'), geomLabel[geom.kind])}
                </p>
              )}
              <div className="ov-actions">
                <button type="button" disabled={draft.gcps.length === 0} onClick={() => st.clearGcps()}>
                  {t('点をすべて消す')}
                </button>
              </div>
              <p className="path-hint">{t('合わせたあと、「ハンドルで合わせる」に戻して、微調整できます（1 度の誤差は約 {0} m）。', M_PER_DEG.toLocaleString())}</p>
            </>
          )}
        </div>
      )}

      <div className="pm-buttons">
        {!canOk && <span className="path-need">{t('OK には、画像の選択が必要です')}</span>}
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
