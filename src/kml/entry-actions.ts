import { canCommitModel, DEFAULT_MODEL_NAME, modelOf, startModelDraftAt } from '../store/modelActions'
import { useModelDraft, type ModelDraft, type ModelTarget } from '../store/modelDraftStore'
import { folderOf, folderSubtreeIds, useKmlStore, type KmlEntry } from '../store/kmlStore'
import { removeEntryTree } from './linkManager'
import { writeKmz } from './kmz'
import { withSchemas } from './schema'
import { serializeKml } from './serialize'
import { addFolderAt, insertFeatureAt, moveFeature, removeFeatureAt, updateOverlayAt, updatePhotoAt, updatePlacemarkAt, type PlacemarkPatch, updateModelAt } from './doc-edit'
import { DEFAULT_STYLE_SPEC, newPlacemark, specFromStyle, styleFromSpec } from './placemark-style'
import { useCameraStore } from '../store/cameraStore'
import { useEngineStore } from '../store/engineStore'
import { usePlacemarkDraft, type DraftTarget, type PlacemarkDraft } from '../store/placemarkDraftStore'
import { usePathDraft, type PathDraft, type PathTarget } from '../store/pathDraftStore'
import { DEFAULT_PATH_NAME, DEFAULT_POLYGON_NAME, lineStyleFromSpec, minPoints, newPathPlacemark, newPolygonPlacemark, openRing, pathSpecFromStyle, pointsToCoords, type PathGeomAltitude, type PathPoint, type PathShape } from './path'
import { parseKml } from './parse'
import { mapFeature } from './merge'
import { useClipboard } from '../store/clipboardStore'
import { featureAtPath } from './target'
import { resolveIconHref, resolveStyle, resourceKey } from './style'
import { loadIconSize } from './icon'
import { initialBox } from './georef'
import { colorToOpacity, geomFromOverlay, geomQuad, imageKind, newGroundOverlay, uniqueImagePath, type OverlayGeom } from './image-overlay'
import { crsName, epsgFromPrj } from './crs'
import { defaultCrs, georefGeom, type Georef } from './georef-source'
import { isTiffName, parseWorldFile, sortFiles } from './worldfile'
import { MAX_TIFF_BYTES, TiffError, tiffToPng, type TiffGeo } from './tiff-image'
import { releaseImage, useOverlayDraft, type OverlayImage, type OverlayTarget } from '../store/overlayDraftStore'
import { usePhotoDraft, type PhotoDraft, type PhotoTarget } from '../store/photoDraftStore'
import { aimAtPoint, changeShape, defaultFarM, defaultPhotoGeo, geoFromPhotoOverlay, newPhotoOverlay, volumeForShape } from './photo-overlay'
import { pyramidTopHref } from './photo-geometry'
import { pyramidOf } from './photo-pyramid'
import type { PhotoShape, Placemark } from './types'
import { transplantFeature, type Transplanted } from './transplant'
import type { Folder } from './types'
import type { FeaturePath } from './target'
import type { KmlDocument } from './types'
import { applyDataEdits, type DataEdit } from './data-edit'
import { readPlaylist, writePlaylist } from './tour-edit'
import { pathOf } from './tree-path'
import { useTourDraft, type TourDraft, type TourTarget } from '../store/tourDraftStore'
import { useKmlTourStore } from '../store/kmlTourStore'
import type { Feature, Tour } from './types'
import { t } from '../i18n'

/**
 * レイヤー（読み込んだ KML）を削除する。NetworkLink から取得した派生エントリも一緒に消す（各エンジンの描画は、
 * エントリの消えたことを検知して片付ける）。KMZ の同梱画像の Blob URL は、描画の後始末のあとで解放する
 * （派生エントリは親の Blob URL を共有するので、ルートのときだけ）
 */
export function deleteEntry(id: string): void {
  const entry = useKmlStore.getState().entries.find((e) => e.id === id)
  if (!entry) return
  const urls = entry.parent ? [] : Object.values(entry.resources ?? {})
  removeEntryTree(id)
  if (urls.length > 0) setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 3000)
}

/** 名前と説明を変える（文書のルートにも反映する。描画には影響しないので、エンジンは再描画しない） */
export function updateEntryProperties(entry: KmlEntry, props: { name: string; description: string }): void {
  if (!entry.doc || entry.original) return
  const name = props.name.trim() || entry.name
  const description = props.description.trim() ? props.description : undefined
  useKmlStore.getState().update(entry.id, { name, doc: { ...entry.doc, root: { ...entry.doc.root, name, description } } })
}

/**
 * 文書の構造・名前を変えた編集（doc-edit の結果）を、エントリに反映する。位置（FeaturePath）で参照している各エンジンの描画・
 * NetworkLink の管理を作り直すため、新しい ID のエントリに置き換える（一覧の同じ位置。NetworkLink の先は取り直す）。
 * Cesium は元のファイルから描くので、編集後の文書から KML（同梱ファイルがあれば KMZ）を作り直して渡す。視点は飛ばさない。
 * NetworkLink の先（派生エントリ）は、取得し直すと元に戻るので編集できない（null を返す）
 */
export function editEntryDoc(entry: KmlEntry, doc: KmlDocument, extra?: { files?: Record<string, Uint8Array>; resources?: Record<string, string> }): string | null {
  if (entry.parent || entry.original || !entry.doc) return null
  const kml = serializeKml(doc)
  // 別のレイヤーから移した同梱ファイル・画像（Blob URL）を足す
  const files = extra?.files && Object.keys(extra.files).length > 0 ? { ...entry.files, ...extra.files } : entry.files
  const resources = extra?.resources && Object.keys(extra.resources).length > 0 ? { ...entry.resources, ...extra.resources } : entry.resources
  const archive = !!files && Object.keys(files).length > 0
  const base = entry.name.replace(/\.(kml|kmz)$/i, '') || 'kml'
  const file = archive ? new File([writeKmz(kml, files) as BlobPart], `${base}.kmz`) : new File([kml], `${base}.kml`)
  const id = crypto.randomUUID()
  useKmlStore.getState().replace(entry.id, { ...entry, id, doc, file, files, resources, autoFly: false, lineage: entry.lineage ?? entry.id })
  return id
}

/** パネルのフォルダを、中のレイヤー（と NetworkLink の派生）ごと削除する。KMZ の同梱画像の Blob URL は、描画の後始末のあとで解放する */
export function deleteFolder(id: string): void {
  const { entries, folders, removeFolder } = useKmlStore.getState()
  const ids = folderSubtreeIds(folders, id)
  const urls = entries.filter((e) => !e.parent && ids.has(folderOf(e))).flatMap((e) => Object.values(e.resources ?? {}))
  removeFolder(id)
  if (urls.length > 0) setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 3000)
}

/** KML の中に、新しい空のフォルダ（Folder 要素）を作る。path はそのフォルダを入れる場所（ルートは []）。作れたら新しいエントリの ID */
export function addKmlFolder(entry: KmlEntry, path: FeaturePath, name: string): string | null {
  if (!entry.doc) return null
  const next = addFolderAt(entry.doc, path, name)
  return next ? editEntryDoc(entry, next) : null
}

