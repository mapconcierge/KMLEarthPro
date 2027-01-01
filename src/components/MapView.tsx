import { useEffect, useRef, useState } from 'react'
import type { AbstractView } from '../kml/types'
import {
  Map,
  NavigationControl,
  ScaleControl,
  GlobeControl,
  setWorkerUrl,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { registerDebug } from '../debug'
import { captureBaseLayers, setBasemapVisible, type BaseLayers } from '../adapters/maplibre-basemap'
import { createElevatedLayer } from '../adapters/maplibre-elevated'
import { addKmlToMap, kmlLayerIds, removeKmlFromMap, setKmlHighlight, setKmlVisibleKeys } from '../adapters/maplibre-kml'
import { lateIconRedraw } from '../adapters/icon-wait'
import { geoidHeight, geoidHeightCached, terrainHeight } from '../adapters/geoid'
import { centerZoomToPose, poseToCenterZoom, resolveAbsoluteView, VERTICAL_FOV_DEG, viewToCenterZoom } from '../kml/camera'
import { parseFeaturePath, placemarkKeys, resolveFlyView, type FeaturePath } from '../kml/target'
import { ingestDrop } from '../kml/ingest'
import type { RegionView } from '../kml/region'
import { setMapLibreOverlayKeys } from '../adapters/maplibre-overlay'
import { isFiltered, shownKeys, timeKeys } from '../store/shownFeatures'
import { useTimeStore } from '../store/timeStore'
import { useEngineStore } from '../store/engineStore'
import { useCameraStore } from '../store/cameraStore'
import { INITIAL_POSE } from '../store/initialCamera'
import { useLayerStore } from '../store/layerStore'
import { drawStars, makeStars, projectStars } from '../adapters/starfield'
import { IMAGERY_ATTRIBUTION_HTML, IMAGERY_MAX_ZOOM, IMAGERY_TILE_SIZE, IMAGERY_TILES } from '../adapters/mapterhorn-imagery'
import { attachModels } from '../adapters/model-controller'
import { createMapLibreModels } from '../adapters/maplibre-model'
import { EOX_ATTRIBUTION_HTML, EOX_MAX_ZOOM, EOX_TILE_SIZE, EOX_TILES } from '../adapters/eox-cloudless'
import { isGeometryEditing } from '../store/geometryEdit'
import { useKmlStore, visibleEntries } from '../store/kmlStore'
import { FLY_DURATION_MS, placeToPose, usePlaceStore } from '../store/placeStore'
import { jumpDuration, useSettings } from '../store/settingsStore'
import { flyArrived, isFlyPending } from '../store/pendingFly'
import { isImperial } from '../kml/format'
import './MapView.css'
import { gridDrawer } from '../adapters/grid-layer'
import { setMapLibreGrid } from '../adapters/maplibre-grid'
import { t } from '../i18n'

// MapLibre 6 が既定で組み立てるワーカー URL はバンドル後に解決できず
// (dist/assets に実体が出力されない)、ワーカーが起動しないまま
// スタイル読み込みが完了せず地図が空になる。public/ の実体を明示的に指す。
setWorkerUrl(`${import.meta.env.BASE_URL}maplibre-gl-worker.mjs`)

// TileJSON から tiles/tileSize/encoding(terrarium)/attribution をまとめて取得する
const MAPTERHORN_TILEJSON = 'https://tiles.mapterhorn.com/tilejson.json'
const TERRAIN_SOURCE = 'mapterhorn'
const HILLSHADE_LAYER = 'mapterhorn-hillshade'
const EOX_SOURCE = 'eox-cloudless'
const EOX_LAYER = 'eox-cloudless'
const IMAGERY_SOURCE = 'mapterhorn-imagery'
const IMAGERY_LAYER = 'mapterhorn-imagery'

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<Map | null>(null)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    // 初期カメラは 3 エンジン共通のカメラ位置（日本の上空）から換算する（Issue #9）
    const initial = poseToCenterZoom(INITIAL_POSE, containerRef.current.clientHeight)
    const map = new Map({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: initial.center,
      zoom: initial.zoom,
      // 既定の 60° では地形を横から見渡せないため引き上げる
      maxPitch: 85,
    })
    // 縦画角を Navara / Cesium と同じ 50° にそろえる（既定は 36.87°）
    map.setVerticalFieldOfView(VERTICAL_FOV_DEG)
    mapRef.current = map

    // 星空: 地球の外側（地図の canvas は透明）は黒（CSS）で、その後ろに星の canvas を敷く。
    // 星は天球上の方向で持ち、地図のカメラ（中心・方位・伏角）が変わるたびに投影し直すので、マウス操作に合わせて動く
    const starCanvas = document.createElement('canvas')
    starCanvas.className = 'map-starfield'
    starCanvas.setAttribute('aria-hidden', 'true')
    containerRef.current.prepend(starCanvas)
    const stars = makeStars()
    let starFrame = 0
    const drawStarfield = () => {
      starFrame = 0
      const w = starCanvas.clientWidth
      const h = starCanvas.clientHeight
      if (w === 0 || h === 0) return
      const dpr = window.devicePixelRatio || 1
      if (starCanvas.width !== Math.round(w * dpr) || starCanvas.height !== Math.round(h * dpr)) {
        starCanvas.width = Math.round(w * dpr)
        starCanvas.height = Math.round(h * dpr)
      }
      const c = map.getCenter()
      drawStars(starCanvas, projectStars(stars, { lng: c.lng, lat: c.lat, bearing: map.getBearing(), pitch: map.getPitch() }, w, h, VERTICAL_FOV_DEG), dpr)
    }
    const scheduleStarfield = () => {
      if (!starFrame) starFrame = requestAnimationFrame(drawStarfield)
    }
    map.on('move', scheduleStarfield)
    map.on('resize', scheduleStarfield)
    scheduleStarfield()

    // ベースマップ（スタイルのレイヤー）の表示切替。アプリが足すレイヤー（地形の陰影・KML）は対象外にするため、
    // 読み込み直後（それらを足す前）のレイヤーを控える
    let baseLayers: BaseLayers | undefined
    const applyBasemap = () => {
      if (baseLayers) setBasemapVisible(map, baseLayers, useLayerStore.getState().basemap, useLayerStore.getState().globalBuildings)
    }
    // EOxCloudless 2025（ラスター。スタイルの最下層）と、地形（3 次元の標高と陰影）の表示切替
    const applyEox = () => {
      if (map.getLayer(EOX_LAYER)) map.setLayoutProperty(EOX_LAYER, 'visibility', useLayerStore.getState().eox ? 'visible' : 'none')
    }
    const applyImagery = () => {
      if (map.getLayer(IMAGERY_LAYER)) map.setLayoutProperty(IMAGERY_LAYER, 'visibility', useLayerStore.getState().imagery ? 'visible' : 'none')
    }
    const applyTerrain = () => {
      const on = useLayerStore.getState().terrain
      if (map.getSource(TERRAIN_SOURCE)) map.setTerrain(on ? { source: TERRAIN_SOURCE, exaggeration: useSettings.getState().exaggeration } : null)
      if (map.getLayer(HILLSHADE_LAYER)) map.setLayoutProperty(HILLSHADE_LAYER, 'visibility', on ? 'visible' : 'none')
    }
    const unsubscribeSettings = useSettings.subscribe((s, prev) => {
      if (s.units !== prev.units) scale.setUnit(isImperial(s.units) ? 'imperial' : 'metric')
      if (s.exaggeration !== prev.exaggeration) applyTerrain()
    })
    const unsubscribeLayers = useLayerStore.subscribe((s, prev) => {
      if (s.basemap !== prev.basemap || s.globalBuildings !== prev.globalBuildings) applyBasemap()
      if (s.eox !== prev.eox) applyEox()
      if (s.imagery !== prev.imagery) applyImagery()
      if (s.terrain !== prev.terrain) applyTerrain()
    })

    const detachModels = attachModels(createMapLibreModels(map))

    // 'load' は最初の画面のタイルがそろうまで発火しない。タイルが返らなくても使えるよう、スタイルの定義が読めた時点で準備する
    map.once('style.load', () => {
      baseLayers = captureBaseLayers(map)
      applyBasemap() // 読み込み前にチェックが外されていた場合
      // EOxCloudless 2025: スタイルの最下層に敷く（OpenFreeMap のレイヤーは、この上。ベースマップの切り替えの対象にはしない）
      map.addSource(EOX_SOURCE, { type: 'raster', tiles: [EOX_TILES], tileSize: EOX_TILE_SIZE, maxzoom: EOX_MAX_ZOOM, attribution: EOX_ATTRIBUTION_HTML })
      const firstStyleLayer = map.getStyle().layers[0]?.id
      map.addLayer({ id: EOX_LAYER, type: 'raster', source: EOX_SOURCE }, firstStyleLayer)
      applyEox()
      // Mapterhorn Imagery: EOxCloudless の上、OpenFreeMap の下
      map.addSource(IMAGERY_SOURCE, { type: 'raster', tiles: [IMAGERY_TILES], tileSize: IMAGERY_TILE_SIZE, maxzoom: IMAGERY_MAX_ZOOM, attribution: IMAGERY_ATTRIBUTION_HTML })
      map.addLayer({ id: IMAGERY_LAYER, type: 'raster', source: IMAGERY_SOURCE }, firstStyleLayer)
      applyImagery()
      registerDebug('maplibre', () => ({
        // ベースマップ由来のレイヤーの現在の visibility（'visible' / 'none'）の一覧と、アプリが足したレイヤーの visibility
        base: [...baseLayers!.keys()].map((id) => map.getLayoutProperty(id, 'visibility') ?? 'visible'),
        // 建物のレイヤー（building・building-3d）の現在の visibility
        buildings: [...baseLayers!].filter(([, l]) => l.building).map(([id]) => map.getLayoutProperty(id, 'visibility') ?? 'visible'),
        hillshade: map.getLayer(HILLSHADE_LAYER) ? (map.getLayoutProperty(HILLSHADE_LAYER, 'visibility') ?? 'visible') : null,
        eox: map.getLayer(EOX_LAYER) ? (map.getLayoutProperty(EOX_LAYER, 'visibility') ?? 'visible') : null,
        imagery: map.getLayer(IMAGERY_LAYER) ? (map.getLayoutProperty(IMAGERY_LAYER, 'visibility') ?? 'visible') : null,
        terrain: !!map.getTerrain(),
      }))
      // E2E の計測用（開発時だけ）。MapLibre の地図そのもの
      registerDebug('maplibre-map', () => map)
      map.setProjection({ type: 'globe' })
      // 傾けたとき、遠方ほど低いズームのタイルが選ばれ、建物（OpenMapTiles の building は z13 以上にしか無い）が
      // 描かれなくなる（3D 建物の消失。Navara / Cesium は地平線まで描く）。画面内のズームの差を 1 段階に抑えて遠方も
      // 近いズームで読む。読み込むタイル数の上限は最小の 4 倍まで（既定は 3 倍。8 倍でも見え方は同じで、要求が増えるだけだった）。ベクタータイルのソースだけに適用する
      map.setSourceTileLodParams(1, 4, 'openmaptiles')

      map.addSource(TERRAIN_SOURCE, { type: 'raster-dem', url: MAPTERHORN_TILEJSON })

      // terrain のメッシュは俯瞰（pitch 0）では起伏が読めないため、
      // 同じ DEM から陰影を描いて真上からでも地形が分かるようにする。
      // ラベルより下に差し込んで注記が隠れないようにする
      const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id
      map.addLayer(
        {
          id: HILLSHADE_LAYER,
          type: 'hillshade',
          source: TERRAIN_SOURCE,
          paint: { 'hillshade-exaggeration': 0.3 },
        },
        firstSymbol,
      )
      applyTerrain() // 「地形」のチェック（既定はオン）に合わせて、3 次元の地形と陰影を出す
    })

    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
    map.addControl(new GlobeControl(), 'top-right')
    const scale = new ScaleControl({ unit: isImperial(useSettings.getState().units) ? 'imperial' : 'metric' })
    map.addControl(scale, 'bottom-right')

    // 3 エンジンのカメラ位置をそろえるための換算（kml/camera.ts の poseToCenterZoom / centerZoomToPose）。
    // 地面の楕円体高 = MapLibre の地形標高（ジオイド基準）+ ジオイド高 N。N は取得済みのものを使い、無ければ直前の値
    let lastGeoid = 0
    const groundAt = (n: number) => (lng: number, lat: number) => {
      try {
        return (map.queryTerrainElevation([lng, lat]) ?? 0) + n
      } catch {
        return n
      }
    }
    const prefetchGeoid = () => {
      const c = map.getCenter()
      void geoidHeight(c.lng, c.lat).then((v) => {
        if (v !== undefined) lastGeoid = v
      })
    }
    // 表示領域の高さが決まるまで待つ（エンジン切替の直後は 0 のことがある）
    const waitForSize = async () => {
      for (let i = 0; i < 90 && map.getContainer().clientHeight === 0; i++) await new Promise((r) => requestAnimationFrame(r))
      map.resize()
      return map.getContainer().clientHeight
    }
    const geoidOrZero = async (lng: number, lat: number) =>
      (await Promise.race([geoidHeight(lng, lat), new Promise<undefined>((r) => setTimeout(r, 2500))])) ?? lastGeoid
    // 地形（DEM）が読み込まれてから、引けた標高で同じカメラ位置を置き直す（利用者が動かした後は何もしない）。
    // DEM が未取得のあいだは標高を 0 m として換算するため、最初の換算は地面の高さの分だけずれる
    const refineWhenIdle = (pose: Parameters<typeof poseToCenterZoom>[0], h: number, n: number, first: ReturnType<typeof poseToCenterZoom>) => {
      map.once('idle', () => {
        const c = map.getCenter()
        const unmoved =
          Math.abs(c.lng - first.center[0]) < 1e-4 && Math.abs(c.lat - first.center[1]) < 1e-4 && Math.abs(map.getZoom() - first.zoom) < 0.01 &&
          // 向きも見る（観光ツアーの回り込みは、中心とズームを変えずに向きだけを変える）
          Math.abs(((map.getBearing() - first.bearing + 540) % 360) - 180) < 0.1 && Math.abs(map.getPitch() - first.pitch) < 0.1
        if (!unmoved) return
        const v = poseToCenterZoom(pose, h, groundAt(n), 85)
        map.jumpTo({ center: v.center, zoom: v.zoom, bearing: v.bearing, pitch: v.pitch })
      })
    }
    useCameraStore.getState().register('2d-maplibre', {
      handover: () => {
        const h = map.getContainer().clientHeight
        if (!h) return null
        const c = map.getCenter()
        const terrainOn = useLayerStore.getState().terrain
        const cached = geoidHeightCached(c.lng, c.lat)
        // 地形が読み込まれる前の queryTerrainElevation は 0 を返し、ジオイド高も未取得だと 0 扱いになる（東京で約 40 m 低く引き継がれる）
        if (cached !== undefined && (!terrainOn || (map.getTerrain() && map.areTilesLoaded()))) return null
        // 切替後は MapLibre が隠れるので、表示の状態は今控える
        const view = { center: [c.lng, c.lat] as [number, number], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
        return (async () => {
          const [n, surface] = await Promise.all([
            geoidOrZero(c.lng, c.lat),
            // MapLibre の地形の読み込みを待たず、同じ地形の DEM を直接読む（楕円体高）
            terrainOn ? Promise.race([terrainHeight(c.lng, c.lat), new Promise<undefined>((r) => setTimeout(r, 2500))]) : undefined,
          ])
          const ground = surface ?? groundAt(n)(c.lng, c.lat)
          return centerZoomToPose(view, h, () => ground)
        })()
      },
      get: () => {
        const h = map.getContainer().clientHeight
        if (!h) return null
        const c = map.getCenter()
        const n = geoidHeightCached(c.lng, c.lat) ?? lastGeoid
        // MapLibre のカメラは、中心の標高の面を基準に置かれる。周りの地形との交点で求めると、急な地形（富士山など）で
        // 数百 m ずれるので、中心の高さの面で逆算する
        const ground = groundAt(n)(c.lng, c.lat)
        return centerZoomToPose(
          { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() },
          h,
          () => ground,
        )
      },
      set: async (pose, targetHeight, alive) => {
        const h = await waitForSize()
        if (!h) return
        const n = await geoidOrZero(pose.lng, pose.lat)
        if (alive && !alive()) return
        const first = poseToCenterZoom(pose, h, targetHeight === undefined ? groundAt(n) : () => targetHeight, 85)
        map.jumpTo({ center: first.center, zoom: first.zoom, bearing: first.bearing, pitch: first.pitch })
        if (targetHeight === undefined) refineWhenIdle(pose, h, n, first)
      },
      // アニメーションの途中のフレーム: 取得済みのジオイド高で、すぐに置く（待ち・置き直しをしない）
      step: (pose, targetHeight) => {
        const h = map.getContainer().clientHeight
        if (!h) return
        const v = poseToCenterZoom(pose, h, targetHeight === undefined ? groundAt(lastGeoid) : () => targetHeight, 85)
        map.jumpTo({ center: v.center, zoom: v.zoom, bearing: v.bearing, pitch: v.pitch })
      },
      project: (lng, lat) => {
        const p = map.project([lng, lat])
        return [p.x, p.y]
      },
      // MapLibre は、地形込みで画面の点から経緯度を引ける。標高は MapLibre の標高（地形）をそのまま使い、高さは 0 とする
      unproject: async (x, y) => {
        const l = map.unproject([x, y])
        return Number.isFinite(l.lng) && Number.isFinite(l.lat) ? { lng: l.lng, lat: l.lat, height: 0 } : null
      },
      groundHeight: async () => 0, // MapLibre の project は高さを使わない（地形があれば、標高込みで投影する）
      surfaceHeight: async (lng, lat) => groundAt(await geoidOrZero(lng, lat))(lng, lat),
    })
    map.on('moveend', prefetchGeoid)

    // 高度つきの Point・LineString・Polygon の輪郭線（重ねる層）。MapLibre は点・線を空中に置けないので、地図の上に重ねて描く
    const terrainMslAt = (lng: number, lat: number): number | null => {
      try {
        return map.queryTerrainElevation([lng, lat]) ?? null
      } catch {
        return null
      }
    }
    const elevated = createElevatedLayer(map, containerRef.current, {
      pose: () => {
        const h = map.getContainer().clientHeight
        if (!h) return null
        const c = map.getCenter()
        return centerZoomToPose({ center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }, h, groundAt(geoidHeightCached(c.lng, c.lat) ?? lastGeoid))
      },
      terrainMsl: terrainMslAt,
      geoid: () => lastGeoid,
      onSelect: (id, key) => {
        if (isGeometryEditing()) return // パスの編集中は、クリックは点の追加に使う（選択しない）
        const path = parseFeaturePath(key)
        if (path) useKmlStore.getState().select({ id, path })
      },
    })
    registerDebug('maplibre-elevated', () => ({ count: elevated.count() }))

    usePlaceStore.getState().registerFlier('2d-maplibre', async (place) => {
      const pose = placeToPose(place)
      const [h, n] = await Promise.all([waitForSize(), geoidOrZero(pose.lng, pose.lat)])
      const target = place.ground
      const v = poseToCenterZoom(pose, h, target === undefined ? groundAt(n) : () => target, 85)
      map.flyTo({ center: v.center, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing, duration: jumpDuration(FLY_DURATION_MS) })
      if (target === undefined) map.once('moveend', () => refineWhenIdle(pose, h, n, v))
    })

    // KML: kmlStore の文書を購読して描画する。エンジン切替後も文書は store に残るので、
    // MapLibre が後から初期化されても、すでに読み込まれた KML がここで描かれる
    const rendered: Record<string, true> = {}
    registerDebug('rendered-maplibre', () => Object.keys(rendered))
    // path 無しは文書全体（最初の視点、無ければ全体の範囲）、あればそのフォルダ/Placemark（自身の視点、
    // 無ければ配下の範囲）へ飛ぶ。範囲は LookAt に直されるので、視点の有無で処理は分かれない
    let flightSeq = 0 // 移動の指示の番号（古い指示が、後から飛ばないように）
    const flyToKml = (id: string, path: FeaturePath | undefined, duration: number, override?: AbstractView): Promise<void> | undefined => {
      const doc = useKmlStore.getState().entries.find((x) => x.id === id)?.doc
      const container = map.getContainer()
      const view = override ?? (doc && resolveFlyView(doc, path, container.clientWidth / Math.max(container.clientHeight, 1)))
      if (!view) return
      // 自由カメラ API は使わず中心+ズームへ換算する（理由は viewToCenterZoom のコメント）。
      // 地形標高は DEM タイルが読み込まれていないと引けないため二段階にする:
      //  1) いまの標高（未取得なら 0 m）で飛ぶ
      //  2) 飛行が終わり DEM が読み込まれた（idle）後に、引けた標高で同じ視点を再設定する
      //     （MapLibre は標高が分かった後に中心を指定し直すと、注視点が地形上の画面中央に来る）
      const elevation = (lng: number, lat: number) => map.queryTerrainElevation([lng, lat]) ?? undefined
      const target = async () => {
        const resolved = await resolveAbsoluteView(view, elevation)
        const ground = elevation(view.longitude, view.latitude) ?? 0
        return viewToCenterZoom(resolved, map.getContainer().clientHeight, 85, ground)
      }
      let landed = () => {}
      const flight = new Promise<void>((resolve) => (landed = resolve))
      const seq = ++flightSeq
      void target().then((first) => {
        if (seq !== flightSeq) return landed()
        map.flyTo({ ...first, duration })
        // 途中で止められた場合（エンジン切替のカメラ合わせなど）は、着いたことにしない
        const arrived = () => {
          const c = map.getCenter()
          if (Math.abs(c.lng - first.center[0]) < 1e-3 && Math.abs(c.lat - first.center[1]) < 1e-3 && Math.abs(map.getZoom() - first.zoom) < 0.1) flyArrived(id, '2d-maplibre')
        }
        const ended = () => {
          arrived()
          landed()
        }
        if (map.isMoving()) void map.once('moveend', ended)
        else ended()
        map.once('moveend', () =>
          map.once('idle', () => {
            void target().then((refined) => {
              // 利用者が動かした後は上書きしない（飛行先から離れていれば何もしない）
              const c = map.getCenter()
              const moved =
                Math.abs(c.lng - first.center[0]) > 1e-4 ||
                Math.abs(c.lat - first.center[1]) > 1e-4 ||
                Math.abs(map.getZoom() - first.zoom) > 0.01
              if (!moved) map.jumpTo(refined)
            })
          }),
        )
      })
      return flight
    }
    // isStyleLoaded() と 'load' はタイルの読み込みを待つので、初回の style.load を基準にする。
    // （未ロードのまま return すると、次に store が変わるまで KML が描かれず飛行もしない）
    let ready = false
    // Region（Lod）による表示切替: 表示範囲が変わるたびに、見える Placemark だけを地図のソースへ入れ直す。
    // 地図へ最初に入れた全地物を保持し、前回の集合と同じなら入れ直さない
    const fullData: Record<string, Awaited<ReturnType<typeof addKmlToMap>>> = {}
    const lastKeys: Record<string, Set<string>> = {}
    const currentView = (): RegionView | null => {
      const c = map.getContainer()
      if (c.clientWidth === 0 || c.clientHeight === 0) return null // 非表示（2D 以外のエンジン表示中）
      const b = map.getBounds()
      return {
        west: b.getWest(),
        south: b.getSouth(),
        east: b.getEast(),
        north: b.getNorth(),
        widthPx: c.clientWidth,
        heightPx: c.clientHeight,
        // 傾けたとき、Region を実際に画面へ投影して大きさを測る（手前は大きく、遠方は小さい）
        project: (lng, lat) => {
          const p = map.project([lng, lat])
          return [p.x, p.y]
        },
      }
    }
    const applyRegions = () => {
      const view = currentView()
      if (!view) return
      const entries = useKmlStore.getState().entries
      for (const [id, full] of Object.entries(fullData)) {
        const entry = entries.find((e) => e.id === id)
        if (!entry || !isFiltered(entries, entry)) continue
        setMapLibreOverlayKeys(map, id, timeKeys(entries, entry))
        const keys = shownKeys(entries, entry, view)
        const prev = lastKeys[id]
        if (prev && prev.size === keys.size && [...keys].every((k) => prev.has(k))) continue
        lastKeys[id] = keys
        setKmlVisibleKeys(map, id, full, keys)
        elevated.setVisibleKeys(id, keys)
      }
    }
    const unsubscribeTime = useTimeStore.subscribe(applyRegions)
    // 他のコンポーネント（NetworkLink の更新）が参照する表示範囲。2D を表示しているときだけ公開する。
    // 非表示のときは何もしない（null で上書きすると、表示中の Cesium・Navara が公開した範囲が消え、Region の判定が不能になる。
    // 非表示でもカメラの同期で moveend が出る）
    const publishView = () => {
      if (useEngineStore.getState().engine !== '2d-maplibre') return
      useKmlStore.getState().setView(currentView())
    }
    map.on('moveend', () => {
      applyRegions()
      publishView()
    })
    const unsubscribeEngine = useEngineStore.subscribe(() => {
      // 2D へ戻った直後は寸法が確定してから測る
      requestAnimationFrame(() => {
        map.resize()
        applyRegions()
        publishView()
        drawGrid()
      })
    })
    // 選択中のフィーチャを強調する（選択した文書以外は消す）
    const applyHighlight = () => {
      const { selection, entries } = useKmlStore.getState()
      for (const id of Object.keys(rendered)) {
        const doc = entries.find((e) => e.id === id)?.doc
        setKmlHighlight(map, id, doc && selection?.id === id ? placemarkKeys(doc, selection.path) : [])
      }
    }
    // 遅れて届いたアイコンは、その文書を外して描き直す
    const lateIcons = lateIconRedraw(
      (id) => {
        if (!fullData[id]) return false // 描いている途中（描き終えたら flush する）
        removeKmlFromMap(map, id)
        elevated.remove(id)
        delete rendered[id]
        delete fullData[id]
        delete lastKeys[id]
        return true
      },
      () => syncKml(),
    )
    const syncKml = () => {
      if (!ready) return
      const entries = visibleEntries(useKmlStore.getState().entries)
      for (const e of entries) {
        if (e.doc && !(e.id in rendered)) {
          // アイコン読み込み中の重複登録を防ぐため先に印を付ける
          rendered[e.id] = true
          const entryId = e.id
          const onLateIcon = lateIcons.for(entryId)
          void elevated.set(entryId, e.doc, e.resources, e.base?.url, onLateIcon)
          void addKmlToMap(map, entryId, e.doc, e.resources, e.base?.url, onLateIcon).then((fc) => {
            // 読み込み中に削除されていたら後始末する
            if (!visibleEntries(useKmlStore.getState().entries).some((x) => x.id === entryId)) {
              removeKmlFromMap(map, entryId)
              elevated.remove(entryId)
              delete rendered[entryId]
              return
            }
            rendered[entryId] = true
            fullData[entryId] = fc
            delete lastKeys[entryId]
            applyRegions()
            applyHighlight()
            if (isFlyPending(entryId)) flyToKml(entryId, undefined, 1500)
            lateIcons.flush()
          })
        }
      }
      for (const id of Object.keys(rendered)) {
        if (!entries.some((e) => e.id === id)) {
          removeKmlFromMap(map, id)
          elevated.remove(id)
          delete rendered[id]
          delete fullData[id]
          delete lastKeys[id]
        }
      }
    }
    map.once('style.load', () => {
      // 初期カメラは、表示領域の高さが確定したこの時点の値で置き直す（コンストラクタの時点では未確定のことがある）
      if (map.getZoom() === initial.zoom) {
        const v = poseToCenterZoom(INITIAL_POSE, map.getContainer().clientHeight)
        map.jumpTo({ center: v.center, zoom: v.zoom })
      }
      ready = true
      publishView()
      syncKml()
      drawGrid()
    })
    const drawGrid = gridDrawer(
      'maplibre',
      () => {
        if (!ready || useEngineStore.getState().engine !== '2d-maplibre') return null
        const v = currentView()
        if (!v) return null
        const c = map.getCenter()
        return { west: v.west, south: v.south, east: v.east, north: v.north, center: [c.lng, c.lat] }
      },
      (grid) => setMapLibreGrid(map, grid),
    )
    map.on('moveend', () => drawGrid())
    const unsubscribeGrid = useSettings.subscribe(drawGrid)
    const unsubscribeKml = useKmlStore.subscribe((state, prev) => {
      syncKml()
      if (state.selection !== prev.selection) applyHighlight()
    })

    // 地図クリックで Placemark を選ぶ（サイドバーの木が追従する）。何もない所をクリックしたら選択解除
    const kmlFeaturesAt = (point: { x: number; y: number }) => {
      const layers = Object.keys(rendered).flatMap(kmlLayerIds).filter((l) => map.getLayer(l))
      return layers.length ? map.queryRenderedFeatures([point.x, point.y], { layers }) : []
    }
    map.on('click', (e) => {
      if (isGeometryEditing()) return // パスの編集中は、クリックは点の追加に使う（選択しない）
      for (const f of kmlFeaturesAt(e.point)) {
        const path = parseFeaturePath(f.properties?.kmlPath)
        const id = typeof f.source === 'string' ? f.source.replace(/^kml-/, '').replace(/-ext$/, '') : ''
        if (path && id in rendered) {
          useKmlStore.getState().select({ id, path })
          return
        }
      }
      useKmlStore.getState().select(null)
    })
    map.on('mousemove', (e) => {
      map.getCanvas().style.cursor = kmlFeaturesAt(e.point).length ? 'pointer' : ''
    })
    useKmlStore.getState().registerFlyer('2d-maplibre', (id, path, view) => flyToKml(id, path, jumpDuration(FLY_DURATION_MS / 2), view))

    // 2D/3D 切替の display:none や、レイアウト確定前の初期化で
    // コンテナが 0x0 のまま固定されるのを防ぐ
    const resizeObserver = new ResizeObserver(() => map.resize())
    resizeObserver.observe(containerRef.current)

    return () => {
      cancelAnimationFrame(starFrame)
      elevated.dispose()
      starCanvas.remove()
      resizeObserver.disconnect()
      unsubscribeKml()
      unsubscribeTime()
      detachModels()
      unsubscribeLayers()
      unsubscribeSettings()
      unsubscribeGrid()
      unsubscribeEngine()
      useKmlStore.getState().setView(null)
      useKmlStore.getState().registerFlyer('2d-maplibre', null)
      useCameraStore.getState().register('2d-maplibre', null)
      usePlaceStore.getState().registerFlier('2d-maplibre', null)
      map.remove()
      mapRef.current = null
    }
  }, [])

  return (
    <div
      className="map-view"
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
      <div ref={containerRef} className="map-view-canvas" />
      {dragging && <div className="map-drophint">{t('KML / KMZ / フォルダをドロップして読み込み')}</div>}
    </div>
  )
}
