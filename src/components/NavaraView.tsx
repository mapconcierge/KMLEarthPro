import { flyArrived, isFlyPending } from '../store/pendingFly'
import type { AbstractView } from '../kml/types'
import { useEffect, useRef, useState } from 'react'
import ThreeView, { geodeticToVector3, TERRARIUM_ELEVATION_DECODER, type Source } from '@navaramap/three'
import { DefaultPlugin, type DefaultDescriptions } from '@navaramap/three-default-plugin'
import { daylightDate } from '../adapters/daylight'
import { addKmlToNavara, addNavaraHighlight, flyToNavaraView, removeKmlFromNavara, setNavaraVisibleKeys, type NavaraKml } from '../adapters/navara-kml'
import { lateIconRedraw } from '../adapters/icon-wait'
import { navaraRegionView } from '../adapters/navara-view'
import { geoidHeight } from '../adapters/geoid'
import { attachModels } from '../adapters/model-controller'
import { createNavaraModels } from '../adapters/navara-model'
import { elevatedGeometries, resolveAltitudes } from '../kml/altitude'
import { hasRegions, type RegionView } from '../kml/region'
import { isFiltered, shownKeys, timeKeys } from '../store/shownFeatures'
import { useTimeStore } from '../store/timeStore'
import { parseFeaturePath, placemarkKeys, resolveFlyView, type FeaturePath } from '../kml/target'
import { ingestDrop } from '../kml/ingest'
import { VERTICAL_FOV_DEG } from '../kml/camera'
import { normalizeHeading, useCameraStore } from '../store/cameraStore'
import { INITIAL_POSE } from '../store/initialCamera'
import { useEngineStore } from '../store/engineStore'
import { registerDebug } from '../debug'
import { useLayerStore } from '../store/layerStore'
import { IMAGERY_MAX_ZOOM, IMAGERY_TILES, IMAGERY_URL } from '../adapters/mapterhorn-imagery'
import { EOX_MAX_ZOOM, EOX_TILES, EOX_URL } from '../adapters/eox-cloudless'
import { unprojectByNewton } from '../kml/unproject'
import { isGeometryEditing } from '../store/geometryEdit'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { FLY_DURATION_MS, placeToPose, usePlaceStore } from '../store/placeStore'
import { exaggerate, jumpDuration, useSettings } from '../store/settingsStore'
import './NavaraView.css'
import { gridCenter, gridDrawer } from '../adapters/grid-layer'
import { navaraGrid } from '../adapters/navara-grid'
import { capExtent } from '../kml/grid'
import { t } from '../i18n'

type InitState = 'idle' | 'loading' | 'ready' | 'error' | 'needs-reload'

interface Props {
  visible: boolean
}

// Re:Earth Papers: OpenStreetMap (Protomaps) から描画済みのラスター基図。
// z0-22 と深いため、地球儀から街区まで 1 ソースで賄える。
// 自前でベクタータイルを配色する必要がなくなり、グローブのタイル分割深度も
// このラスターが決めるのでドレープ解像度の問題も起きない。
const PAPERS_TILES = 'https://papers.reearth.land/styles/papers-light/tile/{z}/{x}/{y}.webp'
const PAPERS_MAX_ZOOM = 22

// Re:Earth Terrain: Mapterhorn を EGM2008 ジオイドで補正したグローバル標高。
// terrarium エンコーディング、配信形式は WebP
const TERRAIN_TILES = 'https://terrain.reearth.land/mapterhorn-egm08/terrarium/ellipsoid/{z}/{x}/{y}.webp'
const TERRAIN_MAX_ZOOM = 14
// NOTE: z0 タイル (.../ellipsoid/0/0/0.webp) は配信側が 500 を返す（z1 以降は正常）。
// コンソールに 1 件エラーが出るが描画への影響はない。minZoom: 1 で回避しようとすると
// グローブ表面が描画されなくなるため、設定しない

