// Navara は glTF の線（LINES など）を描かないので、線を細い三角柱のメッシュに置き換えた GLB を作る（Navara だけが使う）。
// 太さは実寸（モデルの対角線の 0.1 %）で、画面上の一定の幅ではない
import { Box3, BufferGeometry, Float32BufferAttribute, Line, LineLoop, LineSegments, Mesh, MeshStandardMaterial, Vector3, type Material, type Object3D } from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

/** 線分（a, b の組の並び）を、三角柱の頂点（非インデックス）にする */
export function tubePositions(segments: [Vector3, Vector3][], radius: number): number[] {
  const out: number[] = []
  const d = new Vector3()
  const u = new Vector3()
  const v = new Vector3()
  for (const [a, b] of segments) {
    d.subVectors(b, a)
    if (d.lengthSq() < 1e-12) continue
    d.normalize()
    u.set(Math.abs(d.x) < 0.9 ? 1 : 0, Math.abs(d.x) < 0.9 ? 0 : 1, 0).cross(d).normalize()
    v.crossVectors(d, u)
    const ring = [0, 1, 2].map((i) => {
      const t = (i * 2 * Math.PI) / 3
      return u.clone().multiplyScalar(Math.cos(t) * radius).addScaledVector(v, Math.sin(t) * radius)
    })
    for (let i = 0; i < 3; i++) {
      const [p, q] = [ring[i], ring[(i + 1) % 3]]
      const quad = [a.clone().add(p), a.clone().add(q), b.clone().add(q), a.clone().add(p), b.clone().add(q), b.clone().add(p)]
      for (const x of quad) out.push(x.x, x.y, x.z)
    }
  }
  return out
}

function segmentsOf(line: Line): [Vector3, Vector3][] {
  const pos = line.geometry.getAttribute('position')
  const index = line.geometry.getIndex()
  const count = index ? index.count : pos.count
  const at = (i: number) => new Vector3().fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(line.matrixWorld)
  const out: [Vector3, Vector3][] = []
  const step = line instanceof LineSegments ? 2 : 1
  for (let i = 0; i + 1 < count; i += step) out.push([at(i), at(i + 1)])
  if (line instanceof LineLoop && count > 2) out.push([at(count - 1), at(0)])
  return out
}

const cache = new Map<string, Promise<string>>()

async function convert(url: string): Promise<string> {
  const gltf = await new GLTFLoader().loadAsync(url)
  const scene: Object3D = gltf.scene
  scene.updateMatrixWorld(true)
  const radius = new Box3().setFromObject(scene).getSize(new Vector3()).length() * 0.001
  const byColor = new Map<string, { material: Material & { color?: { getHexString: () => string } }; segments: [Vector3, Vector3][] }>()
  const lines: Line[] = []
  scene.traverse((o) => {
    if (o instanceof Line) lines.push(o)
  })
  for (const line of lines) {
    const material = [line.material].flat()[0] as Material & { color?: { getHexString: () => string } }
    const key = material.color?.getHexString() ?? '000000'
    let group = byColor.get(key)
    if (!group) byColor.set(key, (group = { material, segments: [] }))
    for (const s of segmentsOf(line)) group.segments.push(s)
  }
  for (const line of lines) line.removeFromParent()
  for (const [hex, { segments }] of byColor) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(tubePositions(segments, radius), 3))
    geometry.computeVertexNormals()
    const color = `#${hex}`
    // scene の直下に置く（頂点はワールド座標）。陰影で色が沈まないように、同じ色で発光させる
    scene.add(new Mesh(geometry, new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5 })))
  }
  const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer
  return URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }))
}

export function linesToTubes(url: string): Promise<string> {
  let out = cache.get(url)
  if (!out) {
    cache.set(url, (out = convert(url)))
    out.catch(() => cache.delete(url))
  }
  return out
}
