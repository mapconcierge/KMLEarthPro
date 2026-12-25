// CesiumJS の 3D モデル: Model プリミティブ（軸ごとの縮尺を行列に含めるため、Entity ではなくこちらを使う）
import type { Model, Viewer } from 'cesium'
import { gltfAxesInEnu } from '../kml/model-pose'
import type { ModelInstance, ModelRenderer } from './model-controller'

export function createCesiumModels(Cesium: typeof import('cesium'), viewer: Viewer): ModelRenderer {
  const items = new Map<string, { url: string; instance: ModelInstance; model?: Model }>()

  const matrix = ({ geom, ellipsoid }: ModelInstance) => {
    const origin = Cesium.Cartesian3.fromDegrees(geom.coordinates[0], geom.coordinates[1], ellipsoid)
    const [x, y, z] = gltfAxesInEnu(geom)
    // Matrix3 の引数は行の順
    const local = new Cesium.Matrix3(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2])
    return Cesium.Matrix4.multiplyByMatrix3(Cesium.Transforms.eastNorthUpToFixedFrame(origin), local, new Cesium.Matrix4())
  }

  const remove = (id: string) => {
    const item = items.get(id)
    if (!item) return
    items.delete(id)
    if (item.model) viewer.scene.primitives.remove(item.model)
  }

  return {
    sync: (list) => {
      if (viewer.isDestroyed()) return
      for (const [id, item] of [...items]) if (!list.some((w) => w.id === id && w.url === item.url)) remove(id)
      for (const w of list) {
        const current = items.get(w.id)
        if (current) {
          current.instance = w
          if (current.model) current.model.modelMatrix = matrix(w)
          continue
        }
        const item: { url: string; instance: ModelInstance; model?: Model } = { url: w.url, instance: w }
        items.set(w.id, item)
        void Cesium.Model.fromGltfAsync({
          url: w.url,
          modelMatrix: matrix(w),
          // 既定の軸の読み替えをしない（行列で、glTF の軸から直接置く）
          upAxis: Cesium.Axis.Z,
          forwardAxis: Cesium.Axis.X,
          // 夜の側でも形が分かるように、少しだけ自ら光らせる
          customShader: new Cesium.CustomShader({ fragmentShaderText: 'void fragmentMain(FragmentInput i, inout czm_modelMaterial m) { m.emissive += m.diffuse * 0.35; }' }),
        })
          .then((model) => {
            if (viewer.isDestroyed() || items.get(w.id) !== item) return model.destroy()
            item.model = viewer.scene.primitives.add(model) as Model
            item.model.modelMatrix = matrix(item.instance)
          })
          .catch((err: unknown) => console.warn('[Cesium] model load failed:', err))
      }
    },
  }
}
