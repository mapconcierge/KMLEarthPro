import { googleIconUrl } from './google-icons'
import { DEFAULT_PANO_VOLUME, halfVFovFromAspect, resolveVolume, type FullVolume } from './photo-geometry'
import type { AbstractView, PhotoOverlay, PhotoShape } from './types'

/**
 * 「追加 ▸ フォト オーバーレイ」の部品（純関数。エンジン・画面に依存しない）。
 * 写真は、位置（point。写っている場所）と、視点（camera。写真を見る位置・向き）と、視体積（volume。写真が視点から占める角度）で決まる。
 * 方位 heading は、北 = 0 の時計回り（度）。tilt は、真下 = 0・水平 = 90（KML の Camera と同じ）
 */
export interface PhotoGeo {
  shape: PhotoShape
  /** 写真の位置（写っている場所） */
  point: { lng: number; lat: number }
  /** 視点。altitude は、地表からの高さ（m。relativeToGround） */
  camera: { lng: number; lat: number; altitude: number; heading: number; tilt: number; roll: number }
  volume: FullVolume
  /** 写真の回転（度。-180〜180） */
  rotation: number
}

const M_PER_DEG_LAT = 110_540
const M_PER_DEG_LON_EQ = 111_320
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

/** 角度を (-180, 180] に */
export const wrap180 = (a: number): number => {
  const x = ((((a + 180) % 360) + 360) % 360) - 180
  return x === -180 ? 180 : x
}
/** 角度を [0, 360) に */
export const wrap360 = (a: number): number => ((a % 360) + 360) % 360

type LL = { lng: number; lat: number }
/** 2 点間の東向き・北向きの距離（m。近距離の等距円筒近似） */
const offsetM = (a: LL, b: LL): [number, number] => [(b.lng - a.lng) * M_PER_DEG_LON_EQ * Math.cos(rad((a.lat + b.lat) / 2)), (b.lat - a.lat) * M_PER_DEG_LAT]

export const distanceM = (a: LL, b: LL): number => Math.hypot(...offsetM(a, b))
/** a から b を見た方位（北 = 0 の時計回り。0〜360） */
export const bearingTo = (a: LL, b: LL): number => {
  const [e, n] = offsetM(a, b)
  return wrap360(deg(Math.atan2(e, n)))
}
/** origin から、方位 bearing へ meters 進んだ点 */
export const destination = (origin: LL, bearing: number, meters: number): LL => ({
  lng: origin.lng + (meters * Math.sin(rad(bearing))) / (M_PER_DEG_LON_EQ * Math.cos(rad(origin.lat))),
  lat: origin.lat + (meters * Math.cos(rad(bearing))) / M_PER_DEG_LAT,
})

/** 形状ごとの、視体積の既定。矩形は、写真の縦横比で（水平 ±30°）。球は全周、円筒は、横が全周・縦は、写真の縦横比が歪まない高さ */
export function volumeForShape(shape: PhotoShape, aspect: number): FullVolume {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 4 / 3
  if (shape === 'sphere') return { ...DEFAULT_PANO_VOLUME }
  if (shape === 'cylinder') {
    // 半径 1 の円筒の周は 2π。写真の縦横比 a で、高さは 2π / a（y = ±π / a）。視点から見た上下の角度は atan(π / a)
    const v = Math.min(89, deg(Math.atan(Math.PI / a)))
    return { leftFov: -180, rightFov: 180, bottomFov: -v, topFov: v, near: DEFAULT_PANO_VOLUME.near }
  }
  const v = halfVFovFromAspect(30, a)
  return { leftFov: -30, rightFov: 30, bottomFov: -v, topFov: v, near: 10 }
}

/** 視点を写真の位置から離す、既定の距離（m）: 画面の幅の約 1/3（20〜5000 m） */
export function defaultFarM(anchor: { lat: number; widthDeg: number }): number {
  const widthM = (anchor.widthDeg / 0.6) * M_PER_DEG_LON_EQ * Math.cos(rad(anchor.lat))
  return Math.min(5000, Math.max(20, widthM / 3))
}

/**
 * 新しい写真の既定の位置・視点。写真の位置は、画面の中心（anchor）。矩形は、その南から（画面の幅の約 1/3 手前）、北（写真の方）を見る。
 * 球・円筒は、写真の位置に立って（視点 = 写真の位置）、北を見る。aspect は、写真の縦横比（幅 / 高さ）
 */
