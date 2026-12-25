// いまの視点と構図を、KML の LookAt で表す。座標は WGS84（EPSG:4326）、楕円体は WGS84

export interface Point3 {
  lng: number
  lat: number
  /** 楕円体高（m） */
  height: number
}

export interface LookAtValues {
  longitude: number
  latitude: number
  /** 注視点の標高（m。ジオイド基準）。分からなければ null（clampToGround で出す） */
  altitude: number | null
  heading: number
  tilt: number
  range: number
}

const A = 6_378_137
const E2 = 6.694_379_990_14e-3
const rad = (d: number) => (d * Math.PI) / 180

function toEcef({ lng, lat, height }: Point3): [number, number, number] {
  const n = A / Math.sqrt(1 - E2 * Math.sin(rad(lat)) ** 2)
  const r = (n + height) * Math.cos(rad(lat))
  return [r * Math.cos(rad(lng)), r * Math.sin(rad(lng)), (n * (1 - E2) + height) * Math.sin(rad(lat))]
}

/**
 * 注視点から見たカメラの位置で、range・tilt・heading を決める（KML の LookAt の定義。地球の曲率が入る）。
 * ほぼ真下を見ていて方位が定まらないときは、カメラの方位を使う
 */
export function lookAtFrom(camera: Point3 & { heading: number }, target: Point3): Pick<LookAtValues, 'heading' | 'tilt' | 'range'> {
  const c = toEcef(camera)
  const t = toEcef(target)
  const d = [c[0] - t[0], c[1] - t[1], c[2] - t[2]]
  const lo = rad(target.lng)
  const la = rad(target.lat)
  const east = -Math.sin(lo) * d[0] + Math.cos(lo) * d[1]
  const north = -Math.sin(la) * Math.cos(lo) * d[0] - Math.sin(la) * Math.sin(lo) * d[1] + Math.cos(la) * d[2]
  const up = Math.cos(la) * Math.cos(lo) * d[0] + Math.cos(la) * Math.sin(lo) * d[1] + Math.sin(la) * d[2]
  const range = Math.hypot(...d)
  const tilt = (Math.atan2(Math.hypot(east, north), up) * 180) / Math.PI
  const heading = tilt < 0.1 ? camera.heading : (Math.atan2(-east, -north) * 180) / Math.PI
  return { heading: ((heading % 360) + 360) % 360, tilt, range }
}

/** 小数 digits 桁までで、末尾の 0 を省く */
const num = (v: number, digits: number) => String(Number(v.toFixed(digits)) + 0)

/** 1 行の LookAt 要素 */
export function formatLookAt(v: LookAtValues): string {
  const tags: [string, string][] = [
    ['longitude', num(v.longitude, 6)],
    ['latitude', num(v.latitude, 6)],
    ['altitude', v.altitude === null ? '0' : num(v.altitude, 0)],
    ['heading', num(v.heading, 1) === '360' ? '0' : num(v.heading, 1)],
    ['tilt', num(v.tilt, 1)],
    ['range', num(v.range, 0)],
    ['altitudeMode', v.altitude === null ? 'clampToGround' : 'absolute'],
  ]
  return `<LookAt>${tags.map(([k, x]) => `<${k}>${x}</${k}>`).join('')}</LookAt>`
}