/** 地物のドラッグ移動の移動元・移動先 */
export interface FeatureMoveFrom {
  entryId: string
  path: FeaturePath
}
export interface FeatureMoveTo {
  entryId: string
  /** 入れ先のフォルダ（レイヤーのルートは []） */
  folderPath: FeaturePath
  /** その位置の手前（null は末尾） */
  index: number | null
}

/** 移した地物の Style・StyleMap を、文書に足す */
const withTransplantedStyles = (doc: KmlDocument, moved: Pick<Transplanted, 'styles' | 'styleMaps' | 'schemas' | 'namespaces'>): KmlDocument => ({
  ...doc,
  root: withSchemas(doc.root, moved.schemas ?? []),
  ...(moved.namespaces ? { namespaces: { ...doc.namespaces, ...moved.namespaces } } : {}),
  styles: { ...doc.styles, ...moved.styles },
  styleMaps: { ...doc.styleMaps, ...moved.styleMaps },
})

/**
 * 地物を、同じレイヤーの別の場所、または別のレイヤーへ移す。NetworkLink の先（派生エントリ）は、動かす側にも動かされる側にもできない。
 * 別のレイヤーへは、地物が参照するスタイル・同梱ファイル・相対 href も一緒に移す（transplant.ts）。移せたら true
 */
export function moveFeatureAction(from: FeatureMoveFrom, to: FeatureMoveTo): boolean {
  const get = (id: string) => useKmlStore.getState().entries.find((e) => e.id === id)
  const src = get(from.entryId)
  const dst = get(to.entryId)
  if (!src?.doc || !dst?.doc || src.parent || dst.parent) return false
  if (src.id === dst.id) {
    const next = moveFeature(src.doc, from.path, to.folderPath, to.index)
    return !!next && !!editEntryDoc(src, next)
  }
  if (from.path.length === 0) return false
  const moved = transplantFeature({ doc: src.doc, files: src.files, base: src.base }, from.path, { doc: dst.doc, files: dst.files })
  if (!moved) return false
  const inserted = insertFeatureAt(dst.doc, to.folderPath, to.index, moved.feature)
  const removed = removeFeatureAt(src.doc, from.path)
  if (!inserted || !removed) return false
  if (!editEntryDoc(dst, withTransplantedStyles(inserted, moved), { files: moved.files, resources: moved.resources })) return false
  // 移動先の置き換えのあと、移動元をストアから引き直して取り除く（移動元は置き換えの影響を受けないが、念のため）
  const srcNow = get(src.id)
  return !!srcNow && !!editEntryDoc(srcNow, removed)
}


/** transplantFeature の結果から、新しい KML レイヤーを作り、パネルのフォルダの末尾に置く（フォルダは、その中身を持つレイヤーに。それ以外は、その 1 つを含むレイヤーに） */
function createLayerFromMoved(moved: Transplanted, folderId: string): string {
  const { add, moveEntry } = useKmlStore.getState()
  const f = moved.feature
  const name = f.name?.trim() || t('(名称なし)')
  const root: Folder = f.kind === 'Folder' || f.kind === 'Document' ? { ...f, kind: 'Document', name } : { kind: 'Document', name, visibility: true, open: true, children: [f] }
  const doc: KmlDocument = { root: withSchemas(root, moved.schemas ?? []), styles: moved.styles, styleMaps: moved.styleMaps, warnings: [], ...(moved.namespaces ? { namespaces: moved.namespaces } : {}) }
  const archive = Object.keys(moved.files).length > 0
  const kml = serializeKml(doc)
  const file = archive ? new File([writeKmz(kml, moved.files) as BlobPart], `${name}.kmz`) : new File([kml], `${name}.kml`)
  const id = crypto.randomUUID()
  add({ id, name, status: 'loaded', doc, file, files: moved.files, resources: moved.resources, base: archive ? { dir: '' } : {}, depth: 0, autoFly: false, folderId })
  moveEntry(id, folderId, null)
  return id
}

/**
 * 地物（Placemark・フォルダなど）を、「場所」パネルのフォルダ（保留・作ったフォルダ）へ移す。パネルのフォルダはレイヤーを入れる入れ物なので、
 * 地物はそのフォルダの末尾に、新しい KML レイヤー（名前は地物の名前。フォルダなら、その中身を持つレイヤー）として置かれ、移動元から取り除かれる
 * （Google Earth Pro で、KML の中の地物を、マイプレイスの別のフォルダへドラッグするのに近い）。
 * 地物が参照するスタイル・同梱ファイル・相対 href は、一緒に移す（transplant.ts）。NetworkLink の先（派生エントリ）の地物は動かせない。移せたら新しいレイヤーの ID
 */
export function moveFeatureToPanelFolder(from: FeatureMoveFrom, folderId: string): string | null {
  const { entries } = useKmlStore.getState()
  const src = entries.find((e) => e.id === from.entryId)
  if (!src?.doc || src.parent || from.path.length === 0) return null
  const emptyDoc: KmlDocument = { root: { kind: 'Document', visibility: true, open: true, children: [] }, styles: {}, styleMaps: {}, warnings: [] }
  const moved = transplantFeature({ doc: src.doc, files: src.files, base: src.base }, from.path, { doc: emptyDoc })
  const removed = removeFeatureAt(src.doc, from.path)
  if (!moved || !removed) return null
  const id = createLayerFromMoved(moved, folderId)
  const srcNow = useKmlStore.getState().entries.find((e) => e.id === src.id)
  if (srcNow) editEntryDoc(srcNow, removed)
  return id
}

/**
 * パネルのフォルダ（子孫フォルダの中も）に入っているすべてのレイヤー（と NetworkLink の派生）を削除する。フォルダ自体は残す。
 * KMZ の同梱画像の Blob URL は、描画の後始末のあとで解放する。消したレイヤーの数を返す
 */
export function clearFolderLayers(id: string): number {
  const { entries, folders } = useKmlStore.getState()
  const ids = folderSubtreeIds(folders, id)
  const roots = entries.filter((e) => !e.parent && ids.has(folderOf(e)))
  for (const e of roots) deleteEntry(e.id)
  return roots.length
}

/**
 * クリップボードの KML ソースを読み直し、貼り付け先の文書に入れられる形にする（スタイル・同梱ファイル・相対 href を持ち込む。
 * KML の `id` 属性は、貼り付けのたびに重複しないよう外す）。クリップボードが空・壊れているときは null
 */
function transplantClip(target: { doc: KmlDocument; files?: Record<string, Uint8Array> }, clip = useClipboard.getState().clip): Transplanted | null {
  if (!clip) return null
  let doc: KmlDocument
  try {
    doc = parseKml(clip.kml)
  } catch {
    return null
  }
  const moved = transplantFeature({ doc, files: clip.files }, [0], target)
  if (!moved) return null
  return { ...moved, feature: mapFeature(moved.feature, (f) => (f.id ? { ...f, id: undefined } : f)) }
}

/**
 * 貼り付け（KML の中）: クリップボードの内容を、KML レイヤーの folderPath のフォルダの index の位置（null は末尾）に入れる。
 * コピーしたのがレイヤー・パネルのフォルダなら、名前つきの Folder として入る。NetworkLink の先（派生エントリ）には貼れない。貼れたら true
 */
