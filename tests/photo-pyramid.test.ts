import { describe, expect, it } from 'vitest'
import { DEFAULT_PANO_VOLUME } from '../src/kml/photo-geometry'
import { baseLevel, levelForView, levelSize, pyramidOf, tileContent, tileHref, tileVolume, visibleTiles } from '../src/kml/photo-pyramid'

// Issue #61 の GigaPan のパノラマ
const GIGA = { tileSize: 256, maxWidth: 39488, maxHeight: 14732, gridOrigin: 'upperLeft' as const }
const HREF = 'https://example.test/$[level]/$[y]/$[x].jpg'
const VOLUME = { leftFov: -180, rightFov: 180, bottomFov: -64.3274, topFov: 69.979731280389, near: 15 }
const p = pyramidOf(GIGA, HREF)!

describe('ImagePyramid のタイル', () => {
  it('レベルの数と、各レベルの大きさ・タイル数', () => {
    expect(p.maxLevel).toBe(8)
    expect(levelSize(p, 0)).toEqual({ width: 154.25, height: 57.546875, cols: 1, rows: 1 })
    expect(levelSize(p, 8)).toEqual({ width: 39488, height: 14732, cols: 155, rows: 58 })
    expect(baseLevel(p)).toBe(3)
  })

  it('使えないもの: href に番号がない・大きさがない。gridOrigin の既定は lowerLeft、tileSize の既定は 256', () => {
    expect(pyramidOf(GIGA, 'files/a.jpg')).toBeNull()
    expect(pyramidOf({ tileSize: 256 }, HREF)).toBeNull()
    expect(pyramidOf(undefined, HREF)).toBeNull()
    expect(pyramidOf({ maxWidth: 512, maxHeight: 256 }, HREF)).toMatchObject({ tileSize: 256, origin: 'lowerLeft', maxLevel: 1 })
  })

  it('URL', () => {
    expect(tileHref(HREF, { level: 8, x: 154, y: 57 })).toBe('https://example.test/8/57/154.jpg')
  })

  it('レベル 0 は、タイルの左上の一部だけが写真で、写真全体を占める', () => {
    expect(tileContent(p, { level: 0, x: 0, y: 0 })).toEqual({ width: 154.25, height: 57.546875, u0: 0, v0: 0, u1: 1, v1: 1 })
  })

  it('タイルの角度の範囲。lowerLeft は、y を下から数える', () => {
    const last = tileVolume(p, { level: 8, x: 154, y: 57 }, 'sphere', VOLUME)
    expect(last.rightFov).toBeCloseTo(180, 6)
    expect(last.bottomFov).toBeCloseTo(-64.3274, 6)
    expect(last.leftFov).toBeCloseTo(180 - (64 / 39488) * 360, 6)
    const low = pyramidOf({ ...GIGA, gridOrigin: 'lowerLeft' }, HREF)!
    const bottom = tileVolume(low, { level: 8, x: 0, y: 0 }, 'sphere', VOLUME)
    expect(bottom.bottomFov).toBeCloseTo(-64.3274, 6)
    expect(bottom.topFov).toBeCloseTo(-64.3274 + (256 / 14732) * (69.979731280389 + 64.3274), 6)
  })

  it('円筒の縦は、tan に比例する', () => {
    const q = pyramidOf({ maxWidth: 512, maxHeight: 512, gridOrigin: 'upperLeft' }, HREF)!
    const v = { ...DEFAULT_PANO_VOLUME, bottomFov: -45, topFov: 45 }
    expect(tileVolume(q, { level: 1, x: 0, y: 0 }, 'cylinder', v).bottomFov).toBeCloseTo(0, 9)
  })

  const view = { yaw: 0, pitch: 0, fov: 70, width: 2000, height: 1500 }

  it('画面の解像度に合うレベルを選ぶ（拡大すると細かく、縮小すると粗く。範囲内に収める）', () => {
    expect(levelForView(p, VOLUME, view)).toBe(6)
    expect(levelForView(p, VOLUME, { ...view, fov: 15 })).toBe(8)
    expect(levelForView(p, VOLUME, { ...view, height: 50, width: 80 })).toBe(baseLevel(p))
  })

  it('見えているタイルだけを、中心に近い順に選ぶ', () => {
    const tiles = visibleTiles(p, 7, 'sphere', VOLUME, view)
    const all = levelSize(p, 7).cols * levelSize(p, 7).rows
    expect(tiles.length).toBeGreaterThan(20)
    expect(tiles.length).toBeLessThan(all / 3)
    const c = tileVolume(p, tiles[0], 'sphere', VOLUME)
    expect(Math.abs((c.leftFov + c.rightFov) / 2)).toBeLessThan(5)
    // 後ろ（方位 180°）は入らない
    expect(tiles.every((t) => tileVolume(p, t, 'sphere', VOLUME).leftFov < 120)).toBe(true)
  })

  it('±180° をまたいで見るときは、両端のタイルを選ぶ', () => {
    const xs = visibleTiles(p, 5, 'sphere', VOLUME, { ...view, yaw: 180 }).map((t) => t.x)
    expect(xs).toContain(0)
    expect(xs).toContain(levelSize(p, 5).cols - 1)
  })
})
