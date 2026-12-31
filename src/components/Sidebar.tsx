import { useEffect, useState, type HTMLAttributes } from 'react'
import { useEngineStore, type Engine } from '../store/engineStore'
import { useKmlStore, type KmlEntry } from '../store/kmlStore'
import { useClipboard } from '../store/clipboardStore'
import { usePlaceSelection } from '../store/placeSelectionStore'
import { jumpDuration } from '../store/settingsStore'
import { useTreeDrag } from '../store/treeDragStore'
import { useLayerStore } from '../store/layerStore'
import {
  FAVORITE_PLACES,
  FLY_DURATION_MS,
  TOUR_INTERVAL_MS,
  createTourQueue,
  groupByCountry,
  usePlaceStore,
} from '../store/placeStore'
import { cancelVisit, visitPlace } from '../store/tourVisit'
import { moveFeatureAction } from '../kml/entry-actions'
import { addSubmenu, copy, itemTarget, openProperties, paste, remove, save } from '../kml/placeCommands'
import KmlContextMenu from './KmlContextMenu'
import KmlTree from './KmlTree'
import LayerRow from './LayerRow'
import { IMAGERY_NAME, IMAGERY_URL } from '../adapters/mapterhorn-imagery'
import PendingTree from './PendingTree'
import SearchBox from './SearchBox'
import './Sidebar.css'
import { t } from '../i18n'

const RELEASES_URL = 'https://github.com/mapconcierge/KMLEarthPro/releases'
const TOUR_GROUPS = groupByCountry(FAVORITE_PLACES)

const ENGINES: { id: Engine; label: string; badge: string; version: string }[] = [
  { id: '2d-maplibre', label: 'MapLibre GL JS', badge: '2.75D', version: __ENGINE_VERSIONS__.maplibre },
  { id: '3d-navara', label: 'Navara 3D', badge: '3D', version: __ENGINE_VERSIONS__.navara },
  { id: '3d-cesium', label: 'CesiumJS', badge: '3D', version: __ENGINE_VERSIONS__.cesium },
]