export function pasteIntoDoc(entryId: string, folderPath: FeaturePath, index: number | null, clip = useClipboard.getState().clip): boolean {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  if (!entry?.doc || entry.parent) return false
  const moved = transplantClip({ doc: entry.doc, files: entry.files }, clip)
  if (!moved) return false
  const inserted = insertFeatureAt(entry.doc, folderPath, index, moved.feature)
  return !!inserted && !!editEntryDoc(entry, withTransplantedStyles(inserted, moved), { files: moved.files, resources: moved.resources })
}

/**
 * 貼り付け（ツリーの地物の上で）: フォルダなら、その中の末尾に。Placemark など子を持てないものなら、その直後（同じ親の中）に
 */
export function pasteAtFeature(entryId: string, path: FeaturePath): boolean {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && featureAtPath(entry.doc, path)
  if (!f) return false
  if (f.kind === 'Folder' || f.kind === 'Document') return pasteIntoDoc(entryId, path, null)
  return pasteIntoDoc(entryId, path.slice(0, -1), path[path.length - 1] + 1)
}

/**
 * 貼り付け（パネルのフォルダの上で）: そのフォルダの末尾に、新しい KML レイヤーとして置く
 * （名前はコピーした要素の名前。フォルダ・レイヤーのコピーは、その中身を持つレイヤーになる）。置けたら新しいレイヤーの ID
 */
export function pasteIntoPanelFolder(folderId: string): string | null {
  const emptyDoc: KmlDocument = { root: { kind: 'Document', visibility: true, open: true, children: [] }, styles: {}, styleMaps: {}, warnings: [] }
  const moved = transplantClip({ doc: emptyDoc })
  return moved ? createLayerFromMoved(moved, folderId) : null
}

/**
 * 「追加 ▸ 目印」: 地図画面の中心に、目印の下書きを仮置きする（Google Earth Pro の「プレイスマーク」の追加と同じく、ビューの中心にピンが出る）。
 * 中心の地表の点は、いまのエンジンの unproject で求める。求まらないときは、カメラの真下
 */
export async function startPlacemarkDraft(target: DraftTarget): Promise<void> {
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const area = document.querySelector('.map-area')?.getBoundingClientRect()
  let at: { lng: number; lat: number; height: number } | null = null
  if (access?.unproject && area) at = await access.unproject(area.width / 2, area.height / 2)
  if (!at) {
    const pose = access?.get()
    at = { lng: pose?.lng ?? 139.7671, lat: pose?.lat ?? 35.6812, height: 0 }
  }
  usePathDraft.getState().cancel() // パスの編集とは、同時にしない
  usePhotoDraft.getState().cancel()
  useModelDraft.getState().cancel()
  usePlacemarkDraft.getState().start(target, at)
}

/**
 * 目印の下書きを確定する（OK）。KML レイヤー／フォルダの末尾に Point の Placemark を入れる。パネルのフォルダなら、新しい KML レイヤーとして置く。
 * 確定できたら true（下書きを閉じる）。NetworkLink の先など、入れられないときは false
 */
export function commitPlacemarkDraft(draft: PlacemarkDraft, data: DataEdit[] = []): boolean {
  const to = draft.target
  // 既存の Placemark の編集: 名前・説明・（動かしたときだけ）位置・（触ったときだけ）スタイルを、その Placemark へ書く
  if (to.kind === 'edit') {
    const moved = draft.lng !== to.origin.lng || draft.lat !== to.origin.lat
    const ok = applyPlacemarkEdit(to.entryId, to.path, {
      name: draft.name,
      description: draft.description,
      ...(moved ? { position: { lng: draft.lng, lat: draft.lat } } : {}),
      ...(draft.styleTouched ? { style: styleFromSpec(draft.style) } : {}),
      // 高度の指定（開いたときの値のままなら、変わらない）
      altitudeMode: draft.altitudeMode,
      altitude: draft.altitude,
      extrude: draft.extrude,
    }, data)
    if (ok) usePlacemarkDraft.getState().cancel()
    return ok
  }
  const pm = newPlacemark(draft.name.trim() || t('無題 - 目印'), draft.description, draft.lng, draft.lat, draft.style, {
    altitudeMode: draft.altitudeMode,
    extrude: draft.extrude,
    altitude: draft.altitude,
  })
  let ok = false
  if (to.kind === 'doc') {
    const entry = useKmlStore.getState().entries.find((e) => e.id === to.entryId)
    const next = entry?.doc && !entry.parent ? insertFeatureAt(entry.doc, to.folderPath, null, pm) : null
    ok = !!entry && !!next && !!editEntryDoc(entry, next)
  } else {
    createLayerFromMoved({ feature: pm, styles: {}, styleMaps: {}, files: {}, resources: {} }, to.folderId)
    ok = true
  }
  if (ok) usePlacemarkDraft.getState().cancel()
  return ok
}

/** 既存の Placemark のプロパティの編集を確定する（名前・説明・Point の位置・スタイル）。反映できたら true */
export function applyPlacemarkEdit(entryId: string, path: FeaturePath, patch: PlacemarkPatch, data: DataEdit[] = []): boolean {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const next = entry?.doc ? updatePlacemarkAt(entry.doc, path, patch) : null
  return !!entry && !!next && !!editEntryDoc(entry, applyDataEdits(next, data))
}

/**
 * 既存の Point の Placemark のプロパティを開く（編集モード）。「追加 ▸ 目印」と同じダイアログ・同じピンで、ピンを地図上でドラッグして位置を変えられる
 * （ピンは、その Placemark の位置に重なって出る。元の Placemark は、OK するまで元の位置に描かれたまま）。
 * NetworkLink の先（編集できない）・Point でないものは、false（呼び出し側が読み取り専用のダイアログを出す）
 */
export async function startPlacemarkEdit(entryId: string, path: FeaturePath): Promise<boolean> {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && !entry.parent ? featureAtPath(entry.doc, path) : undefined
  if (!f || f.kind !== 'Placemark' || f.geometry?.type !== 'Point') return false
  const [lng, lat] = f.geometry.coordinates
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const height = (await access?.groundHeight?.(lng, lat)) ?? 0
  usePathDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
  useModelDraft.getState().cancel()
  usePlacemarkDraft.getState().startEdit(
    { kind: 'edit', entryId, path, origin: { lng, lat } },
    {
      name: f.name ?? '',
      description: f.description ?? '',
      lng,
      lat,
      height,
      // 共有スタイル（styleUrl・StyleMap の normal）も含めて読む。インラインの Style だけだと、Google Earth などの KML は既定値に戻る
      style: specFromStyle(entry?.doc ? resolveStyle(entry.doc, f) : f.style) ?? DEFAULT_STYLE_SPEC(),
      altitudeMode: f.geometry.altitudeMode,
      altitude: f.geometry.coordinates[2] ?? 0,
      extrude: f.geometry.extrude,
    },
  )
  return true
}

/**
 * 「追加 ▸ パス」: パスの下書きを始める（点は無い。Google Earth Pro 同様、地図をクリックして点を置く）。目印の下書きは破棄する
 */
export function startPathDraft(target: PathTarget, shape: PathShape = 'line'): void {
  usePlacemarkDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
  useModelDraft.getState().cancel()
  usePathDraft.getState().start(target, { shape })
}

