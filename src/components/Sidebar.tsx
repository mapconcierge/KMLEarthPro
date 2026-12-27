import { useEffect, useState, type HTMLAttributes } from 'react'
import { useEngineStore, type Engine } from '../store/engineStore'
import { useKmlStore, type KmlEntry } from '../store/kmlStore'
import { copyToClipboard, useClipboard } from '../store/clipboardStore'
import { useTreeDrag } from '../store/treeDragStore'
import { useLayerStore } from '../store/layerStore'
import {
  FAVORITE_PLACES,
  TOUR_INTERVAL_MS,
  createTourQueue,
  groupByCountry,
  usePlaceStore,
} from '../store/placeStore'
import { cancelVisit, visitPlace } from '../store/tourVisit'
import { clipFromLayer } from '../kml/clipboard'
import { addKmlFolder, deleteEntry, moveFeatureAction, pasteIntoDoc, startOverlayDraft, startPathDraft, startModelDraft, startPhotoDraft, startPlacemarkDraft, startTourDraft } from '../kml/entry-actions'
import { saveKml } from '../kml/save'
import KmlContextMenu from './KmlContextMenu'
import KmlPropertiesDialog from './KmlPropertiesDialog'
import KmlTree from './KmlTree'
import LayerRow from './LayerRow'
import { IMAGERY_NAME, IMAGERY_URL } from '../adapters/mapterhorn-imagery'
import PendingTree from './PendingTree'
import SearchBox from './SearchBox'
import './Sidebar.css'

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
  // レイヤー名の右クリックメニューと、プロパティのダイアログ
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [propsId, setPropsId] = useState<string | null>(null)
  const menuEntry = menu && allEntries.find((x) => x.id === menu.id)
  const propsEntry = propsId ? allEntries.find((x) => x.id === propsId) : undefined
  const removeLayer = (e: KmlEntry) => {
    if (window.confirm(`「${e.name}」を削除しますか？\n（読み込んだ内容が地図と一覧から外れます。元のファイルは変わりません）`)) deleteEntry(e.id)
  }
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
    const timer = setInterval(go, TOUR_INTERVAL_MS)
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
        className={`kml-item kml-${e.status}${treeOver?.entryId === e.id && treeOver.path.length === 0 ? ' drop-into' : ''}`}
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
            aria-label={treeOpen[e.lineage ?? e.id] ? 'フォルダ一覧を閉じる' : 'フォルダ一覧を開く'}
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
          aria-label={`${e.name} を表示`}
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
        {e.status === 'loading' && <span className="kml-state">読込中</span>}
        {e.status === 'error' && <span className="kml-state">エラー</span>}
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
            <span className="app-version">v{__APP_VERSION__}</span>
          </div>
          <p className="app-subtitle">Digital Earth Browser</p>
        </div>
      </div>
      <nav className="sidebar-nav">
        <section className="nav-section">
          <h2>エンジン</h2>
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
          <h2>検索</h2>
          <SearchBox />
        </section>
        <section className="nav-section">
          <h2>場所</h2>
          <div className="folder">
            <button
              className="folder-header"
              onClick={() => setFavoritesOpen((open) => !open)}
              aria-expanded={favoritesOpen}
            >
              <span className="folder-caret">{favoritesOpen ? '▾' : '▸'}</span>
              お気に入り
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
                  観光ツアー
                </button>
                <button
                  className={`tour-btn ${touring ? 'active' : ''}`}
                  onClick={() => setTouring(!touring)}
                  disabled={!canFly && !touring}
                  title={
                    canFly
                      ? `${TOUR_INTERVAL_MS / 1000} 秒ごとに次の場所へ移動します`
                      : 'このエンジンはまだ初期化されていません'
                  }
                >
                  {touring ? '■ 停止' : '▶ 巡回'}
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
                          {country}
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
                                  {place.name}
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
        {menu && menuEntry && (
          <KmlContextMenu
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            items={[
              {
                label: '追加',
                submenu: [
                  {
                    label: 'フォルダを作成',
                    onSelect: () => {
                      const name = window.prompt('フォルダ名', '新しいフォルダ')
                      if (name !== null) addKmlFolder(menuEntry, [], name)
                    },
                  },
                  { label: '目印', onSelect: () => void startPlacemarkDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                  { label: 'パス', onSelect: () => startPathDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                  { label: 'ポリゴン', onSelect: () => startPathDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }, 'polygon') },
                  { label: 'イメージ オーバーレイ', onSelect: () => void startOverlayDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                  { label: 'フォト オーバーレイ', onSelect: () => void startPhotoDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                  { label: '3Dモデル', onSelect: () => void startModelDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                  { label: 'ツアー', onSelect: () => startTourDraft({ kind: 'doc', entryId: menuEntry.id, folderPath: [] }) },
                ],
              },
              { label: 'コピー', onSelect: () => copyToClipboard(clipFromLayer(menuEntry)) },
              { label: '貼り付け', disabled: !clip, onSelect: () => pasteIntoDoc(menuEntry.id, [], null) },
              { label: 'レイヤを削除', danger: true, onSelect: () => removeLayer(menuEntry) },
              { label: '場所をKML保存...', onSelect: () => saveKml(menuEntry, 'kml') },
              { label: '場所をKMZ保存...', onSelect: () => saveKml(menuEntry, 'kmz') },
              { label: 'プロパティ/情報を取得', onSelect: () => setPropsId(menuEntry.id) },
            ]}
          />
        )}
        {propsEntry && <KmlPropertiesDialog key={propsEntry.id} entry={propsEntry} onClose={() => setPropsId(null)} />}
        <section className="nav-section">
          {/* リストの上ほど、重なりの上（下から 地形・EOxCloudless 2025・Mapterhorn Imagery・OpenFreeMap・建物（全世界）・PLATEAU 建築物） */}
          <h2>レイヤ</h2>
          <ul className="layer-list">
            <LayerRow name="PLATEAU 建築物" checked={plateauVisible} onChange={setPlateauVisible}>
              CesiumJS のみ
            </LayerRow>
            <LayerRow name="建物（全世界）" checked={globalBuildingsVisible} onChange={setGlobalBuildingsVisible}>
              3 エンジン共通（Re:Earth Buildings。MapLibre は OpenFreeMap の建物で、OpenFreeMap をオフにしても、このチェックだけで出る）。PLATEAU 範囲の除外は CesiumJS のみ
            </LayerRow>
            <LayerRow name="OpenFreeMap" checked={basemapVisible} onChange={setBasemapVisible}>
              Navara は Papers（Re:Earth）のタイル。地形・KML・建物は隠さない
            </LayerRow>
            <LayerRow name={IMAGERY_NAME} checked={imageryVisible} onChange={setImageryVisible}>
              衛星・航空画像（3 エンジン共通）。<a href={IMAGERY_URL} target="_blank" rel="noreferrer">© Mapterhorn</a>
              （Copernicus Sentinel-2・GLO-30、swisstopo SWISSIMAGE、NASA Blue Marble）。EOxCloudless 2025 の上、OpenFreeMap の下に重なる
            </LayerRow>
            <LayerRow name="EOxCloudless 2025" checked={eoxVisible} onChange={setEoxVisible}>
              Sentinel-2 の雲なしモザイク画像（3 エンジン共通）。<a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless</a> by EOX IT Services GmbH
              （Contains modified Copernicus Sentinel data 2025）。<b>非商用利用のみ（CC BY-NC-SA 4.0）</b>。OpenFreeMap と同時にオンのときは、OpenFreeMap が上に重なる
            </LayerRow>
            <LayerRow name="地形" checked={terrainVisible} onChange={setTerrainVisible}>
              Mapterhorn の標高を 3 次元で表示（3 エンジン共通）。オフにすると平らな地球になり、標高の取得（高度つきの KML・カメラ）も 0 m 扱い
            </LayerRow>
          </ul>
        </section>
      </nav>
      <div className="sidebar-footer">
        <p className="phase-badge">Phase 3–4 — ExtendedData, TimeStamp/Span, Tour を実装中</p>
      </div>
    </aside>
  )
}
