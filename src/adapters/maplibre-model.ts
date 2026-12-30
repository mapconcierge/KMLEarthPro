// MapLibre の 3D モデル: three.js の custom layer（地図と同じ WebGL コンテキスト・深度バッファを使う）。
// Globe と メルカトルで、地図の行列（mainMatrix）の座標系が違うので、原点の位置までを投影行列に含め、
// モデル側は「東・北・上の m」で持つ（位置の大きな値を GPU に渡さない）
import { MercatorCoordinate, type CustomLayerInterface, type Map as MlMap } from 'maplibre-gl'
import type { Matrix4, Object3D, Scene, WebGLRenderer } from 'three'
import { gltfAxesInEnu } from '../kml/model-pose'
import type { ModelInstance, ModelRenderer } from './model-controller'

const LAYER_ID = 'kml-models'
const EARTH_RADIUS_M = 6371008.8
const rad = (d: number) => (d * Math.PI) / 180

interface Item {
  instance: ModelInstance
  scene: Scene
  holder: Object3D
}

export function createMapLibreModels(map: MlMap): ModelRenderer {
  const items = new Map<string, Item>()
  let lib: Promise<typeof import('./three-lib')> | undefined
  let THREE: typeof import('./three-lib') | undefined
  let renderer: WebGLRenderer | undefined

  const layer: CustomLayerInterface = {
    id: LAYER_ID,
    type: 'custom',
    renderingMode: '3d',
    onAdd: (_map, gl) => {
      renderer = new THREE!.WebGLRenderer({ canvas: map.getCanvas(), context: gl })
      renderer.autoClear = false
    },
    render: (_gl, args) => {
      if (!THREE || !renderer) return
      const { Matrix4, Camera } = THREE
      const data = args.defaultProjectionData
      const globe = data.projectionTransition > 0.5
      for (const { instance, scene } of items.values()) {
        const [lng, lat] = instance.geom.coordinates
        let toClip: Matrix4
        if (globe) {
          // 単位球（+Y が北極、+Z が経緯度 0,0）。(0,0) では、東・北・上が X・Y・Z に一致する
          toClip = new Matrix4()
            .fromArray(data.mainMatrix as unknown as number[])
            .multiply(new Matrix4().makeRotationY(rad(lng)))
            .multiply(new Matrix4().makeRotationX(rad(-lat)))
            .multiply(new Matrix4().makeTranslation(0, 0, 1 + instance.msl / EARTH_RADIUS_M))
            .multiply(new Matrix4().makeScale(1 / EARTH_RADIUS_M, 1 / EARTH_RADIUS_M, 1 / EARTH_RADIUS_M))
        } else {
          const mc = MercatorCoordinate.fromLngLat([lng, lat], instance.msl)
          const m = mc.meterInMercatorCoordinateUnits()
          // メルカトルは y が南向き
          toClip = new Matrix4()
            .fromArray(data.mainMatrix as unknown as number[])
            .multiply(new Matrix4().makeTranslation(mc.x, mc.y, mc.z))
            .multiply(new Matrix4().makeScale(m, -m, m))
        }
        const camera = new Camera()
        camera.projectionMatrix.copy(toClip)
        renderer.resetState()
        renderer.render(scene, camera)
      }
    },
  }

  const place = (item: Item) => {
    const [x, y, z] = gltfAxesInEnu(item.instance.geom)
    item.holder.matrix.set(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1)
    item.holder.matrixWorldNeedsUpdate = true
  }

  const add = (instance: ModelInstance) => {
    const { Scene, Group, AmbientLight, DirectionalLight, GLTFLoader } = THREE!
    const scene = new Scene()
    scene.add(new AmbientLight(0xffffff, 1.6))
    const sun = new DirectionalLight(0xffffff, 1.6)
    sun.position.set(-0.4, -0.6, 1) // 南西の上から（東・北・上の座標）
    scene.add(sun)
    const holder = new Group()
    holder.matrixAutoUpdate = false
    scene.add(holder)
    const item = { instance, scene, holder }
    items.set(instance.id, item)
    place(item)
    new GLTFLoader().load(
      instance.url,
      (gltf) => {
        if (items.get(instance.id) !== item) return
        holder.add(gltf.scene)
        map.triggerRepaint()
      },
      undefined,
      (err) => console.warn('[MapLibre] model load failed:', err),
    )
  }

  const remove = (id: string) => {
    const item = items.get(id)
    if (!item) return
    items.delete(id)
    item.holder.traverse((o) => THREE!.disposeObject(o))
  }

  let wanted: ModelInstance[] = []
  // isStyleLoaded() はタイルの読み込みも待つので、使わない（タイルが返らないと、モデルが出ないままになる）
  let styled = false
  map.once('style.load', () => {
    styled = true
    apply()
  })
  const apply = () => {
    if (!THREE || !map.style) return
    for (const id of [...items.keys()]) if (!wanted.some((w) => w.id === id && w.url === items.get(id)!.instance.url)) remove(id)
    for (const w of wanted) {
      const item = items.get(w.id)
      if (!item) add(w)
      else {
        item.instance = w
        place(item)
      }
    }
    if (wanted.length && !map.getLayer(LAYER_ID)) map.addLayer(layer)
    if (map.getLayer(LAYER_ID)) map.moveLayer(LAYER_ID) // あとから足された KML のレイヤーより上に
    map.triggerRepaint()
  }

  return {
    mslTerrain: true,
    sync: (list) => {
      wanted = list
      if (!list.length && !THREE) return
      lib ??= import('./three-lib')
      void lib.then((m) => {
        THREE = m
        if (styled) apply() // まだなら、下の style.load で反映する
      })
    },
  }
}