/** パス・ポリゴンの下書きの OK の条件: 点が、線は 2 つ以上、ポリゴンは 3 つ以上 */
export const canCommitPath = (draft: Pick<PathDraft, 'points' | 'shape'>): boolean => draft.points.length >= minPoints(draft.shape)

/**
 * パスの下書きを確定する（OK）。KML レイヤー／フォルダの末尾に、LineString の Placemark を入れる。パネルのフォルダなら、新しい KML レイヤーとして置く。
 * 既存の LineString の編集は、その Placemark の座標・名前・説明・（触ったときだけ）スタイルを書き換える。
 * 点が 2 つ未満・先が編集できない（NetworkLink の先）ときは false（下書きは残る）
 */
export function commitPathDraft(draft: PathDraft, data: DataEdit[] = []): boolean {
  if (!canCommitPath(draft)) return false
  const to = draft.target
  const name = draft.name.trim() || t(draft.shape === 'polygon' ? DEFAULT_POLYGON_NAME : DEFAULT_PATH_NAME)
  const make = () => (draft.shape === 'polygon' ? newPolygonPlacemark : newPathPlacemark)(name, draft.description, draft.points, draft.style, draft.geom)
  let ok = false
  if (to.kind === 'edit') {
    ok = applyPlacemarkEdit(to.entryId, to.path, {
      name: draft.name,
      description: draft.description,
      coordinates: pointsToCoords(draft.points),
      // 高度の指定（開いたときの値のままなら、変わらない。altitude が null なら、各点の元の高度を保つ）
      altitudeMode: draft.geom.altitudeMode,
      extrude: draft.geom.extrude,
      tessellate: draft.geom.tessellate,
      ...(draft.geom.altitude === null ? {} : { altitude: draft.geom.altitude }),
      ...(draft.styleTouched ? { style: lineStyleFromSpec(draft.style, draft.shape) } : {}),
    }, data)
  } else if (to.kind === 'doc') {
    const entry = useKmlStore.getState().entries.find((e) => e.id === to.entryId)
    const pm = make()
    const next = entry?.doc && !entry.parent ? insertFeatureAt(entry.doc, to.folderPath, null, pm) : null
    ok = !!entry && !!next && !!editEntryDoc(entry, next)
  } else {
    createLayerFromMoved({ feature: make(), styles: {}, styleMaps: {}, files: {}, resources: {} }, to.folderId)
    ok = true
  }
  if (ok) usePathDraft.getState().cancel()
  return ok
}

/**
 * 既存の LineString・Polygon の Placemark のプロパティを開く（パス・ポリゴンの編集）。同じダイアログ・同じ層で、点の追加・移動・挿入・削除ができる
 * （元の線は、OK するまで元の位置に描かれたまま）。NetworkLink の先・LineString でないものは false
 */
export async function startPathEdit(entryId: string, path: FeaturePath): Promise<boolean> {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && !entry.parent ? featureAtPath(entry.doc, path) : undefined
  if (!f || f.kind !== 'Placemark' || (f.geometry?.type !== 'LineString' && f.geometry?.type !== 'Polygon')) return false
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const shape: PathShape = f.geometry.type === 'Polygon' ? 'polygon' : 'line'
  // ポリゴンは外周だけを編集する（閉じた輪の、最後の重複点は除く。内側の輪は、そのまま保つ）
  const coords = f.geometry.type === 'Polygon' ? openRing(f.geometry.outer) : f.geometry.coordinates
  // 画面位置（project）に使う、各点の地表の高さ。点が多いときは、先頭の点の高さで代用する（取得の負荷を抑える）
  const heights = access?.groundHeight && coords.length <= 300 ? await Promise.all(coords.map(([lng, lat]) => access.groundHeight!(lng, lat))) : coords.map(() => 0)
  const points: PathPoint[] = coords.map(([lng, lat, altitude], i) => ({ lng, lat, height: heights[i] ?? 0, altitude }))
  usePlacemarkDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
  // 高度の指定: 全点が同じ高度ならその値、点ごとに違うなら null（触らなければ、各点の元の高度を保つ）
  const zs = new Set(coords.map((c) => c[2] ?? 0))
  const geom: PathGeomAltitude = {
    altitudeMode: f.geometry.altitudeMode,
    extrude: f.geometry.extrude,
    tessellate: f.geometry.tessellate,
    altitude: zs.size === 1 ? [...zs][0] : null,
  }
  useModelDraft.getState().cancel()
  usePathDraft.getState().start({ kind: 'edit', entryId, path }, { shape, name: f.name ?? '', description: f.description ?? '', points, style: pathSpecFromStyle(resolveStyle(entry!.doc!, f)) ?? undefined, geom })
  return true
}


// ---- イメージ オーバーレイ（GroundOverlay）----

/** 選んだ画像ファイルから、下書きの画像を作る（Blob URL を作る。対応しない形式・読めない画像は null） */
export async function overlayImageFromFile(file: File): Promise<OverlayImage | null> {
  const kind = imageKind(file.name, file.type)
  if (!kind) return null
  const bytes = new Uint8Array(await file.arrayBuffer())
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: kind.mime }))
  const size = await loadIconSize(url)
  if (!size) {
    URL.revokeObjectURL(url)
    return null
  }
  return { kind: 'file', name: file.name, mime: kind.mime, bytes, url, width: size.width, height: size.height }
}

/** URL の画像から、下書きの画像を作る（読み込めなければ null。CORS・COEP の制約を受ける） */
export async function overlayImageFromUrl(url: string): Promise<OverlayImage | null> {
  const size = await loadIconSize(url)
  return size ? { kind: 'url', url, width: size.width, height: size.height } : null
}

export interface OverlayFilesResult {
  /** 新しく選ばれた画像（無ければ null） */
  image: OverlayImage | null
  /** 利用者に伝える、うまくいったこと・次にすること */
  messages: string[]
  /** 利用者に伝える、読み込めなかったこと */
  errors: string[]
}

const UNSUPPORTED_FILES =
  '読み込めるのは、画像（png・jpeg・webp・gif・TIFF / GeoTIFF）、ワールドファイル（.wld・.pgw・.jgw・.tfw・.gfw など）、座標系の .prj です。URL の画像は、取得が許可されていない場合も読み込めません。'

/**
 * 選んだファイル（画像・ワールドファイル・.prj をまとめて）を、下書きに取り込む。
 * - 画像: png・jpeg・webp・gif はそのまま。TIFF / GeoTIFF は、PNG にして同梱する（GeoTIFF の座標情報も読む）
 * - ワールドファイル: 画像（いま選んでいるもの・同時に選んだもの）の座標情報になる。座標系は、.prj（WKT）から。無ければ、値が度に見えるときだけ 4326、
 *   そうでなければ、利用者が選ぶ（誤った座標系で、遠くに置かない）
 * 座標系が決まると、位置を自動で合わせる（履歴に 1 手）
 */