// Re:Earth Buildings: Overture Maps 由来のグローバル 3D 建物（3D Tiles）。
// 常時載せるとタイル読み込みを占有し、基図と地形の取得が止まる
// （実測: 建物ありで Papers は z2 止まり、建物なしで z15 まで到達）。
// 建物が意味を持つ縮尺に入ったときだけ載せ、離れたら外す。
// 閾値に幅を持たせて境界での付け外しの往復を防ぐ。
const BUILDINGS_TILESET = 'https://buildings.reearth.land/tileset.json'
// 地形（terrain レイヤー）は大縮尺になってから載せる。地球全体が見える縮尺で実際の標高を使うと、
// 地表のメッシュに黒い筋や欠けが出る（Navara 0.1.1 / 0.3.1 で確認。KMLEarthPro の Issue #8）。
// 外している間は粗い楕円体メッシュになり、地球の輪郭が多面体に見える。標高 0 m のタイルなら出ないことと、
// 標高データの値自体に異常が無いことは確認済みだが、メッシュ側の原因は未特定。閾値に幅を持たせて付け外しの往復を防ぐ
const TERRAIN_ADD_ZOOM = 10
const TERRAIN_REMOVE_ZOOM = 9
/** 標高の取得を待つ上限（ms）と、超えたあとに取りに行かない時間（ms） */
const SAMPLE_TIMEOUT_MS = 1500
const SAMPLE_PAUSE_MS = 4000
const BUILDINGS_ADD_ZOOM = 14
const BUILDINGS_REMOVE_ZOOM = 12
// 夜側で建物が黒く潰れないように足す環境光の強さ
const BUILDING_AMBIENT_INTENSITY = 0.6


