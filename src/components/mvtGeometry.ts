// MVT の地物の形を、Canvas に描きやすい形へ整える純関数（Cesium の MvtImageryProvider が使う）。
// 密集地の building は、1 地物（MultiPolygon）が数万〜十万点になり、1 回の fill で数百 ms かかる（計測）。
// そこで、①画面上で 1 px に満たない間隔の点を間引き、②ポリゴンを外環ごとに区切って小さな塊に分け、塊ごとに描く（塊の間でフレームを譲れる）。

export interface Pt {
  x: number
  y: number
}

/** 点を px へ変換し、直前に残した点との距離が minDist 未満のものを捨てる（最初と最後は残す）。閉じるポリゴンの環は、残りが 3 点未満なら空 */
export function decimateRing(ring: readonly Pt[], scale: number, minDist: number, closed: boolean): [number, number][] {
  const out: [number, number][] = []
  const min2 = minDist * minDist
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i].x * scale
    const y = ring[i].y * scale
    const last = out[out.length - 1]
    const edge = i === 0 || i === ring.length - 1
    if (last && !edge && (x - last[0]) ** 2 + (y - last[1]) ** 2 < min2) continue
    // 最後の点が直前とほぼ同じなら、置き換える（始点には戻さない）
    if (last && i === ring.length - 1 && (x - last[0]) ** 2 + (y - last[1]) ** 2 < min2 && out.length > 1) {
      out[out.length - 1] = [x, y]
      continue
    }
    out.push([x, y])
  }
  return closed && out.length < 3 ? [] : out
}

const signedArea = (ring: readonly Pt[]) => {
  let a = 0
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) a += (ring[i].x - ring[j].x) * (ring[i].y + ring[j].y)
  return a
}

/**
 * ポリゴンの環を、外環 + その穴の組（ポリゴン）に分け、点の合計が maxPoints を超えない塊にまとめる。
 * 外環の向きは最初の環に合わせる（vector-tile の classifyRings と同じ規則）。穴は直前の外環と同じ塊に入る
 */
export function batchPolygonRings(rings: readonly (readonly Pt[])[], maxPoints: number): (readonly Pt[])[][] {
  const polygons: (readonly Pt[])[][] = []
  let first: boolean | undefined
  let cur: (readonly Pt[])[] | undefined
  for (const ring of rings) {
    const a = signedArea(ring)
    if (a === 0) continue
    first ??= a < 0
    if (first === a < 0) {
      cur = [ring]
      polygons.push(cur)
    } else cur?.push(ring)
  }
  const batches: (readonly Pt[])[][] = []
  let batch: (readonly Pt[])[] = []
  let n = 0
  for (const poly of polygons) {
    const pts = poly.reduce((s, r) => s + r.length, 0)
    if (batch.length > 0 && n + pts > maxPoints) {
      batches.push(batch)
      batch = []
      n = 0
    }
    batch.push(...poly)
    n += pts
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}
