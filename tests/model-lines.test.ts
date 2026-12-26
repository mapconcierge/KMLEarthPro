import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { tubePositions } from '../src/adapters/model-line-tubes'
import { hasGltfLines, prepareCollada, stripGlbEdges } from '../src/kml/model-lines'

const mesh = (...prims: string[]) => `<geometry><mesh><source/>${prims.join('')}</mesh></geometry>`
const tri = '<triangles count="1" material="m"><p>0 1 2</p></triangles>'
const line = '<lines count="1" material="e"><p>0 1</p></lines>'

describe('面をもつ形状の線は描かない（Issue #24）', () => {
  it('COLLADA: 面のある mesh の線だけを除き、線だけの mesh は残す', () => {
    const out = prepareCollada(mesh(tri, line) + mesh(line) + mesh('<triangles count="0"/>', line))
    expect(out).toBe(mesh(tri) + mesh(line) + mesh('<triangles count="0"/>', line))
  })

  it('COLLADA: 属性の引用符や空白の書き方が違っても、面を見つける', () => {
    for (const attr of ["count='1'", 'count = "1"', "count\n=\n' 12 '"]) {
      const face = `<triangles ${attr}><p>0 1 2</p></triangles>`
      expect(prepareCollada(mesh(face, line))).toBe(mesh(face))
    }
  })

  it('COLLADA: constant の色は emission、無ければ黒', () => {
    expect(prepareCollada('<constant><transparency><float>1</float></transparency></constant>')).toContain('<diffuse><color>0 0 0 1</color></diffuse>')
    expect(prepareCollada('<constant><emission><color>1 0 0 1</color></emission></constant>')).toContain('<diffuse><color>1 0 0 1</color></diffuse>')
  })

  const glb = (json: unknown, bin: number[]) => {
    let text = JSON.stringify(json)
    text += ' '.repeat((4 - (text.length % 4)) % 4)
    const out = new Uint8Array(20 + text.length + bin.length)
    const v = new DataView(out.buffer)
    ;[0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((n, i) => v.setUint32(i * 4, n, true))
    out.set(new TextEncoder().encode(text), 20)
    out.set(bin, 20 + text.length)
    return out
  }

  it('GLB: 面のあるメッシュの線を除き、BIN と長さを保つ', () => {
    const src = glb({ meshes: [{ primitives: [{}, { mode: 1 }, { mode: 3 }] }, { primitives: [{ mode: 1 }] }] }, [1, 2, 3, 4])
    const out = stripGlbEdges(src)
    const v = new DataView(out.buffer)
    expect(v.getUint32(8, true)).toBe(out.length)
    const len = v.getUint32(12, true)
    expect(len % 4).toBe(0)
    expect(JSON.parse(new TextDecoder().decode(out.subarray(20, 20 + len)))).toEqual({ meshes: [{ primitives: [{}] }, { primitives: [{ mode: 1 }] }] })
    expect([...out.subarray(20 + len)]).toEqual([1, 2, 3, 4])
  })

  it('GLB: 直す必要がなければ、そのまま返す', () => {
    const src = glb({ meshes: [{ primitives: [{}] }] }, [])
    expect(stripGlbEdges(src)).toBe(src)
  })
})

describe('線の有無と、Navara 用の三角柱', () => {
  it('線のプリミティブを判定する', () => {
    expect(hasGltfLines({ meshes: [{ primitives: [{ mode: 1 }] }] })).toBe(true)
    expect(hasGltfLines({ meshes: [{ primitives: [{}, { mode: 0 }] }] })).toBe(false)
  })

  it('垂直の線も、太さのある三角柱（6 三角形）になる。長さ 0 の線は除く', () => {
    const a = new Vector3(0, 0, 0)
    const out = tubePositions([[a, new Vector3(0, 10, 0)], [a, a]], 0.5)
    expect(out).toHaveLength(6 * 3 * 3)
    for (let i = 0; i < out.length; i += 3) expect(Math.hypot(out[i], out[i + 2])).toBeCloseTo(0.5)
  })
})
