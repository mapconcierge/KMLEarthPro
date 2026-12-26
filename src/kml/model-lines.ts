// 面をもつ形状の線（稜線）は描かない（Issue #24）。SketchUp などの COLLADA は、面と同じ形状に稜線の <lines> を持ち、
// Google Earth ではそれを目立たせない。線だけの形状は描く。原本のファイルは変えず、表示用に作るデータだけを直す

const FILLED = /<(?:triangles|polylist|polygons|tristrips|trifans)\b[^>]*\bcount\s*=\s*["']\s*0*[1-9]/
const LINES = /<(lines|linestrips)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g

/**
 * COLLADA の XML を、表示用に直す:
 * - 面（triangles など）をもつ <mesh> から <lines>・<linestrips> を除く
 * - <constant> の色は <emission>（無ければ黒）。three の ColladaLoader は <diffuse> しか線の色にせず、白になるので、写す
 */
export function prepareCollada(xml: string): string {
  return xml
    .replace(/<mesh\b[^>]*>[\s\S]*?<\/mesh>/g, (mesh) => (FILLED.test(mesh) ? mesh.replace(LINES, '') : mesh))
    .replace(/<constant\s*>([\s\S]*?)<\/constant>/g, (all, body: string) => {
      if (/<diffuse\b/.test(body)) return all
      const emission = /<emission\b[^>]*>\s*(<color\b[^>]*>[^<]*<\/color>)\s*<\/emission>/.exec(body)?.[1]
      return `<constant>${body}<diffuse>${emission ?? '<color>0 0 0 1</color>'}</diffuse></constant>`
    })
}

interface GltfMeshes {
  meshes?: { primitives: { mode?: number }[] }[]
}

/** glTF の JSON で、面（mode 4〜6。省略は 4）をもつメッシュから、線（mode 1〜3）のプリミティブを除く。変えたら true */
export function stripGltfEdges(json: GltfMeshes): boolean {
  let changed = false
  for (const mesh of json.meshes ?? []) {
    if (!mesh.primitives.some((p) => (p.mode ?? 4) >= 4)) continue
    const kept = mesh.primitives.filter((p) => p.mode === undefined || p.mode === 0 || p.mode >= 4)
    if (kept.length === mesh.primitives.length) continue
    mesh.primitives = kept
    changed = true
  }
  return changed
}

/** 線（mode 1〜3）のプリミティブがあるか */
export const hasGltfLines = (json: GltfMeshes): boolean => !!json.meshes?.some((m) => m.primitives.some((p) => p.mode !== undefined && p.mode >= 1 && p.mode <= 3))

/** GLB の JSON チャンク。読めなければ undefined */
export function glbJson(glb: Uint8Array): GltfMeshes | undefined {
  if (glb.length < 20) return undefined
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLength > glb.length) return undefined
  try {
    return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as GltfMeshes
  } catch {
    return undefined
  }
}

/** GLB の JSON チャンクに stripGltfEdges をかける。変える必要がなければ（読めない場合も）元のまま */
export function stripGlbEdges(glb: Uint8Array): Uint8Array {
  const json = glbJson(glb)
  if (!json || !stripGltfEdges(json)) return glb
  const jsonLength = new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(12, true)
  const text = new TextEncoder().encode(JSON.stringify(json))
  const padded = Math.ceil(text.length / 4) * 4
  const rest = glb.subarray(20 + jsonLength)
  const out = new Uint8Array(20 + padded + rest.length)
  out.set(glb.subarray(0, 20))
  out.fill(0x20, 20, 20 + padded)
  out.set(text, 20)
  out.set(rest, 20 + padded)
  const head = new DataView(out.buffer)
  head.setUint32(8, out.length, true)
  head.setUint32(12, padded, true)
  return out
}