export function defaultPhotoGeo(anchor: { lng: number; lat: number; widthDeg: number }, aspect: number, shape: PhotoShape = 'rectangle'): PhotoGeo {
  const point = { lng: anchor.lng, lat: anchor.lat }
  const d = defaultFarM(anchor)
  const pano = shape !== 'rectangle'
  const cam = pano ? point : destination(point, 180, d)
  return { shape, point, camera: { lng: cam.lng, lat: cam.lat, altitude: 2, heading: 0, tilt: 90, roll: 0 }, volume: volumeForShape(shape, aspect), rotation: 0 }
}

/** 形状を変える: 視体積を、その形状の既定に。球・円筒は、視点を写真の位置に（立って見回す）。矩形に戻すときは、視点を、写真の位置の手前に離す */
export function changeShape(g: PhotoGeo, shape: PhotoShape, aspect: number, farM: number): PhotoGeo {
  if (shape === g.shape) return g
  const volume = volumeForShape(shape, aspect)
  if (shape !== 'rectangle') return { ...g, shape, volume, camera: { ...g.camera, lng: g.point.lng, lat: g.point.lat } }
  const cam = distanceM(g.camera, g.point) < 1 ? destination(g.point, wrap360(g.camera.heading + 180), farM) : g.camera
  return { ...g, shape, volume, camera: { ...g.camera, lng: cam.lng, lat: cam.lat } }
}

/** 視点から、写真の位置の方を向く（heading）。視点と写真の位置が同じなら、そのまま */
export function aimAtPoint(g: PhotoGeo): PhotoGeo {
  if (distanceM(g.camera, g.point) < 0.5) return g
  return { ...g, camera: { ...g.camera, heading: Math.round(bearingTo(g.camera, g.point) * 100) / 100 } }
}

/** 視点（PhotoGeo.camera）から、KML の Camera（地表からの高さ = relativeToGround） */
export function cameraView(c: PhotoGeo['camera']): AbstractView {
  return { kind: 'Camera', longitude: c.lng, latitude: c.lat, altitude: c.altitude, heading: wrap360(c.heading), tilt: c.tilt, roll: c.roll, altitudeMode: 'relativeToGround' }
}

/**
 * 既存の PhotoOverlay から、編集用の位置・視点・視体積を作る。位置（Point）が無ければ null。
 * 視点が Camera ならその値。無い・LookAt のときは、写真の位置の南から北を見る既定の視点（編集で触らなければ、文書の視点は、そのまま保つ）。
 * 注意: Camera の高さは、altitudeMode に関わらず「地表からの高さ」として扱う（触らなければ、元の値を保つ）
 */
export function geoFromPhotoOverlay(f: PhotoOverlay, widthDeg = 0.006): PhotoGeo | null {
  if (!f.point) return null
  const [lng, lat] = f.point.coordinates
  const shape = f.shape ?? 'rectangle'
  const v = f.view
  const def = defaultPhotoGeo({ lng, lat, widthDeg }, 4 / 3, shape)
  const camera =
    v && v.kind === 'Camera'
      ? { lng: v.longitude, lat: v.latitude, altitude: v.altitude, heading: v.heading, tilt: v.tilt, roll: v.roll }
      : def.camera
  return { shape, point: { lng, lat }, camera, volume: resolveVolume(shape, f.viewVolume), rotation: f.rotation ?? 0 }
}

export interface NewPhotoInput {
  name: string
  description: string
  /** Icon の href（KMZ の相対パス・http(s) の URL など） */
  href: string
  geo: PhotoGeo
}

/** 新しい PhotoOverlay（マーカーは、Google 互換のカメラのアイコン。視点は Camera、写真の位置は Point） */
export function newPhotoOverlay(i: NewPhotoInput): PhotoOverlay {
  const { geo } = i
  return {
    kind: 'PhotoOverlay',
    name: i.name,
    description: i.description.trim() ? i.description : undefined,
    visibility: true,
    open: false,
    style: { icon: { href: googleIconUrl('kml/shapes/camera.png'), scale: 1.1 }, label: { scale: 1, color: { hex: '#ffffff', opacity: 1 } } },
    view: cameraView(geo.camera),
    href: i.href,
    rotation: geo.rotation ? geo.rotation : undefined,
    viewVolume: { ...geo.volume },
    point: { type: 'Point', coordinates: [geo.point.lng, geo.point.lat, 0], altitudeMode: 'clampToGround', extrude: false },
    shape: geo.shape,
  }
}
