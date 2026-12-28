// エンジン非依存の KML 文書モデル（OGC KML 2.3 の Phase 1 範囲）。
// 座標は [経度, 緯度, 標高(m)]（WGS84 / EPSG:4326）。

import type { Keep, Namespaces } from './xml-extra'

export type Coord = [lon: number, lat: number, alt: number]

/** 高度モード。clampToSeaFloor / relativeToSeaFloor は gx:altitudeMode（altitude-mode.ts 参照） */
export type AltitudeMode = 'clampToGround' | 'relativeToGround' | 'absolute' | 'clampToSeaFloor' | 'relativeToSeaFloor'

export interface PointGeom {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  type: 'Point'
  coordinates: Coord
  altitudeMode: AltitudeMode
  extrude: boolean
}
export interface LineStringGeom {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  type: 'LineString'
  coordinates: Coord[]
  altitudeMode: AltitudeMode
  extrude: boolean
  tessellate: boolean
}
export interface PolygonGeom {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  type: 'Polygon'
  outer: Coord[]
  inner: Coord[][]
  altitudeMode: AltitudeMode
  extrude: boolean
  tessellate: boolean
}
export interface MultiGeometryGeom {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  type: 'MultiGeometry'
  geometries: Geometry[]
}
/** <ResourceMap> の <Alias>。モデルの中の参照名（sourceHref。モデル基準）を、KML 基準のファイル（targetHref）に対応づける */
export interface ModelAlias {
  targetHref?: string
  sourceHref?: string
}
/**
 * <Model>（3D モデル）。coordinates は <Location>（原点を置く位置）。角度は度、scale は軸ごとの倍率。
 * 軸と回転の向きの扱いは docs/model-profile.md
 */
export interface ModelGeom {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  type: 'Model'
  coordinates: Coord
  altitudeMode: AltitudeMode
  heading: number
  tilt: number
  roll: number
  scale: { x: number; y: number; z: number }
  link?: Link
  aliases: ModelAlias[]
}
export type Geometry = PointGeom | LineStringGeom | PolygonGeom | ModelGeom | MultiGeometryGeom

/** 色は CSS の #rrggbb と不透明度 0..1 に分けて持つ（KML の aabbggrr から変換済み） */
export interface KmlColor {
  hex: string
  opacity: number
}

/** IconStyle の hotSpot（アイコンのうち座標に合わせる点）。units は KML の fraction / pixels / insetPixels */
export type HotSpotUnits = 'fraction' | 'pixels' | 'insetPixels'
export interface HotSpot {
  x: number
  y: number
  xunits: HotSpotUnits
  yunits: HotSpotUnits
}

export interface Style {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  id?: string
  icon?: { href?: string; scale?: number; color?: KmlColor; hotSpot?: HotSpot }
  label?: { scale?: number; color?: KmlColor }
  line?: { color?: KmlColor; width?: number }
  poly?: { color?: KmlColor; fill?: boolean; outline?: boolean }
  balloon?: { text?: string }
  list?: { listItemType?: string }
}

export interface StyleMap {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  id: string
  /** key は 'normal' | 'highlight'。値は styleUrl（#id）またはインライン Style */
  pairs: Record<string, string | Style>
}

export interface LookAt {
  longitude: number
  latitude: number
  altitude: number
  heading: number
  tilt: number
  range: number
  altitudeMode: AltitudeMode
}
export interface Camera {
  longitude: number
  latitude: number
  altitude: number
  heading: number
  tilt: number
  roll: number
  altitudeMode: AltitudeMode
}
export type AbstractView = ({ kind: 'LookAt' } & LookAt) | ({ kind: 'Camera' } & Camera)

/** Region の範囲（度）。minAltitude / maxAltitude は m */
export interface LatLonAltBox {
  north: number
  south: number
  east: number
  west: number
  minAltitude?: number
  maxAltitude?: number
  altitudeMode: AltitudeMode
}
/** Lod: 領域が画面上で占める大きさ（px）に応じた表示範囲。maxLodPixels = -1 は上限なし */
export interface Lod {
  minLodPixels: number
  maxLodPixels: number
  minFadeExtent: number
  maxFadeExtent: number
}
export interface Region {
  box: LatLonAltBox
  lod?: Lod
}

export type RefreshMode = 'onChange' | 'onInterval' | 'onExpire'
export type ViewRefreshMode = 'never' | 'onStop' | 'onRequest' | 'onRegion'
/**
 * NetworkLink の Link（旧形式の Url も読む）。省略された値は undefined のまま持ち（保存で値を足さないため）、
 * 既定値（refreshMode=onChange, refreshInterval=4, viewRefreshMode=never, viewRefreshTime=4, viewBoundScale=1）は使う側で補う
 */
export interface Link {
  href?: string
  refreshMode?: RefreshMode
  refreshInterval?: number
  viewRefreshMode?: ViewRefreshMode
  viewRefreshTime?: number
  viewBoundScale?: number
  viewFormat?: string
  httpQuery?: string
}

interface FeatureBase {
  /** 扱わない要素・属性（保存で書き戻す。xml-extra.ts） */
  keep?: Keep
  id?: string
  name?: string
  description?: string
  visibility: boolean
  open: boolean
  styleUrl?: string
  style?: Style
  view?: AbstractView
  region?: Region
}
export interface Placemark extends FeatureBase {
  kind: 'Placemark'
  geometry?: Geometry
}
export interface Folder extends FeatureBase {
  kind: 'Folder' | 'Document'
  children: Feature[]
}
/** 別の KML 資源への参照。取得した内容は文書モデルには入れない（kmlStore の派生エントリが持つ） */
export interface NetworkLink extends FeatureBase {
  kind: 'NetworkLink'
  link?: Link
  refreshVisibility: boolean
  flyToView: boolean
}
/** LatLonBox（地図画像を貼る範囲）。rotation は中心まわりの反時計回り（度） */
export interface LatLonBox {
  north: number
  south: number
  east: number
  west: number
  rotation?: number
}
/**
 * 地図画像を地表へ貼る GroundOverlay。範囲は LatLonBox か gx:LatLonQuad（4 隅。左下・右下・右上・左上の順）のどちらか。
 * 省略された値は undefined のまま持ち（保存で値を足さない）。altitude / altitudeMode は保持のみで、描画は地表に貼る
 */
