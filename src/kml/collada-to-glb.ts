// COLLADA（.dae）を、表示用の GLB に変換する（three.js の ColladaLoader → GLTFExporter。ブラウザ内）。
// ColladaLoader は単位（<unit>）と up_axis を反映する。KML の「y 軸が北」に合わせるため、さらに上の軸まわりに 180° 回して、
// glTF の +Z を北にする（docs/model-profile.md）
import { Group, LoadingManager, Mesh, type Material, type Texture } from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js'
import { t } from '../i18n'

/** textures: モデルの中の参照名 → blob URL */
export async function colladaToGlb(text: string, textures: Map<string, string>): Promise<ArrayBuffer> {
  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    const name = url.replace(/^file:\/\//, '')
    const found = textures.get(name) ?? [...textures].find(([k]) => decodeURI(k) === decodeURI(name))?.[1]
    // 無いテクスチャは、取りに行かない（空の data: にして読み込みを失敗させ、あとで外す）
    return found ?? (/^(blob|data):/.test(url) ? url : 'data:,')
  })
  const loaded = new Promise<void>((ok) => (manager.onLoad = ok))
  manager.itemStart('collada')
  const result = new ColladaLoader(manager).parse(text, '')
  manager.itemEnd('collada')
  if (!result?.scene) throw new Error(t('COLLADA を読み込めません（XML の形式を確認してください）'))
  await loaded

  // 読み込めなかったテクスチャは外す（残すと、書き出しが失敗する）
  result.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return
    for (const m of [o.material].flat() as (Material & Record<string, unknown>)[]) {
      for (const [k, v] of Object.entries(m)) if ((v as Texture | null)?.isTexture && !(v as Texture).image) m[k] = null
    }
  })
  const root = new Group()
  root.rotation.y = Math.PI
  root.add(result.scene)
  return (await new GLTFExporter().parseAsync(root, { binary: true })) as ArrayBuffer
}