export default function Sidebar() {
  const { engine, setEngine } = useEngineStore()
  const allEntries = useKmlStore((s) => s.entries)
  // NetworkLink から取得した派生エントリは一覧に出さず、親のツリーの NetworkLink の下に出す
  const flyToKml = useKmlStore((s) => s.flyers[engine])
  const eoxVisible = useLayerStore((s) => s.eox)
  const setEoxVisible = useLayerStore((s) => s.setEox)
  const imageryVisible = useLayerStore((s) => s.imagery)
  const setImageryVisible = useLayerStore((s) => s.setImagery)
  const terrainVisible = useLayerStore((s) => s.terrain)
  const setTerrainVisible = useLayerStore((s) => s.setTerrain)
  const basemapVisible = useLayerStore((s) => s.basemap)
  const setBasemapVisible = useLayerStore((s) => s.setBasemap)
  const plateauVisible = useLayerStore((s) => s.plateau)
  const setPlateauVisible = useLayerStore((s) => s.setPlateau)
  const globalBuildingsVisible = useLayerStore((s) => s.globalBuildings)
  const setGlobalBuildingsVisible = useLayerStore((s) => s.setGlobalBuildings)
  const fliers = usePlaceStore((s) => s.fliers)
  const touring = usePlaceStore((s) => s.touring)
  const currentPlaceId = usePlaceStore((s) => s.currentId)
  const setTouring = usePlaceStore((s) => s.setTouring)
  const [favoritesOpen, setFavoritesOpen] = useState(true)
  // お気に入りの中の「観光ツアー」フォルダの開閉
  const [toursOpen, setToursOpen] = useState(false)
  // 国フォルダの開閉。利用者が触っていない国は、今いる都市の国だけ開く
  const [countryOpen, setCountryOpen] = useState<Record<string, boolean>>({})
  const currentCountry = FAVORITE_PLACES.find((p) => p.id === currentPlaceId)?.country
  // レイヤー名の右クリックメニュー
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const menuEntry = menu && allEntries.find((x) => x.id === menu.id)
  const menuTarget = menuEntry ? itemTarget(menuEntry, []) : null
  const selection = usePlaceSelection((s) => s.selected)
  const selectedLayer = selection?.kind === 'item' && selection.path.length === 0 ? selection.lineage : null
  // KML ごとのフォルダ/Placemark 一覧の開閉
  const [treeOpen, setTreeOpen] = useState<Record<string, boolean>>({})
  // 地図クリックで選ばれた文書のツリーが閉じていれば開く
  const selectedId = useKmlStore((s) => s.selection?.id)
  useEffect(() => {
    if (!selectedId) return
    // 選択が NetworkLink の派生文書のときは、一覧に出ている根の文書まで遡って開く
    const entries = useKmlStore.getState().entries
    let rootId = selectedId
    for (let e = entries.find((x) => x.id === rootId); e?.parent; e = entries.find((x) => x.id === rootId)) rootId = e.parent.id
    const key = entries.find((x) => x.id === rootId)?.lineage ?? rootId
    setTreeOpen((t) => (t[key] ? t : { ...t, [key]: true }))
  }, [selectedId])

  // 現在のエンジンがカメラ移動関数を登録していなければ飛べない
  // （Navara / CesiumJS は選択されるまで初期化されない）
  const canFly = fliers[engine] !== undefined

  // 巡回（ランダムな順）。エンジンを切り替えても続くよう、訪れるたびにその時点のエンジンを使う
  useEffect(() => {
    if (!touring) return

    const next = createTourQueue(FAVORITE_PLACES)
    const go = () => void visitPlace(next())
    go()
    // ジャンプが遅い設定のときは、着く前に次へ移らないように、間隔を延ばす
    const timer = setInterval(go, TOUR_INTERVAL_MS + Math.max(0, jumpDuration(FLY_DURATION_MS) - FLY_DURATION_MS))
    return () => {
      clearInterval(timer)
      cancelVisit()
    }
  }, [touring])

  const clip = useClipboard((s) => s.clip)
  // ツリーの地物を、レイヤー名の行へドロップすると、そのレイヤーのルートの末尾へ移る
  const treeOver = useTreeDrag((s) => s.over)
  const dropOnLayer = (e: KmlEntry) => ({
    onDragOver: (ev: React.DragEvent) => {
      const drag = useTreeDrag.getState().drag
      if (!drag || e.status !== 'loaded' || !e.doc) return
      ev.preventDefault()
      ev.stopPropagation()
      useTreeDrag.getState().setOver({ entryId: e.id, path: [], pos: 'into' })
    },
    onDrop: (ev: React.DragEvent) => {
      const drag = useTreeDrag.getState().drag
      useTreeDrag.getState().setDrag(null)
      if (!drag || e.status !== 'loaded' || !e.doc) return
      ev.preventDefault()
      ev.stopPropagation()
      if (moveFeatureAction(drag, { entryId: e.id, folderPath: [], index: null })) setTreeOpen((o) => ({ ...o, [e.lineage ?? e.id]: true }))
    },
  })
  // 「保留」の一覧の、レイヤー 1 行（ドラッグの属性は PendingTree が渡す）
  const renderEntry = (e: KmlEntry, liProps: HTMLAttributes<HTMLLIElement>) => (
    <li key={e.lineage ?? e.id} {...liProps}>
      <div
        className={`kml-item kml-${e.status}${treeOver?.entryId === e.id && treeOver.path.length === 0 ? ' drop-into' : ''}${selectedLayer === (e.lineage ?? e.id) ? ' selected' : ''}`}
        onPointerDown={(ev) => {
          // 名前のボタンが使えない（非表示・飛べない）ときも、選べるように行で受ける
          if (!(ev.target instanceof HTMLInputElement) && e.status === 'loaded') usePlaceSelection.getState().selectItem(e.id, [])
        }}
        {...dropOnLayer(e)}
        title={e.message ?? e.name}
        onContextMenu={(ev) => {
          if (e.status !== 'loaded' || !e.doc) return
          ev.preventDefault()
          setMenu({ x: ev.clientX, y: ev.clientY, id: e.id })
        }}
      >
        {e.status === 'loaded' && e.doc ? (
          <button
            className="kml-tree-caret"
            aria-label={treeOpen[e.lineage ?? e.id] ? t('フォルダ一覧を閉じる') : t('フォルダ一覧を開く')}
            aria-expanded={!!treeOpen[e.lineage ?? e.id]}
            onClick={() => setTreeOpen((o) => ({ ...o, [e.lineage ?? e.id]: !o[e.lineage ?? e.id] }))}
          >
            {treeOpen[e.lineage ?? e.id] ? '▾' : '▸'}
          </button>
        ) : (
          <span className="kml-tree-caret" />
        )}
        <input
          type="checkbox"
          className="kml-visible"
          aria-label={t('{0} を表示', e.name)}
          checked={!e.hidden}
          disabled={e.status !== 'loaded'}
          onChange={(ev) => useKmlStore.getState().setHidden(e.id, !ev.target.checked)}
        />
        <button
          className={`kml-name${e.hidden ? ' kml-hidden' : ''}`}
          disabled={e.status !== 'loaded' || !flyToKml || !!e.hidden}
          onClick={() => flyToKml?.(e.id)}
        >
          {e.name}
        </button>
        {e.status === 'loading' && <span className="kml-state">{t('読込中')}</span>}
        {e.status === 'error' && <span className="kml-state">{t('エラー')}</span>}
      </div>
      {treeOpen[e.lineage ?? e.id] && e.doc && (
        <KmlTree entryId={e.id} doc={e.doc} onFly={flyToKml ? (path) => flyToKml(e.id, path) : null} />
      )}
    </li>
  )

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        {/* 名前は隣に書いてあるので、読み上げない */}
        <img className="app-logo" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={40} height={40} />
        <div>
          <div className="app-title-row">
            <h1 className="app-title">KML Earth Pro</h1>
            <a className="app-version" href={RELEASES_URL} target="_blank" rel="noopener noreferrer" title={t('リリース一覧（GitHub）を開く')}>
              v{__APP_VERSION__}
            </a>
          </div>
          <p className="app-subtitle">Digital Earth Browser</p>
        </div>
      </div>
      <nav className="sidebar-nav">
        <section className="nav-section">
          <h2>{t('エンジン')}</h2>
          <div className="engine-list">
            {ENGINES.map((e) => (
              <button
                key={e.id}
                className={`engine-btn ${engine === e.id ? 'active' : ''}`}
                onClick={() => setEngine(e.id)}
              >
                <span className="engine-badge">{e.badge}</span>
                {e.label}
                <span className="engine-version">{e.version}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="nav-section">
          <h2>{t('検索')}</h2>
          <SearchBox />
        </section>
        <section className="nav-section">
          <h2>{t('場所')}</h2>
          <div className="folder">
            <button
              className="folder-header"
              onClick={() => setFavoritesOpen((open) => !open)}
              aria-expanded={favoritesOpen}
            >
              <span className="folder-caret">{favoritesOpen ? '▾' : '▸'}</span>
              {t('お気に入り')}
            </button>
          </div>
          {favoritesOpen && (
            <div className="subfolder">
              <div className="folder">
                <button
                  className="folder-header"
                  onClick={() => setToursOpen((open) => !open)}
                  aria-expanded={toursOpen}
                >
                  <span className="folder-caret">{toursOpen ? '▾' : '▸'}</span>
                  {t('観光ツアー')}
                </button>
                <button
                  className={`tour-btn ${touring ? 'active' : ''}`}
                  onClick={() => setTouring(!touring)}
                  disabled={!canFly && !touring}
                  title={
                    canFly
                      ? t('{0} 秒ごとに次の場所へ移動します', TOUR_INTERVAL_MS / 1000)
                      : t('このエンジンはまだ初期化されていません')
                  }
                >
                  {touring ? t('■ 停止') : t('▶ 巡回')}
                </button>
              </div>
              {toursOpen && (
                <ul className="place-list">
                  {TOUR_GROUPS.map(({ country, places }) => {
                    const open = countryOpen[country] ?? country === currentCountry
                    return (
                      <li key={country}>
                        <button
                          className="folder-header country-header"
                          aria-expanded={open}
                          onClick={() => setCountryOpen((o) => ({ ...o, [country]: !open }))}
                        >
                          <span className="folder-caret">{open ? '▾' : '▸'}</span>
                          {t(country)}
                          <span className="folder-count">{places.length}</span>
                        </button>
                        {open && (
                          <ul className="place-list">
                            {places.map((place) => (
                              <li key={place.id}>
                                <button
                                  className={`place-name ${currentPlaceId === place.id ? 'active' : ''}`}
                                  onClick={() => void visitPlace(place)}
                                  disabled={!canFly}
                                >
                                  {t(place.name)}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
          <PendingTree renderEntry={renderEntry} />
        </section>
        {menu && menuTarget && (
          <KmlContextMenu
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            items={[
              { label: t('追加'), submenu: addSubmenu(menuTarget) },
              { label: t('コピー'), onSelect: () => copy(menuTarget) },
              { label: t('貼り付け'), disabled: !clip, onSelect: () => paste(menuTarget) },
              { label: t('レイヤを削除'), danger: true, onSelect: () => remove(menuTarget) },
              { label: t('場所をKML保存...'), onSelect: () => save(menuTarget, 'kml') },
              { label: t('場所をKMZ保存...'), onSelect: () => save(menuTarget, 'kmz') },
              { label: t('プロパティ/情報を取得'), onSelect: () => openProperties(menuTarget) },
            ]}
          />
        )}
        <section className="nav-section">
          {/* リストの上ほど、重なりの上（下から 地形・EOxCloudless 2025・Mapterhorn Imagery・OpenFreeMap・建物（全世界）・PLATEAU 建築物） */}
          <h2>{t('レイヤ')}</h2>
          <ul className="layer-list">
            <LayerRow name={t('PLATEAU 建築物')} checked={plateauVisible} onChange={setPlateauVisible}>
              {t('CesiumJS のみ')}
            </LayerRow>
            <LayerRow name={t('建物（全世界）')} checked={globalBuildingsVisible} onChange={setGlobalBuildingsVisible}>
              {t('3 エンジン共通（Re:Earth Buildings。MapLibre は OpenFreeMap の建物で、OpenFreeMap をオフにしても、このチェックだけで出る）。PLATEAU 範囲の除外は CesiumJS のみ')}
            </LayerRow>
            <LayerRow name="OpenFreeMap" checked={basemapVisible} onChange={setBasemapVisible}>
              {t('Navara は Papers（Re:Earth）のタイル。地形・KML・建物は隠さない')}
            </LayerRow>
            <LayerRow name={IMAGERY_NAME} checked={imageryVisible} onChange={setImageryVisible}>
              {t('衛星・航空画像（3 エンジン共通）。')}<a href={IMAGERY_URL} target="_blank" rel="noreferrer">© Mapterhorn</a>
              {t('（Copernicus Sentinel-2・GLO-30、swisstopo SWISSIMAGE、NASA Blue Marble）。EOxCloudless 2025 の上、OpenFreeMap の下に重なる')}
            </LayerRow>
            <LayerRow name="EOxCloudless 2025" checked={eoxVisible} onChange={setEoxVisible}>
              {t('Sentinel-2 の雲なしモザイク画像（3 エンジン共通）。')}<a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless</a>{t(' by EOX IT Services GmbH （Contains modified Copernicus Sentinel data 2025）。')}<b>{t('非商用利用のみ（CC BY-NC-SA 4.0）')}</b>{t('。OpenFreeMap と同時にオンのときは、OpenFreeMap が上に重なる')}
            </LayerRow>
            <LayerRow name={t('地形')} checked={terrainVisible} onChange={setTerrainVisible}>
              {t('Mapterhorn の標高を 3 次元で表示（3 エンジン共通）。オフにすると平らな地球になり、標高の取得（高度つきの KML・カメラ）も 0 m 扱い')}
            </LayerRow>
          </ul>
        </section>
      </nav>
      <div className="sidebar-footer">
        <p className="phase-badge">{t('Phase 4–5 — Google Earth Pro の機能と最適化を実装中')}</p>
      </div>
    </aside>
  )
}
