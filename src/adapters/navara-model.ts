// Navara の 3D モデル: GLTFModel のメッシュ。向きの座標系は「+Y が上・+Z が北」で glTF のまま（model-pose.ts の規約と一致）
import type ThreeView from '@navaramap/three'
import type { DefaultDescriptions } from '@navaramap/three-default-plugin'
import { modelHasLines } from '../kml/model-asset'
import type { ModelInstance, ModelRenderer } from './model-controller'

interface Handle {
  update: (c: object) => void
  delete: () => void
  ref?: { raw?: unknown }
}

/** 削除だけでは GPU の資源が残るので、読み込んだ中身を解放する */
function dispose(raw: unknown): void {
  const root = raw as { traverse?: (f: (o: { geometry?: { dispose: () => void }; material?: unknown }) => void) => void } | undefined
  root?.traverse?.((o) => {
    o.geometry?.dispose()
    for (const m of [o.material].flat() as ({ dispose?: () => void } | undefined)[]) m?.dispose?.()
  })
}

export function createNavaraModels(view: ThreeView<DefaultDescriptions>): ModelRenderer {
  const items = new Map<string, { url: string; handle: Handle }>()
  const geodetic = ({ geom, ellipsoid }: ModelInstance) => ({
    lng: geom.coordinates[0],
    lat: geom.coordinates[1],
    height: ellipsoid,
    heading: geom.heading,
    pitch: -geom.tilt,
    roll: -geom.roll,
    scale: { x: geom.scale.x, y: geom.scale.z, z: geom.scale.y },
    heightReference: 'ellipsoid' as const,
  })
  const remove = (id: string) => {
    const item = items.get(id)
    if (!item) return
    items.delete(id)
    const raw = item.handle.ref?.raw
    item.handle.delete()
    dispose(raw)
  }
  return {
    // Navara は線を描かないので、線のあるモデルは、線を細いメッシュにしたものを使う
    prepare: async (url) => (modelHasLines(url) ? (await import('./model-line-tubes')).linesToTubes(url) : url),
    sync: (list) => {
      for (const [id, item] of [...items]) if (!list.some((w) => w.id === id && w.url === item.url)) remove(id)
      for (const w of list) {
        const item = items.get(w.id)
        if (item) item.handle.update({ geodetic: geodetic(w) })
        else {
          const handle = view.addMesh({ gltfModel: { url: w.url }, geodetic: geodetic(w) } as never) as unknown as Handle
          items.set(w.id, { url: w.url, handle })
        }
      }
    },
  }
}
