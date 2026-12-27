import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ALTITUDE_MODES, isClamp } from '../kml/altitude-mode'
import { commitModelDraft } from '../kml/entry-actions'
import type { AltitudeMode, ModelGeom } from '../kml/types'
import { canCommitModel, chooseModelFiles, MODEL_ACCEPT } from '../store/modelActions'
import { useModelDraft } from '../store/modelDraftStore'
import { isTextField, NumField } from './OverlayDialog'
import './PhotoDialog.css'
import FloatingDialog from './FloatingDialog'
import { useKmlStore } from '../store/kmlStore'
import { useDataTable } from './useDataTable'
import DataTabs from './DataTabs'

/**
 * 3D モデル（KML の <Model>）の追加・編集のダイアログ。モードレス（地図を操作できる）。数値の変更は、すぐ地図に反映する。
 * OK で確定、キャンセル（Esc）で破棄。Ctrl/Cmd+Z・Shift+Z = 元に戻す・やり直す
 */
export default function ModelDialog() {
  const draft = useModelDraft((s) => s.draft)
  const renderError = useModelDraft((s) => s.error)
  const [fileError, setFileError] = useState('')
  const [loading, setLoading] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const active = !!draft

  useEffect(() => {
    if (!active) return
    setFileError('')
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const st = useModelDraft.getState()
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') return st.cancel()
      if (isTextField(e.target) || !mod) return
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return e.shiftKey ? st.redo() : st.undo()
      }
      if (e.key.toLowerCase() === 'y') {
        e.preventDefault()
        st.redo()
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
  const st = useModelDraft.getState()
  const g = draft.geom
  const [lng, lat, alt] = g.coordinates
  const editing = draft.target.kind === 'edit'
  const canOk = canCommitModel(draft) && !loading
  const set = (p: Partial<ModelGeom>) => st.setGeom(p)
  const setCoord = (i: 0 | 1 | 2, n: number) => set({ coordinates: g.coordinates.map((c, k) => (k === i ? n : c)) as ModelGeom['coordinates'] })
  const setScale = (axis: 'x' | 'y' | 'z', n: number) => set({ scale: draft.lockScale ? { x: n, y: n, z: n } : { ...g.scale, [axis]: n } })
  const href = g.link?.href

  return createPortal(
    <FloatingDialog
      className="placemark-dialog overlay-dialog photo-dialog"
      heading={editing ? '3D モデルの編集' : '新しい 3D モデル'}
      storageKey="kmlearthpro.dialog.edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (canOk && !commitModelDraft(draft, data.changed)) window.alert(editing ? '3D モデルを更新できませんでした（レイヤーが削除された可能性があります）' : 'この場所には 3D モデルを追加できません（ネットワークリンクの先は編集できません）')
      }}
    >
      <DataTabs data={data} fileName={draft.name}>
      <div className="path-toolbar" role="toolbar" aria-label="位置の編集">
        <button type="button" onClick={() => st.undo()} disabled={draft.past.length === 0} aria-label="元に戻す" title="元に戻す（Ctrl/Cmd+Z）">
          ↶ 元に戻す
        </button>
        <button type="button" onClick={() => st.redo()} disabled={draft.future.length === 0} aria-label="やり直す" title="やり直す（Ctrl/Cmd+Shift+Z）">
          ↷ やり直す
        </button>
      </div>
      <div className="pm-body">
        <label>
          名前
          <input ref={nameRef} aria-label="名前" value={draft.name} onChange={(e) => st.patch({ name: e.target.value })} />
        </label>
        <fieldset>
          <legend>モデル</legend>
          <label className="ov-file">
            ファイル（.glb を推奨。.gltf・.dae は、バッファとテクスチャも一緒に選ぶ）
            <span className="ov-file-row">
              <input
                type="file"
                multiple
                aria-label="モデルのファイル"
                data-testid="model-files"
                accept={MODEL_ACCEPT}
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])]
                  e.target.value = ''
                  if (!files.length) return
                  setLoading(true)
                  setFileError('')
                  chooseModelFiles(files)
                    .then(setFileError)
                    .catch((err: unknown) => setFileError(err instanceof Error ? err.message : String(err)))
                    .finally(() => setLoading(false))
                }}
              />
              {loading && <span className="ov-spinner" role="status" aria-label="読み込み中" />}
            </span>
          </label>
          {href && (
            <p className="path-hint" data-testid="model-href">
              {href}
            </p>
          )}
          {href && /\.(glb|gltf)$/i.test(href) && <p className="path-hint">glTF / GLB のモデルは、Google Earth Pro では表示されません。</p>}
          {(fileError || renderError) && (
            <p className="path-need" role="alert">
              {fileError || renderError}
            </p>
          )}
        </fieldset>
        <fieldset>
          <legend>位置（地図の ◎ のドラッグ、地図のクリックでも指定できます）</legend>
          <div className="ov-grid">
            <NumField label="経度" value={lng} range={[-180, 180]} onCommit={(n) => setCoord(0, n)} />
            <NumField label="緯度" value={lat} range={[-90, 90]} onCommit={(n) => setCoord(1, n)} />
          </div>
          <label>
            高度モード
            <select aria-label="高度モード" value={g.altitudeMode} onChange={(e) => set({ altitudeMode: e.target.value as AltitudeMode })}>
              {ALTITUDE_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {!isClamp(g.altitudeMode) && <NumField label="高度（m）" value={alt} range={[-12000, 1e7]} onCommit={(n) => setCoord(2, n)} />}
        </fieldset>
        <fieldset>
          <legend>向き（度）</legend>
          <div className="ov-grid">
            <NumField label="heading（北から時計回り）" value={g.heading} range={[-360, 360]} onCommit={(n) => set({ heading: n })} />
            <NumField label="tilt（東西の軸まわり）" value={g.tilt} range={[-180, 180]} onCommit={(n) => set({ tilt: n })} />
            <NumField label="roll（南北の軸まわり）" value={g.roll} range={[-180, 180]} onCommit={(n) => set({ roll: n })} />
          </div>
          {g.tilt < 0 && <p className="path-hint">負の tilt は、KML の XSD の範囲（0〜180）の外です。</p>}
        </fieldset>
        <fieldset>
          <legend>縮尺（1 = モデルの 1 単位が 1 m）</legend>
          <label className="pm-check">
            <input type="checkbox" aria-label="縦横比を固定" checked={draft.lockScale} onChange={(e) => st.patch({ lockScale: e.target.checked })} /> 縦横比を固定
          </label>
          <div className="ov-grid">
            <NumField label="x（東西）" value={g.scale.x} range={[1e-6, 1e6]} onCommit={(n) => setScale('x', n)} />
            <NumField label="y（南北）" value={g.scale.y} range={[1e-6, 1e6]} onCommit={(n) => setScale('y', n)} />
            <NumField label="z（上下）" value={g.scale.z} range={[1e-6, 1e6]} onCommit={(n) => setScale('z', n)} />
          </div>
        </fieldset>
        <label>
          説明
          <textarea aria-label="説明" value={draft.description} onChange={(e) => st.patch({ description: e.target.value })} rows={3} />
        </label>
      </div>
      </DataTabs>
      <div className="pm-buttons">
        {!canOk && <span className="path-need">OK には、モデルの選択が必要です</span>}
        <button type="button" onClick={() => st.cancel()}>
          キャンセル
        </button>
        <button type="submit" disabled={!canOk}>
          OK
        </button>
      </div>
    </FloatingDialog>,
    document.body,
  )
}