export async function addOverlayFiles(files: File[]): Promise<OverlayFilesResult> {
  const out: OverlayFilesResult = { image: null, messages: [], errors: [] }
  const draft0 = useOverlayDraft.getState().draft
  if (!draft0 || files.length === 0) return out
  const cur0 = draft0.image
  const sorted = sortFiles(files, cur0?.kind === 'file' ? cur0.name : undefined)
  if (!sorted.image && !sorted.world && !sorted.prj) {
    out.errors.push(t(UNSUPPORTED_FILES))
    return out
  }

  // 画像
  let image: OverlayImage | null = null
  let tiffGeo: { geo: TiffGeo | null; geoNote?: string } | null = null
  if (sorted.image) {
    const f = sorted.image
    if (isTiffName(f.name)) {
      try {
        if (f.size > MAX_TIFF_BYTES) throw new TiffError(t('ファイルが大きすぎます（{0} MB。上限は {1} MB）', (f.size / 1024 / 1024).toFixed(1), MAX_TIFF_BYTES / 1024 / 1024))
        const png = await tiffToPng(await f.arrayBuffer())
        const url = URL.createObjectURL(new Blob([png.png as BlobPart], { type: 'image/png' }))
        image = { kind: 'file', name: `${f.name.replace(/\.[^.]+$/, '')}.png`, mime: 'image/png', bytes: png.png, url, width: png.width, height: png.height }
        tiffGeo = { geo: png.geo, geoNote: png.geoNote }
        out.messages.push(t('{0} を PNG に変換しました（{1} × {2} px）', f.name, png.width, png.height))
      } catch (e) {
        out.errors.push(e instanceof TiffError ? `${f.name}: ${e.message}` : t('{0} を読み込めません', f.name))
      }
    } else {
      image = await overlayImageFromFile(f)
      if (!image) out.errors.push(t('{0} を読み込めません。{1}', f.name, t(UNSUPPORTED_FILES)))
    }
    if (!image) return out // 画像が読めないときは、ほかのファイルも使わない
    chooseOverlayImage(image)
    out.image = image
  }
  const draft = useOverlayDraft.getState().draft
  const img = draft?.image
  if (!draft) return out

  // 座標情報。新しい画像を選んだら、前の画像の座標情報は捨てる
  let georef: Georef | null = image ? null : draft.georef
  if (image && tiffGeo?.geo) {
    const g = tiffGeo.geo
    georef = { source: 'geotiff', fileName: sorted.image!.name, params: g.params, crs: g.epsg, width: image.width, height: image.height, note: g.note }
  } else if (tiffGeo?.geoNote) out.messages.push(tiffGeo.geoNote)
  let freshWorld = false
  if (sorted.world) {
    if (!img) out.errors.push(t('{0}: 先に画像を選んでください', sorted.world.name))
    else {
      const params = parseWorldFile(await sorted.world.text())
      if (!params) out.errors.push(t('{0} を読めません（ワールドファイルは、6 行の数値です）', sorted.world.name))
      else {
        georef = { source: 'worldfile', fileName: sorted.world.name, params, crs: null, width: img.width, height: img.height }
        freshWorld = true
      }
    }
  }
  if (sorted.prj) {
    if (!georef) out.errors.push(t('{0}: 座標系は、ワールドファイルか GeoTIFF の座標情報があるときに使えます', sorted.prj.name))
    else {
      const epsg = epsgFromPrj(await sorted.prj.text())
      if (epsg != null) {
        georef = { ...georef, crs: epsg, note: undefined }
        out.messages.push(t('{0} の座標系: {1}', sorted.prj.name, crsName(epsg)))
      } else {
        georef = { ...georef, crs: null, note: t('{0} の座標系は、内蔵の一覧にありません。近い座標系を選んでください', sorted.prj.name) }
        freshWorld = false
      }
    }
  } else if (freshWorld && georef) {
    // .prj が無いワールドファイル: 値が度に見えるときだけ 4326
    const crs = defaultCrs(georef.params, georef.width, georef.height)
    georef = { ...georef, crs, note: crs == null ? t('座標系の情報（.prj）がありません。座標系を選んでください') : undefined }
  }
  useOverlayDraft.getState().patch({ georef })
  if (georef) {
    if (georef.crs != null) {
      if (await applyGeoref()) out.messages.push(t('{0} の座標情報で、位置を合わせました（{1}）', georef.fileName, crsName(georef.crs)))
      else out.errors.push(t('{0} の座標情報から、位置を求められません（座標系 {1} に合わない値です。座標系を選び直してください）', georef.fileName, crsName(georef.crs)))
    } else out.messages.push(t('{0}: {1}（「位置」タブ）', georef.fileName, georef.note ?? t('座標系を選ぶと、位置が決まります')))
  }
  return out
}

/** 範囲が収まるように、いまのエンジンのカメラを、真上から、その中心へ */
function flyToGeom(geom: OverlayGeom): void {
  const q = geomQuad(geom)
  const lngs = q.map((c) => c[0])
  const lats = q.map((c) => c[1])
  const lng = (Math.min(...lngs) + Math.max(...lngs)) / 2
  const lat = (Math.min(...lats) + Math.max(...lats)) / 2
  const wM = (Math.max(...lngs) - Math.min(...lngs)) * 111_320 * Math.cos((lat * Math.PI) / 180)
  const hM = (Math.max(...lats) - Math.min(...lats)) * 110_540
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  void access?.set({ lng, lat, height: Math.max(wM, hM, 50) * 1.6, heading: 0, pitch: -90, roll: 0 })
}

/**
 * 座標情報から、位置を合わせる（履歴に 1 手）。座標系が未定・求められないときは false。合わせたら、その範囲へカメラを動かす
 * （座標情報の位置は、いまの画面から遠いことが多い）
 */
export async function applyGeoref(): Promise<boolean> {
  const d = useOverlayDraft.getState().draft
  if (!d?.georef) return false
  const geom = await georefGeom(d.georef)
  const cur = useOverlayDraft.getState().draft
  if (!geom || !cur || cur.georef !== d.georef) return false // 求められない・待つ間に閉じた／座標情報が変わった
  const st = useOverlayDraft.getState()
  if (cur.mode === 'control-points') st.patch({ mode: 'handles' })
  st.setGeom(geom)
  st.patch({ free: geom.kind === 'quad' })
  flyToGeom(geom)
  return true
}

/** 座標系を選ぶ（座標情報の座標系を決め、位置を合わせる）。合わなければ false */
export async function setGeorefCrs(epsg: number): Promise<boolean> {
  const d = useOverlayDraft.getState().draft
  if (!d?.georef) return false
  useOverlayDraft.getState().patch({ georef: { ...d.georef, crs: epsg, note: undefined } })
  return applyGeoref()
}

/**
 * 下書きの画像を選ぶ。最初の 1 枚は、画面の中心に、画像の縦横比で置く（範囲がまだ無いとき）。範囲がすでにあれば、位置は変えない
 * （選び直しで、合わせた位置を失わない）。前のファイルの Blob URL は解放する
 */
export function chooseOverlayImage(image: OverlayImage): void {
  const { draft } = useOverlayDraft.getState()
  if (!draft) return releaseImage(image)
  if (draft.image && draft.image !== image) releaseImage(draft.image)
  const aspect = image.height > 0 ? image.width / image.height : 1
  const geom = draft.geom ?? { kind: 'box' as const, box: initialBox([draft.anchor.lng, draft.anchor.lat], draft.anchor.widthDeg, aspect) }
  useOverlayDraft.setState({ draft: { ...draft, image, geom } })
}

