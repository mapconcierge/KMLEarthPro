import { applyDataEdits } from '../kml/data-edit'
import { renameFeatureAt } from '../kml/doc-edit'
import { editEntryDoc } from '../kml/entry-actions'
import { folderName } from '../kml/placeCommands'
import { countLayers } from '../kml/merge'
import { featureAtPath } from '../kml/target'
import { PENDING_ID, useKmlStore } from '../store/kmlStore'
import { useProperties } from '../store/propertiesStore'
import FeaturePropertiesDialog from './FeaturePropertiesDialog'
import FolderPropertiesDialog from './FolderPropertiesDialog'
import KmlPropertiesDialog from './KmlPropertiesDialog'
import PlacemarkPropertiesDialog from './PlacemarkPropertiesDialog'

/** 「プロパティ/情報を取得」で開くダイアログ（地図の上で編集できるものは、それぞれの編集のダイアログが開く） */
export default function PropertiesHost() {
  const { target, close } = useProperties()
  const entries = useKmlStore((s) => s.entries)
  const folders = useKmlStore((s) => s.folders)
  if (!target) return null
  if (target.kind === 'folder') {
    const { id } = target
    if (id !== PENDING_ID && !folders.some((f) => f.id === id)) return null
    return (
      <FolderPropertiesDialog
        key={id}
        name={folderName(id)}
        readOnly={id === PENDING_ID}
        layers={countLayers(id, entries, folders)}
        subfolders={folders.filter((f) => f.parentId === id).length}
        onClose={close}
        onApply={(name) => {
          if (name.trim()) useKmlStore.getState().renameFolder(id, name.trim())
          close()
        }}
      />
    )
  }
  // 編集で ID が変わったエントリのダイアログは、閉じる（同じ位置が別の項目を指すことがある）
  const entry = entries.find((e) => e.id === target.entryId)
  if (!entry?.doc) return null
  if (target.kind === 'layer') return <KmlPropertiesDialog key={entry.id} entry={entry} onClose={close} />
  const { path } = target
  const feature = featureAtPath(entry.doc, path)
  if (!feature) return null
  const key = `${entry.id}/${path.join('/')}`
  const readOnly = !!entry.parent
  if (feature.kind === 'Placemark' && feature.geometry?.type === 'Point') {
    return <PlacemarkPropertiesDialog key={key} entryId={entry.id} path={path} feature={feature} readOnly={readOnly} onClose={close} />
  }
  const doc = entry.doc
  return (
    <FeaturePropertiesDialog
      key={key}
      feature={feature}
      doc={doc}
      path={path}
      readOnly={readOnly}
      onClose={close}
      onApply={(props, data) => {
        const next = renameFeatureAt(doc, path, props)
        if (next) editEntryDoc(entry, applyDataEdits(next, data))
        close()
      }}
    />
  )
}
