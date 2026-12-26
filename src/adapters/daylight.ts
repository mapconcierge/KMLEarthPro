// 3D の太陽は、いつも日中にする（実時刻だと、夜の時間帯は地表と建物が暗くなる）。
// 見ている経度が昼になる時刻を使う。日付は、極地以外で太陽が昇る春分に固定する

/** 経度 lng（度）の太陽時が、およそ hour 時になる日時 */
export function daylightDate(lng: number, hour = 12): Date {
  return new Date(Date.UTC(2026, 2, 20, hour) - (lng / 15) * 3_600_000)
}