/**
 * 「追加 ▸ イメージ オーバーレイ」: 下書きを始める（画像はまだ無い）。画面の中心と、画面の幅の約 60% の経度の幅を、いまのエンジンの
 * unproject で求めておく（画像を選んだとき、そこに置く）。目印・パスの下書きは破棄する
 */
/** 画面の中心の地表（経緯度）と、画面の幅の約 60% の経度の幅（度）。いまのエンジンの unproject で求める。求まらないときは、カメラの真下 */
async function screenAnchor(): Promise<{ lng: number; lat: number; widthDeg: number }> {
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const area = document.querySelector('.map-area')?.getBoundingClientRect()
  let center: { lng: number; lat: number } | null = null
  let widthDeg = 0.01
  if (access?.unproject && area) {
    center = await access.unproject(area.width / 2, area.height / 2)
    const left = await access.unproject(area.width * 0.2, area.height / 2)
    const right = await access.unproject(area.width * 0.8, area.height / 2)
    if (left && right && Math.abs(right.lng - left.lng) > 0) widthDeg = Math.abs(right.lng - left.lng)
  }
  if (!center) {
    const pose = access?.get()
    center = { lng: pose?.lng ?? 139.7671, lat: pose?.lat ?? 35.6812 }
  }
  return { lng: center.lng, lat: center.lat, widthDeg }
}

export async function startOverlayDraft(target: OverlayTarget): Promise<void> {
  const anchor = await screenAnchor()
  usePlacemarkDraft.getState().cancel()
  usePathDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
  useModelDraft.getState().cancel()
  useOverlayDraft.getState().start(target, anchor)
}

/** 「画面に合わせる」: 画像を、いまの画面の中心に、画面の幅の約 60% で、縦横比のまま置き直す（矩形・回転なし。履歴に積む） */
export async function fitOverlayToScreen(): Promise<void> {
  const anchor = await screenAnchor()
  const d = useOverlayDraft.getState().draft
  if (!d?.image) return
  const aspect = d.image.height > 0 ? d.image.width / d.image.height : 1
  useOverlayDraft.setState({ draft: { ...d, anchor, free: false } })
  useOverlayDraft.getState().setGeom({ kind: 'box', box: initialBox([anchor.lng, anchor.lat], anchor.widthDeg, aspect) })
}

/** 下書きの確定後に、下書きだけを閉じる（画像の Blob URL は、文書の resources が使うので、解放しない） */
const finishOverlayDraft = () => useOverlayDraft.setState({ draft: null })

/** 確定できるか: 画像が選ばれ、範囲があり、（既存の編集でなければ）名前がある */
export const canCommitOverlay = (d: { image: unknown; geom: unknown }): boolean => !!d.image && !!d.geom

/**
 * 下書きを確定する（OK）。KML レイヤー／フォルダの末尾に GroundOverlay を入れる（パネルのフォルダなら、新しい KML レイヤー）。
 * ファイルの画像は、KMZ の同梱ファイル（files/名前）にして保存し、Blob URL を resources に入れる。URL の画像は、そのまま参照。
 * 既存の編集は、その GroundOverlay を書き換える。確定できない（画像なし・NetworkLink の先）ときは false（下書きは残る）
 */
export function commitOverlayDraft(draft: NonNullable<ReturnType<typeof useOverlayDraft.getState>['draft']>, data: DataEdit[] = []): boolean {
  if (!draft.image || !draft.geom) return false
  const to = draft.target
  const entry = to.kind !== 'panel' ? useKmlStore.getState().entries.find((e) => e.id === to.entryId) : undefined
  if (to.kind !== 'panel' && (!entry?.doc || entry.parent)) return false
  const img = draft.image
  const files: Record<string, Uint8Array> = {}
  const resources: Record<string, string> = {}
  let href: string
  if (img.kind === 'file') {
    href = uniqueImagePath(img.name, entry?.files)
    files[href] = img.bytes
    resources[href] = img.url
  } else href = img.kind === 'url' ? img.url : img.href
  const name = draft.name.trim() || t('無題 - イメージ オーバーレイ')
  if (to.kind === 'edit') {
    const next = updateOverlayAt(entry!.doc!, to.path, { name: draft.name, description: draft.description, geom: draft.geom, opacity: draft.opacity, ...(img.kind === 'existing' ? {} : { href }) })
    if (!next || !editEntryDoc(entry!, applyDataEdits(next, data), { files, resources })) return false
  } else {
    const overlay = newGroundOverlay({ name, description: draft.description, href, opacity: draft.opacity, geom: draft.geom })
    if (to.kind === 'doc') {
      const next = insertFeatureAt(entry!.doc!, to.folderPath, null, overlay)
      if (!next || !editEntryDoc(entry!, next, { files, resources })) return false
    } else {
      createLayerFromMoved({ feature: overlay, styles: {}, styleMaps: {}, files, resources }, to.folderId)
    }
  }
  finishOverlayDraft()
  return true
}

/**
 * 既存の GroundOverlay のプロパティを開く（イメージ オーバーレイの編集）。同じダイアログ・同じ層で、位置を直せる。
 * NetworkLink の先・GroundOverlay でない・範囲を持たないものは false
 */
export async function startOverlayEdit(entryId: string, path: FeaturePath): Promise<boolean> {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && !entry.parent ? featureAtPath(entry.doc, path) : undefined
  if (!f || f.kind !== 'GroundOverlay') return false
  const geom = geomFromOverlay(f)
  if (!geom || !f.href) return false
  const url = resolveIconHref(f.href, entry!.resources, entry!.base?.url)
  const size = url ? await loadIconSize(url) : null
  usePlacemarkDraft.getState().cancel()
  usePathDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
  useModelDraft.getState().cancel()
  useOverlayDraft.getState().start(
    { kind: 'edit', entryId, path },
    { lng: 0, lat: 0, widthDeg: 0.01 },
    {
      name: f.name ?? '',
      description: f.description ?? '',
      geom,
      opacity: colorToOpacity(f.color),
      image: { kind: 'existing', href: f.href, url: url ?? f.href, width: size?.width ?? 0, height: size?.height ?? 0 },
    },
  )
  return true
}

// ---- フォト オーバーレイ（PhotoOverlay）----

/** 「追加 ▸ フォト オーバーレイ」: 下書きを始める（画像はまだ無い）。写真の位置は、画面の中心。ほかの編集の下書きは破棄する */
export async function startPhotoDraft(target: PhotoTarget): Promise<void> {
  const anchor = await screenAnchor()
  usePlacemarkDraft.getState().cancel()
  usePathDraft.getState().cancel()
  useOverlayDraft.getState().cancel()
  useModelDraft.getState().cancel()
  usePhotoDraft.getState().start(target, anchor, defaultPhotoGeo(anchor, 4 / 3))
}

/**
 * 写真の画像を選ぶ。最初の画像（または、縦横比が変わったとき）は、視体積を、その縦横比で作り直す（矩形・円筒）。
 * 前の画像の Blob URL は解放する
 */
