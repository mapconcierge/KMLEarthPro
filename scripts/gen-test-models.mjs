// テスト用の小さなモデルを作る（CC0）。向きが分かる非対称の形: 灰色の台、北へ赤い腕、東へ緑の腕、上へ青い柱。
// compass.glb は +Y が上・+Z が北（このアプリの glTF の規約）。compass.dae は Z が上・Y が北（KML の COLLADA の規約）
import { writeFileSync } from 'node:fs'

// [色, 東の範囲, 北の範囲, 上の範囲]（m）
const BOXES = [
  [[0.5, 0.5, 0.5], [-20, 20], [-20, 20], [0, 10]],
  [[1, 0, 0], [-8, 8], [20, 120], [0, 16]],
  [[0, 1, 0], [20, 70], [-8, 8], [0, 16]],
  [[0, 0, 1], [-8, 8], [-8, 8], [10, 60]],
]
const FACES = [
  [0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6],
]
const triangles = ([, e, n, u], map) => {
  const v = Array.from({ length: 8 }, (_, i) => map(e[i & 1], n[(i >> 1) & 1], u[(i >> 2) & 1]))
  return FACES.flatMap(([a, b, c, d]) => [v[a], v[b], v[c], v[a], v[c], v[d]])
}

// ---- GLB ----
const chunks = []
const json = { asset: { version: '2.0', generator: 'KMLEarthPro gen-test-models' }, extensionsUsed: ['KHR_materials_unlit'], scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }], materials: [], accessors: [], bufferViews: [], buffers: [] }
let offset = 0
BOXES.forEach((box, i) => {
  const pts = triangles(box, (e, n, u) => [-e, u, n])
  // 面の向きは、外向き（反時計回り）にそろえる
  const center = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length)
  const normals = []
  for (let t = 0; t < pts.length; t += 3) {
    const [a, b, c] = [pts[t], pts[t + 1], pts[t + 2]]
    const ab = b.map((x, k) => x - a[k]), ac = c.map((x, k) => x - a[k])
    let nrm = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]]
    const len = Math.hypot(...nrm)
    nrm = nrm.map((x) => x / len)
    if (nrm.reduce((s, x, k) => s + x * (a[k] - center[k]), 0) < 0) {
      ;[pts[t + 1], pts[t + 2]] = [c, b]
      nrm = nrm.map((x) => -x)
    }
    normals.push(nrm, nrm, nrm)
  }
  for (const [name, list] of [['POSITION', pts], ['NORMAL', normals]]) {
    const buf = Buffer.from(Float32Array.from(list.flat()).buffer)
    chunks.push(buf)
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target: 34962 })
    const acc = { bufferView: json.bufferViews.length - 1, componentType: 5126, count: list.length, type: 'VEC3' }
    if (name === 'POSITION') Object.assign(acc, { min: [0, 1, 2].map((k) => Math.min(...list.map((p) => p[k]))), max: [0, 1, 2].map((k) => Math.max(...list.map((p) => p[k]))) })
    json.accessors.push(acc)
    offset += buf.length
  }
  json.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...box[0], 1], metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } })
  json.meshes[0].primitives.push({ attributes: { POSITION: i * 2, NORMAL: i * 2 + 1 }, material: i })
})
json.buffers.push({ byteLength: offset })
const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)])
const jsonChunk = pad(Buffer.from(JSON.stringify(json)), 0x20)
const bin = pad(Buffer.concat(chunks), 0)
const head = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4, 'latin1'); return h }
const file = Buffer.alloc(12)
file.write('glTF', 0)
file.writeUInt32LE(2, 4)
file.writeUInt32LE(12 + 16 + jsonChunk.length + bin.length, 8)
writeFileSync('fixtures/models/compass.glb', Buffer.concat([file, head(jsonChunk.length, 'JSON'), jsonChunk, head(bin.length, 'BIN\0'), bin]))

// ---- COLLADA（Z が上・Y が北・単位 m） ----
const dae = BOXES.map((box, i) => {
  const pts = triangles(box, (e, n, u) => [e, n, u])
  return {
    effect: `<effect id="e${i}"><profile_COMMON><technique sid="t"><lambert><diffuse><color>${box[0].join(' ')} 1</color></diffuse></lambert></technique></profile_COMMON><extra><technique profile="GOOGLEEARTH"><double_sided>1</double_sided></technique></extra></effect>`,
    material: `<material id="m${i}"><instance_effect url="#e${i}"/></material>`,
    geometry: `<geometry id="g${i}"><mesh><source id="p${i}"><float_array id="a${i}" count="${pts.length * 3}">${pts.flat().join(' ')}</float_array><technique_common><accessor source="#a${i}" count="${pts.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="v${i}"><input semantic="POSITION" source="#p${i}"/></vertices><triangles material="s" count="${pts.length / 3}"><input semantic="VERTEX" source="#v${i}" offset="0"/><p>${pts.map((_, k) => k).join(' ')}</p></triangles></mesh></geometry>`,
    node: `<node id="n${i}"><instance_geometry url="#g${i}"><bind_material><technique_common><instance_material symbol="s" target="#m${i}"/></technique_common></bind_material></instance_geometry></node>`,
  }
})
const join = (k) => dae.map((d) => d[k]).join('')
writeFileSync('fixtures/models/compass.dae', `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit name="meter" meter="1"/><up_axis>Z_UP</up_axis></asset>
<library_effects>${join('effect')}</library_effects><library_materials>${join('material')}</library_materials><library_geometries>${join('geometry')}</library_geometries>
<library_visual_scenes><visual_scene id="s">${join('node')}</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#s"/></scene></COLLADA>
`)
console.log('fixtures/models/compass.glb, compass.dae')
