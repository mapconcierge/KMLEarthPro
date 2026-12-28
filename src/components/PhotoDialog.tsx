import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { aimPhotoAtPoint, canCommitPhoto, changePhotoShape, choosePhotoImage, commitPhotoDraft, overlayImageFromFile, overlayImageFromUrl, takeCurrentView } from '../kml/entry-actions'
import { fitVolumeToAspect, type FullVolume } from '../kml/photo-geometry'
import type { PhotoGeo } from '../kml/photo-overlay'
import type { PhotoShape } from '../kml/types'
import { usePhotoDraft } from '../store/photoDraftStore'
import { isTextField, NumField } from './OverlayDialog'
import './PhotoDialog.css'
import FloatingDialog from './FloatingDialog'
import { useKmlStore } from '../store/kmlStore'
import ExtendedDataPanel from './ExtendedDataPanel'
import { useDataTable } from './useDataTable'
import { t } from '../i18n'

type Tab = 'general' | 'view' | 'data'
const DEFAULT_NAME = '無題 - フォト オーバーレイ'
const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif'
/** 全周写真の、GPU のテクスチャの上限に近づく寸法（px）。超えると、表示のとき、縮小して貼る */
const PANO_LARGE_PX = 8192
const SHAPE_LABEL: Record<PhotoShape, string> = { rectangle: '矩形（rectangle。平らな写真）', cylinder: '円筒（cylinder。見回す全周写真）', sphere: '球（sphere。見回す全周写真）' }

/**
 * フォト オーバーレイ（PhotoOverlay）のダイアログ（Google Earth Pro の「新しいフォト オーバーレイ」）。モードレス（地図を操作できる）。
 * タブ「全般」: 名前・画像（ファイル or URL）・説明。「視点と視野」: 形状・写真の位置・視点（撮影位置・高さ・向き・傾き・回転）・視野（左右・上下・near）。
 * 位置・視点・視野は、地図の上の層（PhotoDraftLayer）でも編集できる。OK で確定、キャンセル（Esc）で破棄。Ctrl/Cmd+Z・Shift+Z = 元に戻す・やり直す
 */