export function choosePhotoImage(image: OverlayImage): void {
  const d = usePhotoDraft.getState().draft
  if (!d) return releaseImage(image)
  if (d.image && d.image !== image) releaseImage(d.image)
  const aspect = image.height > 0 ? image.width / image.height : 4 / 3
  const prev = d.image && d.image.height > 0 ? d.image.width / d.image.height : null
  const reset = prev === null || Math.abs(prev - aspect) / aspect > 0.01
  usePhotoDraft.setState({ draft: { ...d, image, geo: reset ? { ...d.geo, volume: volumeForShape(d.geo.shape, aspect) } : d.geo } })
}

const photoAspect = (d: PhotoDraft) => (d.image && d.image.height > 0 ? d.image.width / d.image.height : 4 / 3)

/** 形状を変える（履歴に 1 手）: 視体積をその形状の既定に。球・円筒は、視点を写真の位置に */
export function changePhotoShape(shape: PhotoShape): void {
  const d = usePhotoDraft.getState().draft
  if (d && shape !== d.geo.shape) usePhotoDraft.getState().setGeo(changeShape(d.geo, shape, photoAspect(d), defaultFarM(d.anchor)))
}

/** 視点から、写真の位置の方を向く（履歴に 1 手） */
export function aimPhotoAtPoint(): void {
  const d = usePhotoDraft.getState().draft
  if (d) usePhotoDraft.getState().setGeo(aimAtPoint(d.geo))
}

/** いまの地図の見え方（カメラ）を、写真の視点（位置・高さ・向き・傾き・回転）として取り込む（履歴に 1 手）。取れなければ false */
export async function takeCurrentView(): Promise<boolean> {
  const d = usePhotoDraft.getState().draft
  const access = useCameraStore.getState().access[useEngineStore.getState().engine]
  const pose = access?.get()
  if (!d || !pose) return false
  const ground = (await access?.groundHeight?.(pose.lng, pose.lat)) ?? 0
  const cur = usePhotoDraft.getState().draft
  if (!cur) return false
  const g = cur.geo
  const camera = {
    lng: pose.lng,
    lat: pose.lat,
    altitude: Math.max(0.5, Math.round((pose.height - ground) * 10) / 10),
    heading: ((pose.heading % 360) + 360) % 360,
    tilt: Math.min(180, Math.max(0, pose.pitch + 90)),
    roll: pose.roll ?? 0,
  }
  usePhotoDraft.getState().setGeo({ ...g, camera, ...(g.shape !== 'rectangle' ? { point: { lng: pose.lng, lat: pose.lat } } : {}) })
  return true
}

export const canCommitPhoto = (d: { image: unknown }): boolean => !!d.image

/**
 * フォト オーバーレイの下書きを確定する（OK）。KML レイヤー／フォルダの末尾に PhotoOverlay を入れる（パネルのフォルダなら、新しい KML レイヤー）。
 * ファイルの画像は、KMZ の同梱ファイル（files/名前）にして保存する。URL の画像は、そのまま参照。確定できない（画像なし・NetworkLink の先）ときは false
 */
export function commitPhotoDraft(draft: PhotoDraft, data: DataEdit[] = []): boolean {
  if (!draft.image) return false
  const to = draft.target
  const entry = to.kind !== 'panel' ? useKmlStore.getState().entries.find((e) => e.id === to.entryId) : undefined
  if (to.kind !== 'panel' && (!entry?.doc || entry.parent)) return false
  const img = draft.image
  const files: Record<string, Uint8Array> = {}
  const resources: Record<string, string> = {}
  let href: string
  if (img.kind === 'file') {
    href = uniqueImagePath(img.name, entry?.files)
    files[href] = img.bytes
    resources[href] = img.url
  } else href = img.kind === 'url' ? img.url : img.href
  const name = draft.name.trim() || t('無題 - フォト オーバーレイ')
  if (to.kind === 'edit') {
    // 触っていない視点（と、既存の写真）は、文書のまま保つ。写真は、選び直したとき（ファイル・URL）だけ置き換える
    const cameraChanged = !draft.origin || JSON.stringify(draft.origin.camera) !== JSON.stringify(draft.geo.camera)
    const g = draft.geo
    const next = updatePhotoAt(entry!.doc!, to.path, {
      name: draft.name,
      description: draft.description,
      shape: g.shape,
      point: g.point,
      volume: g.volume,
      rotation: g.rotation,
      ...(cameraChanged ? { camera: g.camera } : {}),
      ...(img.kind === 'existing' ? {} : { href }),
    })
    if (!next || !editEntryDoc(entry!, applyDataEdits(next, data), { files, resources })) return false
  } else {
    const photo = newPhotoOverlay({ name, description: draft.description, href, geo: draft.geo })
    if (to.kind === 'doc') {
      const next = insertFeatureAt(entry!.doc!, to.folderPath, null, photo)
      if (!next || !editEntryDoc(entry!, next, { files, resources })) return false
    } else {
      createLayerFromMoved({ feature: photo, styles: {}, styleMaps: {}, files, resources }, to.folderId)
    }
  }
  usePhotoDraft.setState({ draft: null }) // 画像の Blob URL は、文書の resources が使うので解放しない
  return true
}

/**
 * 既存の PhotoOverlay のプロパティを開く（フォト オーバーレイの編集）。同じダイアログ・同じ層で、写真・位置・視点・視野を直せる。
 * NetworkLink の先（編集できない）・PhotoOverlay でない・位置（Point）が無いものは false
 */
export async function startPhotoEdit(entryId: string, path: FeaturePath): Promise<boolean> {
  const entry = useKmlStore.getState().entries.find((e) => e.id === entryId)
  const f = entry?.doc && !entry.parent ? featureAtPath(entry.doc, path) : undefined
  if (!f || f.kind !== 'PhotoOverlay') return false
  const anchor = await screenAnchor()
  const geo = geoFromPhotoOverlay(f, anchor.widthDeg)
  if (!geo) return false
  const url = f.href ? resolveIconHref(pyramidTopHref(f.href), entry!.resources, entry!.base?.url) : undefined
  // ImagePyramid の写真の大きさは原寸（レベル 0 のタイルは、余白を含むので、縦横比に使えない）
  const size = pyramidOf(f.imagePyramid, f.href) ?? (url ? await loadIconSize(url) : null)
  usePlacemarkDraft.getState().cancel()
  usePathDraft.getState().cancel()
  useOverlayDraft.getState().cancel()
  useModelDraft.getState().cancel()
  usePhotoDraft.getState().start({ kind: 'edit', entryId, path }, { ...anchor, lng: geo.point.lng, lat: geo.point.lat }, geo, {
    name: f.name ?? '',
    description: f.description ?? '',
    origin: geo,
    image: f.href ? { kind: 'existing', href: f.href, url: url ?? f.href, width: size?.width ?? 0, height: size?.height ?? 0 } : null,
  })
  return true
}

// ---- 3D モデル（<Model>）----

/** 「追加 ▸ 3Dモデル」: 下書きを始める（ファイルはまだ無い）。位置は画面の中心。ほかの編集の下書きは破棄する */
export async function startModelDraft(target: ModelTarget): Promise<void> {
  const anchor = await screenAnchor()
  cancelOtherDrafts()
  startModelDraftAt(target, anchor)
}

