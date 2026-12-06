// 画面の点 → 地表の経緯度（unproject）を、地点 → 画面（project）の逆引きで求める。
// project は 3 エンジンとも実装済み（エンジン間の画面座標が一致することを E2E で確かめている）ので、それを使えば、
// 画面の見え方と必ず一致する（往復で誤差が出ない）。ニュートン法（有限差分のヤコビアン）で、画面上の目標の点へ近づける。
// 地形の標高は、地点ごとに変わるので、反復の中で引き直す（ground）。

/** 地点（経度・緯度・楕円体高）が画面のどこに映るか（CSS px）。映らなければ null */
export type ProjectFn = (lng: number, lat: number, height: number) => [number, number] | null
/** 経緯度の地表の楕円体高（m）。分からなければ 0 を返す */
export type GroundFn = (lng: number, lat: number) => number | Promise<number>

export interface Unprojected {
  lng: number
  lat: number
  /** 地表の楕円体高（m） */
  height: number
}

export interface UnprojectOptions {
  /** 目標との画面上の許容誤差（px） */
  tolerancePx?: number
  /** 反復の上限 */
  maxIterations?: number
}

/**
 * target（キャンバス左上からの CSS px）に映る地表の点を求める。guess は、反復の初期値（ドラッグ中は直前の位置）。
 * 近づけない（映らない・収束しない・目標から大きく外れる）ときは null
 */
export async function unprojectByNewton(
  project: ProjectFn,
  target: [number, number],
  guess: [number, number],
  ground: GroundFn = () => 0,
  opts: UnprojectOptions = {},
): Promise<Unprojected | null> {
  const tol = opts.tolerancePx ?? 0.5
  const maxIter = opts.maxIterations ?? 12
  let [lng, lat] = guess
  let height = await ground(lng, lat)
  for (let i = 0; i < maxIter; i++) {
    const p = project(lng, lat, height)
    if (!p) return null
    const ex = p[0] - target[0]
    const ey = p[1] - target[1]
    if (Math.hypot(ex, ey) <= tol) return { lng, lat, height }
    // 有限差分のヤコビアン（度あたりの px）
    const d = 1e-5
    const a = project(lng + d, lat, height)
    const b = project(lng, lat + d, height)
    if (!a || !b) return null
    const j11 = (a[0] - p[0]) / d
    const j21 = (a[1] - p[1]) / d
    const j12 = (b[0] - p[0]) / d
    const j22 = (b[1] - p[1]) / d
    const det = j11 * j22 - j12 * j21
    if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null
    // J * delta = -e
    let dLng = (-ex * j22 + ey * j12) / det
    let dLat = (-ey * j11 + ex * j21) / det
    // 1 回で大きく動きすぎないようにする（地球の裏側へ飛ばない）
    const max = 5
    const m = Math.max(Math.abs(dLng), Math.abs(dLat))
    if (m > max) {
      dLng *= max / m
      dLat *= max / m
    }
    lng += dLng
    lat = Math.max(-89.9, Math.min(89.9, lat + dLat))
    if (lng > 180) lng -= 360
    else if (lng < -180) lng += 360
    height = await ground(lng, lat) // 地形の標高は地点で変わる
  }
  const p = project(lng, lat, height)
  return p && Math.hypot(p[0] - target[0], p[1] - target[1]) <= tol * 4 ? { lng, lat, height } : null
}
