/** 傾き（真上 = 0°、水平 = 90°）に応じた globe.maximumScreenSpaceError。40° までは既定の 2、80° 以上で 4 */
export function sseForTilt(tiltDeg: number): number {
  const t = Math.min(Math.max((tiltDeg - 40) / 40, 0), 1)
  return 2 + 2 * t
}
