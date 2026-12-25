// MapLibre の 3D モデルで使う three.js の部品（モデルがあるときだけ読み込む）
import { Mesh, type Material, type Object3D, type Texture } from 'three'

export { AmbientLight, Camera, DirectionalLight, Group, Matrix4, Scene, WebGLRenderer } from 'three'
export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

/** メッシュの形状・材質・テクスチャを GPU から解放する */
export function disposeObject(o: Object3D): void {
  if (!(o instanceof Mesh)) return
  o.geometry.dispose()
  for (const m of [o.material].flat() as (Material & Record<string, unknown>)[]) {
    for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) (v as Texture).dispose()
    m.dispose()
  }
}
