/**
 * Navara の面（polygon）の不透明度の補正。
 * Navara 0.3.1 で、面の opacity < 1 は、設定値より実効の不透明度がかなり低く出る（実測。地表に貼る面も浮かせた面も同じ）:
 *   設定 0.2 / 0.4 / 0.6 / 0.8 / 1.0 → 実効 約 0.07 / 0.155 / 0.30 / 0.52 / 1.0
 * KML の指定どおりの濃さで描くため、欲しい実効の不透明度から、設定すべき opacity を逆引きする（区間ごとの線形補間）。
 * 実測の表なので、Navara を更新したら測り直すこと（e2e/polygon-elevated.e2e.ts が実効の不透明度を確かめる）
 */
const MEASURED: [setting: number, effective: number][] = [
  [0, 0],
  [0.2, 0.07],
  [0.4, 0.155],
  [0.6, 0.3],
  [0.8, 0.52],
  [1, 1],
]

/** 実効の不透明度 desired（0..1）にするための、Navara の面の opacity */
export function compensatePolygonOpacity(desired: number): number {
  const d = Math.min(Math.max(desired, 0), 1)
  for (let i = 1; i < MEASURED.length; i++) {
    const [s0, e0] = MEASURED[i - 1]
    const [s1, e1] = MEASURED[i]
    if (d <= e1) return s0 + ((d - e0) / (e1 - e0)) * (s1 - s0)
  }
  return 1
}