export default function NavaraView({ visible }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<ThreeView<DefaultDescriptions> | null>(null)
  // init() は非同期のため viewRef だけでは StrictMode の二重実行を防げない
  const initStartedRef = useRef(false)
  const [initState, setInitState] = useState<InitState>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    // Navara の worker pool はページ内で一度しか初期化できないため、
    // 2D/3D 切替では view を破棄せず初回のみ生成して使い回す
    if (!visible || !containerRef.current || initStartedRef.current) return

    if (!window.crossOriginIsolated) {
      setInitState('needs-reload')
      return
    }

    initStartedRef.current = true
    setInitState('loading')

    const init = async () => {
      const view = new ThreeView<DefaultDescriptions>({
        container: containerRef.current!,
        shadow: true,
      })

      const defaultPlugin = new DefaultPlugin()
      view.addPlugin(defaultPlugin)

      await view.init()
      viewRef.current = view

      defaultPlugin.addDefaultPhotorealScene()

      // 太陽は、見ている場所がいつも日中になる時刻にする（経度が 1 度以上変わったら合わせ直す）。
      // 正午ではなく午前 9 時（東京で高度 約 35°）。高い太陽だと、浮かせた面（発光あり）の色が白く飛ぶ
      let sunLng: number | undefined
      const daylight = () => {
        const { lng } = view.camera.positionGeographic
        if (sunLng !== undefined && Math.abs(lng - sunLng) < 1) return
        sunLng = lng
        view.atmosphere.date = daylightDate(lng, 9)
      }
      view.on('postUpdate', daylight)

      // 建物 3D Tiles はシーンの光で陰影がつく。陰になる面が黒く沈まないように、
      // 一定の環境光を足す（昼は太陽光が主になるので陰影はそのまま残る）
      view.addLight({ ambient: { intensity: BUILDING_AMBIENT_INTENSITY } })

      // pitch は nose up positive → -90 で真下（地球俯瞰）、heading 0 で北が上
      view.camera.fov = VERTICAL_FOV_DEG // 縦画角は 3 エンジン共通（Issue #9）
      view.setCamera({ lng: INITIAL_POSE.lng, lat: INITIAL_POSE.lat, height: INITIAL_POSE.height, pitch: INITIAL_POSE.pitch, heading: INITIAL_POSE.heading })
      // 地形（DEM ソース）の標高。「地形」がオフのときは、平らな地球（標高 0 m）に合わせて 0 を返す
      // （高度つきの KML・カメラの換算・groundHeight が、見えている地球と一致する）。取得できなければ undefined（呼び出し側が 0 m 扱い）
      // 地形レイヤー（起伏を描く層）。大縮尺のときだけ付ける（下の postUpdate）
      let terrainLayer: ReturnType<typeof view.addLayer> | null = null
      // 地形レイヤーがある間の標高は、強調後の値。無い間は元の値なので、ここで掛ける
      const heightsAt = async (points: { lat: number; lng: number }[]): Promise<(number | undefined)[]> =>
        useLayerStore.getState().terrain
          ? (await view.sampleTerrainMostDetailed(dem, points)).map((r) => (terrainLayer || r.height === undefined ? r.height : exaggerate(r.height)))
          : points.map(() => 0)
      // 画面操作・カメラ用の標高（unproject・groundHeight・飛行）。sampleTerrainMostDetailed は、マウスで動かしたあとなどに**完了しない**ことがある
      // （Navara 0.3.1 で確認。待ち続けると、画面の点から地表を求める処理・ショートカットが止まる）。そこで、待つのは SAMPLE_TIMEOUT_MS までにして、
      // 超えたら、しばらく（SAMPLE_PAUSE_MS）は標高を取りに行かず、直近に取れた標高（なければ 0 m）を返す。
      // KML の高度の解決（描画）は、正確さが要るので、待つ（heightsAt のまま）
      const sampleCache = new Map<string, number>()
      const cacheKey = (p: { lat: number; lng: number }) => `${p.lng.toFixed(3)},${p.lat.toFixed(3)}`
      let lastSampled = 0
      let samplePausedUntil = 0
      const quickHeightsAt = async (points: { lat: number; lng: number }[]): Promise<(number | undefined)[]> => {
        if (!useLayerStore.getState().terrain) return points.map(() => 0)
        const fallback = () => points.map((p) => sampleCache.get(cacheKey(p)) ?? lastSampled)
        if (Date.now() < samplePausedUntil) return fallback()
        const result = await Promise.race([
          heightsAt(points).catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), SAMPLE_TIMEOUT_MS)),
        ])
        if (!result) {
          samplePausedUntil = Date.now() + SAMPLE_PAUSE_MS
          return fallback()
        }
        result.forEach((h, i) => {
          if (typeof h === 'number' && Number.isFinite(h)) {
            sampleCache.set(cacheKey(points[i]), h)
            lastSampled = h
          }
        })
        return result
      }
      // 手元の標高（待たない）: 近く（約 100 m）で取れた標高、なければ直近に取れた標高。未取得なら、裏で取りに行く（重複して取らない）
      const warming = new Set<string>()
      const fastGroundAt = (lng: number, lat: number): number => {
        if (!useLayerStore.getState().terrain) return 0
        const p = { lng, lat }
        const k = cacheKey(p)
        const cached = sampleCache.get(k)
        if (cached === undefined && !warming.has(k) && warming.size < 8) {
          warming.add(k)
          void quickHeightsAt([p]).finally(() => warming.delete(k))
        }
        return cached ?? lastSampled
      }
      // エンジン切替でカメラ位置を引き継ぐための窓口（登録時に、保留されていたカメラがあれば適用される）
      useCameraStore.getState().register('3d-navara', {
        get: () => {
          // 初期化直後はカメラの位置がまだ無く、positionGeographic が例外を投げる
          try {
            const g = view.camera.positionGeographic
            const o = view.camera.orientation
            if (o.pitch === undefined || o.heading === undefined) return null
            return { lng: g.lng, lat: g.lat, height: g.height, heading: normalizeHeading(o.heading), pitch: o.pitch, roll: 0 }
          } catch {
            return null
          }
        },
        set: (pose) => view.setCamera({ lng: pose.lng, lat: pose.lat, height: pose.height, pitch: pose.pitch, heading: pose.heading }),
        project: (lng, lat, height) => {
          const r = view.canvas.getBoundingClientRect()
          const ndc = geodeticToVector3({ lng, lat, height }).project(view.camera.raw)
          if (ndc.z < -1 || ndc.z > 1) return null
          return [((ndc.x + 1) / 2) * r.width, ((1 - ndc.y) / 2) * r.height]
        },
        // project の逆引き（ニュートン法）。地形の標高（DEM）は、反復の中で地点ごとに引き直す。
        // 初期値は guess（ドラッグ中は直前の位置）、無ければカメラの真下
        unproject: async (x, y, guess, options) => {
          const project = (lng: number, lat: number, height: number): [number, number] | null => {
            const r = view.canvas.getBoundingClientRect()
            const ndc = geodeticToVector3({ lng, lat, height }).project(view.camera.raw)
            if (ndc.z < -1 || ndc.z > 1) return null
            return [((ndc.x + 1) / 2) * r.width, ((1 - ndc.y) / 2) * r.height]
          }
          const g = guess ?? (() => { try { const p = view.camera.positionGeographic; return [p.lng, p.lat] as [number, number] } catch { return null } })()
          if (!g) return null
          const heights = new Map<string, number>()
          // 反復の中で await するので、標高は先に引いて同期の関数にする（地点ごとに、近いものはキャッシュ）
          const ground = async (lng: number, lat: number) => {
            const k = `${lng.toFixed(5)},${lat.toFixed(5)}`
            let h = heights.get(k)
            if (h === undefined) {
              h = (await quickHeightsAt([{ lat, lng }]))[0] ?? 0
              heights.set(k, h)
            }
            return h
          }
          // ドラッグ中（fast）は、標高の取得を待たない。標高タイルが未取得の場所へ動かすと、取得を待つ間、ピン・点が引きずられて遅れるため。
          // 手元の標高（近くで取れたもの）で求め、取得は裏で進める（次の動きから効く）。離したあとは、正確な位置に直す
          return unprojectByNewton(project, [x, y], g, options?.fast ? async (lng, lat) => fastGroundAt(lng, lat) : ground)
        },
        groundHeight: async (lng, lat) => (await quickHeightsAt([{ lat, lng }]))[0] ?? 0,
      })

      // 標高タイルを地球表面として描画する
      const dem = view.addSource({
        type: 'raster-dem',
        url: TERRAIN_TILES,
        elevationDecoder: TERRARIUM_ELEVATION_DECODER(),
        tileSize: 512,
        maxZoom: TERRAIN_MAX_ZOOM,
      })
      // terrain レイヤーはズームに応じて付け外しする（TERRAIN_ADD_ZOOM のコメント参照）。
      // ソース（dem）は常に持つので、標高の取得（sampleTerrainMostDetailed）はレイヤー無しでも使える
      // 強調度の変更は、地形レイヤーを更新する（作り直すと、削除の後始末で 1 倍に戻る）。
      // Navara は変化があるときだけ描画し、postUpdate も回らないので、設定の変更を直接受ける
      useSettings.subscribe((st, prev) => {
        if (st.exaggeration === prev.exaggeration) return
        terrainLayer?.update({ terrain: { exaggeration: st.exaggeration } })
        view.forceUpdate()
      })
      view.on('postUpdate', () => {
        const zoom = view.camera.zoom
        if (zoom === undefined) return
        const wanted = useLayerStore.getState().terrain // パネルの「地形」。オフなら、ズームによらず付けない（平らな地球）
        if (!terrainLayer && wanted && zoom >= TERRAIN_ADD_ZOOM) {
          terrainLayer = view.addLayer({ type: 'terrain', source: dem, terrain: { exaggeration: useSettings.getState().exaggeration } })
        } else if (terrainLayer && (!wanted || zoom < TERRAIN_REMOVE_ZOOM)) {
          view.deleteLayerById(terrainLayer.id)
          terrainLayer = null
        }
      })

      // NOTE: 地形に太陽の陰影は付けていない（terrain レイヤーだけでは陰影が出ない）。
      // 同じ DEM に hillshade を指定した raster レイヤーを足すと陰影が付くが、夜の側は黒くなる。
      // 以前は併用すると地表が描画されなかったが、Navara 0.3.1 / 0.4.0 では再現しない（Issue #2・#3）。

      // EOxCloudless 2025（Sentinel-2 の雲なしモザイク）。Papers（OpenFreeMap 相当）より先に足して、その下に敷く。
      // ラスターは地表に貼るレイヤー数に上限がある（navara-overlay.ts）ので、基図は 3 枚（EOx・Mapterhorn Imagery・Papers。残り 1 枚はオーバーレイ用）まで
      const eox = view.addSource({ type: 'raster-tile', url: EOX_TILES, maxZoom: EOX_MAX_ZOOM })
      const eoxLayer = view.addLayer({ type: 'raster', source: eox })
      let eoxShown = true
      const applyEox = () => {
        const show = useLayerStore.getState().eox
        if (show === eoxShown) return
        eoxShown = show
        eoxLayer.update({ type: 'raster', source: eox, raster: { show } })
      }
      applyEox() // 初期化中にチェックが外されていた場合
      registerDebug('navara-eox', () => eoxShown)
      useLayerStore.subscribe((st, prev) => {
        if (st.eox !== prev.eox) applyEox()
      })
      // Mapterhorn Imagery: EOx の上、Papers の下。重なりは足した順なので、オフでもここで足しておく（オフでも z0・z1 の 5 枚は読まれる）
      const imagery = view.addSource({ type: 'raster-tile', url: IMAGERY_TILES, maxZoom: IMAGERY_MAX_ZOOM })
      const imageryLayer = view.addLayer({ type: 'raster', source: imagery, raster: { show: useLayerStore.getState().imagery } })
      let imageryShown = useLayerStore.getState().imagery
      const applyImagery = () => {
        const show = useLayerStore.getState().imagery
        if (show === imageryShown) return
        imageryShown = show
        imageryLayer.update({ type: 'raster', source: imagery, raster: { show } })
      }
      registerDebug('navara-imagery-mapterhorn', () => imageryShown)
      useLayerStore.subscribe((st, prev) => {
        if (st.imagery !== prev.imagery) applyImagery()
      })
      const basemap = view.addSource({
        type: 'raster-tile',
        url: PAPERS_TILES,
        maxZoom: PAPERS_MAX_ZOOM,
      })
      const basemapLayer = view.addLayer({ type: 'raster', source: basemap })
      // ベースマップ（Papers）の表示切替。レイヤーの `visible` は、ラスターが地表タイルに焼き込まれるためか効かない
      // （false にしても描かれたままだった）。ラスターの画像だけを隠す `raster.show` を、update（設定の置き換え）で切り替える。
      // 地形・KML・建物は隠さない
      let basemapShown = true
      const applyBasemap = () => {
        const show = useLayerStore.getState().basemap
        if (show === basemapShown) return
        basemapShown = show
        basemapLayer.update({ type: 'raster', source: basemap, raster: { show } })
      }
      applyBasemap() // 初期化中にチェックが外されていた場合
      registerDebug('navara-basemap', () => basemapShown)
      useLayerStore.subscribe((st, prev) => {
        if (st.basemap !== prev.basemap) applyBasemap()
      })

      // 建物（Re:Earth Buildings。CesiumJS の「建物（全世界）」と同じ tileset）。ズームが大きいとき、かつ「建物」のチェックがオンのときだけ載せる
      let buildings: { source: Source; layerId: string } | null = null
      const removeBuildings = () => {
        if (!buildings) return
        // レイヤーが参照している間はソースを消せないので順序を守る
        view.deleteLayerById(buildings.layerId)
        buildings.source.delete()
        buildings = null
      }
      const updateBuildings = () => {
        const zoom = view.camera.zoom
        if (zoom === undefined) return
        const wanted = useLayerStore.getState().globalBuildings
        if (!wanted) {
          removeBuildings() // オフにしたら、ズームによらず外す
        } else if (!buildings && zoom >= BUILDINGS_ADD_ZOOM) {
          const source = view.addSource({ type: '3d-tiles', url: BUILDINGS_TILESET })
          const layer = view.addLayer({ type: '3d-tiles', source })
          buildings = { source, layerId: layer.id }
        } else if (buildings && zoom < BUILDINGS_REMOVE_ZOOM) {
          removeBuildings()
        }
      }
      view.on('postUpdate', updateBuildings)
      // チェックの切り替えを、次の更新を待たずに反映する（オンに戻したとき、見えている縮尺ならすぐ載せる）
      useLayerStore.subscribe((st, prev) => {
        if (st.globalBuildings !== prev.globalBuildings) updateBuildings()
      })
      registerDebug('navara-buildings', () => buildings !== null)

      // 各 TileJSON / tileset.json が要求する帰属表示
      view.attribution?.add([
        { attribution: 'EOxCloudless by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)', attributionUrl: EOX_URL },
        { attribution: 'Mapterhorn Imagery', attributionUrl: IMAGERY_URL },
        { attribution: 'Re:Earth Papers', attributionUrl: 'https://papers.reearth.land/attribution' },
        { attribution: 'Re:Earth Terrain', attributionUrl: 'https://terrain.reearth.land/' },
        { attribution: 'Re:Earth Buildings', attributionUrl: 'https://buildings.reearth.land/' },
        { attribution: 'Mapterhorn', attributionUrl: 'https://mapterhorn.com/' },
        { attribution: 'Overture Maps', attributionUrl: 'https://overturemaps.org/' },
        {
          attribution: '© OpenStreetMap contributors',
          attributionUrl: 'https://www.openstreetmap.org/copyright',
        },
      ])

      usePlaceStore.getState().registerFlier('3d-navara', (place) => {
        // 割り込まれると false で解決する。巡回では想定内なので結果は見ない
        const pose = placeToPose(place)
        void view.flyTo(
          { lng: pose.lng, lat: pose.lat, height: pose.height, pitch: pose.pitch, heading: 0 },
          { duration: jumpDuration(FLY_DURATION_MS) },
        )
      })

      // kmlStore の文書を購読して描画する（エンジン切替で Navara が後から初期化されても
      // 読み込み済みの KML がここで描かれる）
      // 地形（DEM ソース）の標高。取得できなければ undefined（呼び出し側が 0 m 扱い）
      const sampleTerrain = async (lng: number, lat: number) => (await quickHeightsAt([{ lat, lng }]))[0]
      const pending: NavaraKml = { parts: [] }
      const rendered: Record<string, NavaraKml> = {}
      registerDebug('rendered-navara', () => Object.keys(rendered).filter((id) => rendered[id] !== pending))
      // path 無しは文書全体、あればそのフォルダ/Placemark へ（視点の決め方は resolveFlyView）
      let flightSeq = 0 // 移動の指示の番号（古い指示が、後から飛ばないように）
      const flyToKml = (id: string, path?: FeaturePath, override?: AbstractView): Promise<void> | undefined => {
        const doc = useKmlStore.getState().entries.find((x) => x.id === id)?.doc
        const box = containerRef.current
        const target = override ?? (doc && resolveFlyView(doc, path, box ? box.clientWidth / Math.max(box.clientHeight, 1) : undefined))
        // 割り込まれた移動は false で解決する（着いたことにしない）
        if (!target) return
        const seq = ++flightSeq
        return flyToNavaraView(view, target, jumpDuration(FLY_DURATION_MS / 2), sampleTerrain, () => seq === flightSeq).then((ok) => {
          if (ok !== false) flyArrived(id, '3d-navara')
        })
      }
      // Region（Lod）による表示切替と、他のコンポーネント（NetworkLink）へ表示範囲を渡す。
      // 3D では表示範囲が近似（navaraRegionView）。Navara を表示しているときだけ公開する
      const lastKeys: Record<string, Set<string>> = {}
      const engineIsNavara = () => useEngineStore.getState().engine === '3d-navara'
      const applyRegions = (rv: RegionView | null = engineIsNavara() ? navaraRegionView(view) : null) => {
        if (!engineIsNavara()) return
        const entries = useKmlStore.getState().entries
        for (const [id, k] of Object.entries(rendered)) {
          if (k === pending) continue
          const entry = entries.find((e) => e.id === id)
          if (!entry?.doc || !isFiltered(entries, entry) || (!rv && hasRegions(entry.doc))) continue
          const byTime = timeKeys(entries, entry)
          for (const o of k.overlays ?? []) o.setHidden(!!byTime && !byTime.has(o.key))
          const keys = shownKeys(entries, entry, rv)
          const prev = lastKeys[id]
          if (prev && prev.size === keys.size && [...keys].every((x) => prev.has(x))) continue
          lastKeys[id] = keys
          setNavaraVisibleKeys(k, keys)
        }
      }
      useTimeStore.subscribe(() => applyRegions())
      // 表示中のエンジンだけが公開する（非表示のエンジンが null で上書きしない）
      let viewTimer: ReturnType<typeof setTimeout> | undefined
      const onMoved = (retry = 0) => {
        if (!engineIsNavara()) return
        const rv = navaraRegionView(view)
        if (!rv) {
          // 地形レイヤーを付けた直後などは、メッシュができるまで地表を引けない。少し待って測り直す
          if (retry < 20) viewTimer = setTimeout(() => onMoved(retry + 1), 150)
          return
        }
        applyRegions(rv)
        useKmlStore.getState().setView(rv)
        drawGrid()
      }
      // 動きが止まってから測る（イベントは動いている間に連続して出るため、短く待って 1 回にまとめる）。
      // 待ちが長いと、NetworkLink（onRegion）の詳細化が始まるのが遅れる（計測で、止まってから約 0.8 秒かかっていた）ので短くする
      const drawGrid = gridDrawer(
        'navara',
        () => {
          if (!engineIsNavara()) return null
          const g = view.camera.positionGeographic
          // 高い視点では、地表を引く方式の範囲が実際より狭くなるので、カメラの位置と高さから求める
          const v = g.height > 1_000_000 ? capExtent(g.lng, g.lat, g.height) : navaraRegionView(view)
          if (!v) return null
          return { west: v.west, south: v.south, east: v.east, north: v.north, center: gridCenter(v, [g.lng, g.lat]) }
        },
        navaraGrid(view),
      )
      useSettings.subscribe(drawGrid)
      const scheduleMoved = () => {
        clearTimeout(viewTimer)
        viewTimer = setTimeout(onMoved, 100)
      }
      // camera の move 系イベントは setCamera では出ないことがあるため、postUpdate でカメラ位置の変化を検出する
      let lastCam = ''
      view.on('postUpdate', () => {
        const g = view.camera.positionGeographic
        const o = view.camera.orientation
        const k = [g.lng, g.lat, g.height, o.heading, o.pitch, view.camera.zoom].map((x) => (typeof x === 'number' ? x.toFixed(5) : x)).join(',')
        if (k === lastCam) return
        lastCam = k
        scheduleMoved()
      })
      useEngineStore.subscribe(() => {
        clearTimeout(viewTimer)
        // 表示の切替直後は寸法が確定してから測る
        viewTimer = setTimeout(onMoved, 400)
      })
      const redrawn = new Set<string>()
      // 遅れて届いたアイコンは、その文書を外して描き直す（視点は動かさない）
      const iconRedrawn = new Set<string>()
      const lateIcons = lateIconRedraw(
        (id) => {
          const k = rendered[id]
          if (!k || k === pending) return false // 描いている途中（描き終えたら flush する）
          removeKmlFromNavara(view, k)
          delete rendered[id]
          delete lastKeys[id]
          redrawn.add(id)
          iconRedrawn.add(id)
          return true
        },
        () => syncKml(),
      )
      const syncKml = () => {
        const entries = visibleEntries(useKmlStore.getState().entries)
        for (const e of entries) {
          if (!e.doc || e.id in rendered) continue
          // 非同期（フォント取得）の間に重複登録されないよう先に印を付ける
          rendered[e.id] = pending
          // 高度（absolute / relativeToGround）は、ジオイド高と地表の標高を足した楕円体高へ直してから描く
          void (elevatedGeometries(e.doc).length
            ? resolveAltitudes(e.doc, {
                geoid: geoidHeight,
                terrain: async (points) =>
                  heightsAt(points.map((p) => ({ lat: p.lat, lng: p.lng }))),
              }).catch((err: unknown) => {
                console.warn('[Navara] altitude resolve failed:', err)
                return e.doc!
              })
            : Promise.resolve(e.doc)
          )
            .then((doc) => addKmlToNavara(view, doc!, e.resources, e.base?.url, lateIcons.for(e.id), iconRedrawn.delete(e.id)))
            .then((k) => {
              if (!visibleEntries(useKmlStore.getState().entries).some((x) => x.id === e.id)) {
                removeKmlFromNavara(view, k)
                delete rendered[e.id]
                return
              }
              rendered[e.id] = k
              applyRegions()
              if (!redrawn.delete(e.id) && isFlyPending(e.id)) flyToKml(e.id) // 地形の切り替えやアイコンの到着による描き直しでは、視点を動かさない
              lateIcons.flush()
            })
            .catch((err: unknown) => {
              delete rendered[e.id]
              console.error('[Navara] KML render failed:', err instanceof Error ? err.message : err)
            })
        }
        for (const id of Object.keys(rendered)) {
          if (!entries.some((e) => e.id === id) && rendered[id] !== pending) {
            removeKmlFromNavara(view, rendered[id])
            delete rendered[id]
            delete lastKeys[id]
          }
        }
      }
      attachModels(createNavaraModels(view)) // <Model>（3D モデル）
      // 選択中のフィーチャの強調（別レイヤ。選択が変わるたびに作り直す）
      let highlight: NavaraKml | null = null
      const applyHighlight = () => {
        if (highlight) removeKmlFromNavara(view, highlight)
        highlight = null
        const { selection, entries } = useKmlStore.getState()
        const doc = selection && entries.find((e) => e.id === selection.id)?.doc
        if (doc && selection) highlight = addNavaraHighlight(view, doc, placemarkKeys(doc, selection.path))
      }
      useKmlStore.subscribe((state, prev) => {
        syncKml()
        if (state.selection !== prev.selection) applyHighlight()
      })
      syncKml()
      // 「地形」の切り替え: 高度つき（relativeToGround・absolute）の文書は、描画時の標高で高さを決めているので、描き直す
      const redrawElevated = () => {
        for (const [id, k] of Object.entries(rendered)) {
          const doc = useKmlStore.getState().entries.find((x) => x.id === id)?.doc
          if (k === pending || !doc || !elevatedGeometries(doc).length) continue
          removeKmlFromNavara(view, k)
          delete rendered[id]
          delete lastKeys[id]
          redrawn.add(id)
        }
        syncKml()
      }
      useLayerStore.subscribe((st, prev) => {
        if (st.terrain !== prev.terrain) redrawElevated()
      })
      // 起伏の強調度を変えたときも、地表からの高さが変わる。地形レイヤーの更新が終わってから読み直す
      useSettings.subscribe((st, prev) => {
        if (st.exaggeration === prev.exaggeration) return
        sampleCache.clear()
        setTimeout(redrawElevated, 500)
      })
      viewTimer = setTimeout(onMoved, 1000) // 初回の表示範囲
      // 地図クリックで Placemark を選ぶ。プロパティの kmlPath と、レイヤ → 文書の対応で特定する
      view.on('featureClick', (info) => {
        if (isGeometryEditing()) return // パスの編集中は、クリックは点の追加に使う（選択しない）
        const path = parseFeaturePath(info?.properties?.kmlPath)
        const id = Object.keys(rendered).find((k) => rendered[k].parts.some((p) => p.layerId === info?.layerId))
        useKmlStore.getState().select(path && id ? { id, path } : null)
      })
      useKmlStore.getState().registerFlyer('3d-navara', (id, path, view) => {
        // 描画の準備ができていない（フォント取得中など）間は飛ばない
        if (rendered[id] && rendered[id] !== pending) return flyToKml(id, path, view)
      })

      setInitState('ready')
    }

    init().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[Navara] init failed:', msg)
      setErrorMsg(msg)
      setInitState('error')
    })
  }, [visible])

  return (
    <div
      ref={containerRef}
      className={`navara-view ${visible ? '' : 'navara-hidden'}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        ingestDrop(e.dataTransfer)
      }}
    >
      {dragging && <div className="navara-drophint">{t('KML / KMZ / フォルダをドロップして読み込み')}</div>}
      {initState === 'loading' && (
        <div className="navara-overlay">
          <span className="navara-spinner" />
          <span>{t('Navara 3D を初期化中…')}</span>
        </div>
      )}
      {initState === 'needs-reload' && (
        <div className="navara-overlay navara-error">
          <strong>{t('ページを再読み込みしています…')}</strong>
          <span>{t('セキュリティポリシーを適用中です')}</span>
        </div>
      )}
      {initState === 'error' && (
        <div className="navara-overlay navara-error">
          <strong>{t('Navara 初期化エラー')}</strong>
          <code>{errorMsg}</code>
          <button className="navara-retry-btn" onClick={() => window.location.reload()}>
            {t('再読み込み')}
          </button>
        </div>
      )}
    </div>
  )
}