export default function PhotoDialog() {
  const draft = usePhotoDraft((s) => s.draft)
  const [tab, setTab] = useState<Tab>('general')
  const [urlText, setUrlText] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState<'file' | 'url' | null>(null)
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
      const st = usePhotoDraft.getState()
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
  const st = usePhotoDraft.getState()
  const g = draft.geo
  const img = draft.image
  const rect = g.shape === 'rectangle'
  const aspect = img && img.height > 0 ? img.width / img.height : null
  const editing = draft.target.kind === 'edit'
  const canOk = canCommitPhoto(draft) && loading === null

  const load = async (from: 'file' | 'url', make: () => Promise<ReturnType<typeof overlayImageFromFile> extends Promise<infer T> ? T : never>) => {
    setLoading(from)
    setError('')
    try {
      const image = await make()
      if (!image) {
        setError(t('画像を読み込めません。対応する形式は png・jpeg・webp・gif です。URL の画像は、取得が許可されていない場合も読み込めません（ファイルを選ぶと、確実です）。'))
        return
      }
      choosePhotoImage(image)
      const cur = usePhotoDraft.getState().draft
      if (cur && image.kind === 'file' && (cur.name === t(DEFAULT_NAME) || cur.name === '')) usePhotoDraft.getState().patch({ name: image.name.replace(/\.[^.]+$/, '') })
    } finally {
      setLoading(null) // 完了（成功も失敗も）で、くるくるを止める
    }
  }

  const set = (fn: (g: PhotoGeo) => PhotoGeo) => st.setGeo(fn(g))
  const setCam = (p: Partial<PhotoGeo['camera']>) => set((x) => ({ ...x, camera: { ...x.camera, ...p } }))
  const setPoint = (p: Partial<PhotoGeo['point']>) => set((x) => ({ ...x, point: { ...x.point, ...p }, ...(x.shape !== 'rectangle' ? { camera: { ...x.camera, ...p } } : {}) }))
  const setVol = (p: Partial<FullVolume>) =>
    set((x) => {
      let v = { ...x.volume, ...p }
      if (draft.lockAspect && aspect && x.shape !== 'sphere' && ('leftFov' in p || 'rightFov' in p)) v = fitVolumeToAspect(v, aspect)
      return { ...x, volume: v }
    })

  return createPortal(
    <FloatingDialog
      className="placemark-dialog overlay-dialog photo-dialog"
      heading={editing ? t('フォト オーバーレイの編集') : t('新しいフォト オーバーレイ')}
      storageKey="kmlearthpro.dialog.edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (canOk && !commitPhotoDraft(draft, data.changed)) window.alert(editing ? t('フォト オーバーレイを更新できませんでした（レイヤーが削除された可能性があります）') : t('この場所にはフォト オーバーレイを追加できません（ネットワークリンクの先は編集できません）'))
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
            ['view', t('視点と視野')],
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
            <legend>{t('写真')}</legend>
            <label className="ov-file">
              {t('写真のファイル（png・jpeg・webp・gif。KMZ に同梱して保存）')}
              <span className="ov-file-row">
                <input
                  type="file"
                  aria-label={t('写真のファイル')}
                  data-testid="photo-file"
                  accept={PHOTO_ACCEPT}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = '' // 同じファイルを選び直せるように
                    if (file) void load('file', () => overlayImageFromFile(file))
                  }}
                />
                {loading === 'file' && <span className="ov-spinner" role="status" aria-label={t('読み込み中')} data-testid="photo-loading" />}
              </span>
            </label>
            <div className="ov-url">
              <label>
                {t('または 写真の URL')}
                <input aria-label={t('写真の URL')} placeholder="https://…/photo.jpg" value={urlText} onChange={(e) => setUrlText(e.target.value)} />
              </label>
              <button type="button" disabled={!/^https?:\/\//i.test(urlText.trim()) || loading !== null} onClick={() => void load('url', () => overlayImageFromUrl(urlText.trim()))}>
                {t('読み込む')}
              </button>
              {loading === 'url' && <span className="ov-spinner" role="status" aria-label={t('読み込み中')} data-testid="photo-loading" />}
            </div>
            {img && (
              <p className="path-hint" data-testid="photo-image-info">
                {t('{0}（{1} × {2} px）', img.kind === 'file' ? img.name : img.kind === 'url' ? img.url : img.href, img.width, img.height)}
              </p>
            )}
            {img && !rect && Math.max(img.width, img.height) > PANO_LARGE_PX && <p className="path-need">{t('大きな全周写真（{0} px 超）は、表示のとき、GPU の上限に合わせて縮小して貼ります', PANO_LARGE_PX)}</p>}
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

      {tab === 'view' && (
        <div className="pm-body">
          <label>
            {t('形状')}
            <select aria-label={t('形状')} value={g.shape} onChange={(e) => changePhotoShape(e.target.value as PhotoShape)}>
              {(Object.keys(SHAPE_LABEL) as PhotoShape[]).map((s) => (
                <option key={s} value={s}>
                  {t(SHAPE_LABEL[s])}
                </option>
              ))}
            </select>
          </label>
          <p className="path-hint">
            {t('地図の上の ◎ が写真の位置（地図をクリックしても置けます）{0}。{1}', rect && t('、📷 が撮影位置（視点）、扇形が写真の視野です。扇形の先の丸（向き）・左右の端（視野）もドラッグできます'), !rect && t('全周写真は、写真の位置に立って見回す形（視点 = 写真の位置）です。丸（向き）で、最初に見る向きを決めます。'))}
          </p>
          <div className="ov-actions">
            <button type="button" onClick={() => void takeCurrentView()} title={t('いま見ている地図の位置・高さ・向き・傾きを、視点にする')}>
              {t('いまの地図の視点を取り込む')}
            </button>
            {rect && (
              <button type="button" onClick={() => aimPhotoAtPoint()}>
                {t('写真の位置に向ける')}
              </button>
            )}
          </div>
          <fieldset>
            <legend>{t('写真の位置（写っている場所）')}</legend>
            <div className="ov-grid">
              <NumField label={t('写真の経度')} value={g.point.lng} range={[-180, 180]} onCommit={(n) => setPoint({ lng: n })} />
              <NumField label={t('写真の緯度')} value={g.point.lat} range={[-90, 90]} onCommit={(n) => setPoint({ lat: n })} />
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('視点（写真を見る位置・向き）')}</legend>
            <div className="ov-grid">
              {rect && <NumField label={t('撮影位置の経度')} value={g.camera.lng} range={[-180, 180]} onCommit={(n) => setCam({ lng: n })} />}
              {rect && <NumField label={t('撮影位置の緯度')} value={g.camera.lat} range={[-90, 90]} onCommit={(n) => setCam({ lat: n })} />}
              <NumField label={t('地表からの高さ（m）')} value={g.camera.altitude} range={[0, 100000]} onCommit={(n) => setCam({ altitude: n })} />
              <NumField label={t('向き（度。北 = 0・時計回り）')} value={g.camera.heading} range={[-360, 360]} onCommit={(n) => setCam({ heading: n })} />
              <NumField label={t('傾き（度。真下 = 0・水平 = 90）')} value={g.camera.tilt} range={[0, 180]} onCommit={(n) => setCam({ tilt: n })} />
              <NumField label={t('ロール（度）')} value={g.camera.roll} range={[-180, 180]} onCommit={(n) => setCam({ roll: n })} />
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('視野（写真が視点から占める角度）')}</legend>
            {rect && (
              <label className="pm-check">
                <input type="checkbox" aria-label={t('写真の縦横比を保つ')} checked={draft.lockAspect} onChange={(e) => st.patch({ lockAspect: e.target.checked })} />{t(' 写真の縦横比を保つ（左右の視野を変えると、上下を合わせる）')}
              </label>
            )}
            <div className="ov-grid">
              <NumField label={t('左の視野（度）')} value={g.volume.leftFov} range={[-180, 0]} onCommit={(n) => setVol({ leftFov: n })} />
              <NumField label={t('右の視野（度）')} value={g.volume.rightFov} range={[0, 180]} onCommit={(n) => setVol({ rightFov: n })} />
              <NumField label={t('下の視野（度）')} value={g.volume.bottomFov} range={[-90, 89]} onCommit={(n) => setVol({ bottomFov: n })} />
              <NumField label={t('上の視野（度）')} value={g.volume.topFov} range={[-89, 90]} onCommit={(n) => setVol({ topFov: n })} />
              <NumField label={t('near（m。視点から写真の面まで）')} value={g.volume.near} range={[0, 1e7]} onCommit={(n) => setVol({ near: n })} />
              <NumField label={t('写真の回転（度）')} value={g.rotation} range={[-180, 180]} onCommit={(n) => set((x) => ({ ...x, rotation: n }))} />
            </div>
            {rect && aspect && (
              <div className="ov-actions">
                <button type="button" onClick={() => set((x) => ({ ...x, volume: fitVolumeToAspect(x.volume, aspect) }))}>
                  {t('縦横比から、上下の視野を決める')}
                </button>
              </div>
            )}
          </fieldset>
        </div>
      )}

      <div className="pm-buttons">
        {!canOk && <span className="path-need">{t('OK には、写真の選択が必要です')}</span>}
        <button type="button" disabled={!img} aria-pressed={draft.preview} onClick={() => st.patch({ preview: !draft.preview })} title={t('写真を、ビューアーで確認する（OK のあと、マーカーをクリックしたときと同じ表示）')}>
          {draft.preview ? t('プレビューを閉じる') : t('プレビュー')}
        </button>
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