/** 既存の <Model> の Placemark を編集する（同じダイアログと、地図の上のハンドル）。対象でなければ false */
export async function startModelEdit(entryId: string, path: FeaturePath): Promise<boolean> {
  const found = modelOf(entryId, path)
  if (!found) return false
  cancelOtherDrafts()
  useModelDraft.getState().start({ kind: 'edit', entryId, path }, found.geom, { name: found.placemark.name ?? '', description: found.placemark.description ?? '' })
  return true
}

function cancelOtherDrafts(): void {
  usePlacemarkDraft.getState().cancel()
  usePathDraft.getState().cancel()
  useOverlayDraft.getState().cancel()
  usePhotoDraft.getState().cancel()
}

/**
 * 3D モデルの下書きを確定する（OK）。モデルのファイルは KMZ の同梱ファイルにする。
 * 確定できない（ファイルなし・NetworkLink の先）ときは false
 */
export function commitModelDraft(draft: ModelDraft, data: DataEdit[] = []): boolean {
  if (!canCommitModel(draft)) return false
  const to = draft.target
  const entry = to.kind !== 'panel' ? useKmlStore.getState().entries.find((e) => e.id === to.entryId) : undefined
  if (to.kind !== 'panel' && (!entry?.doc || entry.parent)) return false
  const name = draft.name.trim() || t(DEFAULT_MODEL_NAME)
  if (to.kind === 'edit') {
    const next = updateModelAt(entry!.doc!, to.path, { name: draft.name, description: draft.description, geom: draft.geom })
    if (!next || !editEntryDoc(entry!, applyDataEdits(next, data), { files: draft.files })) return false
  } else {
    const placemark: Placemark = { kind: 'Placemark', name, description: draft.description.trim() ? draft.description : undefined, visibility: true, open: false, geometry: draft.geom }
    if (to.kind === 'doc') {
      const next = insertFeatureAt(entry!.doc!, to.folderPath, null, placemark)
      if (!next || !editEntryDoc(entry!, next, { files: draft.files })) return false
    } else {
      createLayerFromMoved({ feature: placemark, styles: {}, styleMaps: {}, files: draft.files, resources: {} }, to.folderId)
    }
  }
  useModelDraft.getState().cancel()
  return true
}

export const DEFAULT_TOUR_NAME = '無題 - ツアー'

const editableEntry = (id: string, lineage: string) => {
  const entry = useKmlStore.getState().entries.find((e) => e.id === id || e.id === lineage || e.lineage === lineage)
  return entry?.doc && !entry.parent ? entry : undefined
}

/** ツアーの再生を止めてから、エントリを探す（止めると、AnimatedUpdate を適用する前のエントリに戻る） */
function stopTourAndFind(entryId: string) {
  const lineage = useKmlStore.getState().entries.find((e) => e.id === entryId)?.lineage ?? entryId
  useKmlTourStore.getState().stop()
  return useKmlStore.getState().entries.find((e) => e.id === entryId) ?? editableEntry(entryId, lineage)
}

/** 「追加 ▸ ツアー」: 空のツアーの下書きを始める */
export function startTourDraft(to: { kind: 'doc'; entryId: string; folderPath: FeaturePath } | { kind: 'panel'; folderId: string }): void {
  let target: TourTarget
  if (to.kind === 'doc') {
    const entry = stopTourAndFind(to.entryId)
    const folder = entry?.doc && featureAtPath(entry.doc, to.folderPath)
    if (!entry || (folder?.kind !== 'Folder' && folder?.kind !== 'Document')) return
    target = { ...to, entryId: entry.id, lineage: entry.lineage ?? entry.id, folder: folder as Folder }
  } else target = to
  useKmlTourStore.getState().stop()
  useTourDraft.getState().start({ target, tag: 'gx:Tour', name: t(DEFAULT_TOUR_NAME), description: '', entries: [] })
}

/** 既存のツアーの編集を始める。始められなければ false */
export function startTourEdit(entryId: string, path: FeaturePath): boolean {
  const entry = stopTourAndFind(entryId)
  const f = entry?.doc && featureAtPath(entry.doc, path)
  if (!entry?.doc || entry.parent || f?.kind !== 'Tour') return false
  useTourDraft.getState().start({
    target: { kind: 'edit', entryId: entry.id, lineage: entry.lineage ?? entry.id, original: f },
    tag: f.tag,
    name: f.name ?? '',
    description: f.description ?? '',
    entries: readPlaylist(f, entry.doc.namespaces),
  })
  return true
}


/** ツアーの下書きを確定する（OK）。data は「拡張データ」タブの変更。確定できたら true（下書きを閉じる） */
export function commitTourDraft(draft: TourDraft, data: DataEdit[] = []): boolean {
  const to = draft.target
  // 試し再生の変化を残さないように、先に止める
  useKmlTourStore.getState().stop()
  const entry = to.kind === 'panel' ? undefined : editableEntry(to.entryId, to.lineage)
  if (to.kind !== 'panel' && !entry) return false
  const ns = { ...entry?.doc?.namespaces }
  const base: Tour = to.kind === 'edit' ? to.original : { kind: 'Tour', tag: draft.tag, visibility: true, open: false, items: [] }
  const description = draft.description.trim() ? draft.description : undefined
  const tour = writePlaylist({ ...base, name: draft.name.trim() || t(DEFAULT_TOUR_NAME), description }, draft.entries, ns)
  // 使っていない音声ファイルは、同梱しない
  const used = new Set(tour.items.flatMap((i) => (i.type === 'sound' ? [resourceKey(i.href, draft.resources)] : [])))
  const pick = <T,>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([name]) => used.has(name)))
  const extra = { files: pick(draft.files), resources: pick(draft.resources) }
  const withNs = (doc: KmlDocument): KmlDocument => ({ ...doc, ...(Object.keys(ns).length ? { namespaces: { ...doc.namespaces, ...ns } } : {}) })

  if (to.kind === 'panel') {
    createLayerFromMoved({ feature: tour, styles: {}, styleMaps: {}, ...extra, namespaces: ns }, to.folderId)
  } else {
    const doc = entry!.doc!
    let next: KmlDocument | null = null
    if (to.kind === 'edit') {
      // 開いたときの地物を探して置き換える（位置は、ほかの編集でずれることがある）
      const at = pathOf(doc.root, to.original)
      const rec = (f: Feature): Feature => {
        if (f === to.original) return tour
        return f.kind === 'Folder' || f.kind === 'Document' ? { ...f, children: f.children.map(rec) } : f
      }
      next = at && applyDataEdits({ ...doc, root: rec(doc.root) as KmlDocument['root'] }, data)
    } else {
      // フォルダの中身が変わっていたら、同じ位置の、同じ名前のフォルダへ
      const at = pathOf(doc.root, to.folder) ?? (featureAtPath(doc, to.folderPath)?.name === to.folder.name ? to.folderPath : null)
      next = at && insertFeatureAt(doc, at, null, tour)
    }
    if (!next || !editEntryDoc(entry!, withNs(next), extra)) return false
  }
  for (const [name, url] of Object.entries(draft.resources)) if (!used.has(name)) URL.revokeObjectURL(url)
  useKmlTourStore.getState().stop()
  useTourDraft.getState().cancel(true)
  return true
}