export interface GroundOverlay extends FeatureBase {
  kind: 'GroundOverlay'
  /** Icon の href（http(s)・data URI・KMZ 内の相対パス） */
  href?: string
  /** 画像に掛ける色。描画では不透明度だけ使う */
  color?: KmlColor
  drawOrder?: number
  altitude?: number
  altitudeMode?: AltitudeMode
  box?: LatLonBox
  quad?: [Coord, Coord, Coord, Coord]
}
/** vec2Type（画像・画面上の点や大きさ）の単位。fraction は割合、pixels は px、insetPixels は右上の角からの px（x は右から、y は上から） */
export type Units = 'fraction' | 'pixels' | 'insetPixels'
/** vec2Type。省略された属性は undefined のまま持ち（保存で値を足さない）、既定値（x = y = 1、単位 fraction）は使う側で補う */
export interface Vec2 {
  x?: number
  y?: number
  xunits?: Units
  yunits?: Units
}
/**
 * 画面に固定の画像（凡例・ロゴなど）。overlayXY（画像上の点。原点は画像の左下）を screenXY（画面上の点。原点は画面の左下）へ
 * 対応づけて置く。size は -1 が元の寸法、0 が縦横比の維持、n が寸法の指定。rotation は反時計回り（度）で、rotationXY（画面上の点）が中心。
 * 要素が省略されたときの既定値は仕様に無い（src/kml/screen-overlay.ts の仮定）ので、省略は undefined のまま持つ
 */
export interface ScreenOverlay extends FeatureBase {
  kind: 'ScreenOverlay'
  href?: string
  color?: KmlColor
  drawOrder?: number
  overlayXY?: Vec2
  screenXY?: Vec2
  rotationXY?: Vec2
  size?: Vec2
  rotation?: number
}
/** PhotoOverlay の形状。rectangle は平面の写真、cylinder・sphere は全周写真（視点のまわりを取り囲む） */
export type PhotoShape = 'rectangle' | 'cylinder' | 'sphere'
/**
 * 視体積（写真が、視点から見て占める角度）。leftFov・rightFov は水平（左が負）、bottomFov・topFov は垂直（下が負）の角度（度）。
 * near は、視点から写真の面までの距離（m）。省略は undefined のまま持つ（保存で値を足さない）
 */
export interface ViewVolume {
  leftFov?: number
  rightFov?: number
  bottomFov?: number
  topFov?: number
  near?: number
}
/** 画像ピラミッド（大きな写真のタイル）。保持のみ（表示は、レベル 0 の 1 枚だけ試みる） */
export interface ImagePyramid {
  tileSize?: number
  maxWidth?: number
  maxHeight?: number
  gridOrigin?: 'lowerLeft' | 'upperLeft'
}
/**
 * 写真を、位置（Point）に結びつけ、視点（view の Camera）から見る PhotoOverlay。写真は、画面では、ビューアーで見る。
 * href は Icon の href（http(s)・data URI・KMZ 内の相対パス）。マーカーの絵は、Style の IconStyle
 */
export interface PhotoOverlay extends FeatureBase {
  kind: 'PhotoOverlay'
  href?: string
  color?: KmlColor
  drawOrder?: number
  /** 写真の回転（度。-180〜180） */
  rotation?: number
  viewVolume?: ViewVolume
  imagePyramid?: ImagePyramid
  point?: PointGeom
  shape?: PhotoShape
}
/** gx:Playlist の項目のうち、再生するもの。SoundCue と AnimatedUpdate は、ほかの項目と同時に進む（時間を取らない） */
export type TourItem =
  | { type: 'flyTo'; duration: number; mode: 'bounce' | 'smooth'; view?: AbstractView }
  | { type: 'wait'; duration: number }
  | { type: 'pause' }
  | { type: 'sound'; href: string; delayedStart: number }
  /** changes は <Update> の targetHref 以外の中身（XML） */
  | { type: 'update'; targetHref: string; changes: string; delayedStart: number; duration: number }
/** gx:Tour（KML 2.3 では Tour）。gx:Playlist は XML のまま keep に持ち（保存はそのまま）、items は再生のために読んだもの */
export interface Tour extends FeatureBase {
  kind: 'Tour'
  /** 読み込んだときの要素名 */
  tag: 'gx:Tour' | 'Tour'
  items: TourItem[]
}
export type Feature = Placemark | Folder | NetworkLink | GroundOverlay | ScreenOverlay | PhotoOverlay | Tour

/** 子を持つ（Document / Folder）なら子の一覧、それ以外は空 */
export function childrenOf(f: Feature): Feature[] {
  return f.kind === 'Folder' || f.kind === 'Document' ? f.children : []
}

export interface KmlDocument {
  root: Folder
  /** id（# 無し）→ Style */
  styles: Record<string, Style>
  styleMaps: Record<string, StyleMap>
  /** パース時の警告（未対応要素・不正な座標など）。黙って捨てないために残す */
  warnings: string[]
  /** <kml> 直下の扱わない要素・属性（NetworkLinkControl など） */
  keep?: Keep
  /** 残した要素が使う名前空間 */
  namespaces?: Namespaces
}
