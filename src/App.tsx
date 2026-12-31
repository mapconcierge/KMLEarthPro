import { useEffect } from 'react'
import MapView from './components/MapView'
import NavaraView from './components/NavaraView'
import CesiumView from './components/CesiumView'
import PhotoDialog from './components/PhotoDialog'
import PhotoDraftLayer from './components/PhotoDraftLayer'
import ModelDialog from './components/ModelDialog'
import ModelDraftLayer from './components/ModelDraftLayer'
import PhotoViewer from './components/PhotoViewer'
import Balloon from './components/Balloon'
import LocateButton from './components/LocateButton'
import ScreenOverlays from './components/ScreenOverlays'
import TimeSlider from './components/TimeSlider'
import TourPlayer from './components/TourPlayer'
import TourEditor from './components/TourEditor'
import PathDialog from './components/PathDialog'
import OverlayDialog from './components/OverlayDialog'
import OverlayDraftLayer from './components/OverlayDraftLayer'
import PathDraftLayer from './components/PathDraftLayer'
import PlacemarkDraftDialog from './components/PlacemarkDraftDialog'
import PlacemarkDraftLayer from './components/PlacemarkDraftLayer'
import Sidebar from './components/Sidebar'
import MenuBar from './components/MenuBar'
import PropertiesHost from './components/PropertiesHost'
import { installNavigation } from './store/navigation'
import { useSettings } from './store/settingsStore'
import { currentLang } from './i18n'
import Statusbar from './components/Statusbar'
import { useEngineStore } from './store/engineStore'
import { startNetworkLinks } from './kml/linkManager'
import { startCameraSync } from './store/cameraStore'
import { installCameraShortcuts } from './store/cameraShortcuts'
import './App.css'

export default function App() {
  // 言語を変えたら、画面全体を描き直す（読み込んだレイヤーは、そのまま）
  const language = useSettings((s) => s.language)
  useEffect(() => {
    document.documentElement.lang = currentLang()
  }, [language])
  const engine = useEngineStore((s) => s.engine)
  const sidebar = useSettings((s) => s.sidebar)
  // NetworkLink の取得・更新（文書が kmlStore に入ると始まる）
  useEffect(() => startNetworkLinks(), [])
  // エンジンを切り替えたとき、カメラ位置を引き継ぐ（Issue #9）
  useEffect(() => startCameraSync(), [])
  // ショートカット N（北を上）・U（直下視）・R（北を上＆直下視）。3 エンジン共通
  useEffect(() => installCameraShortcuts(), [])
  // Ctrl / Shift を押しながらのドラッグ（設定の操作体系）
  useEffect(() => installNavigation(), [])

  return (
    <div className={sidebar ? 'app-layout' : 'app-layout no-sidebar'}>
      <MenuBar />
      <Sidebar />
      <main className="map-area">
        {/* MapLibre は常にマウント、非表示時は display:none */}
        <div className={engine === '2d-maplibre' ? 'engine-visible' : 'engine-hidden'}>
          <MapView />
        </div>
        {/* Navara は選択時のみ初期化 */}
        <NavaraView visible={engine === '3d-navara'} />
        {/* Cesium も選択時のみ初期化 */}
        <CesiumView visible={engine === '3d-cesium'} />
        <ScreenOverlays />
        <LocateButton />
        <PlacemarkDraftLayer />
        <PathDraftLayer />
        <OverlayDraftLayer />
        <PhotoDraftLayer />
        <ModelDraftLayer />
        <Balloon />
        <TimeSlider />
        <TourPlayer />
        <PhotoViewer />
      </main>
      <Statusbar />
      <PlacemarkDraftDialog />
      <PathDialog />
      <OverlayDialog />
      <PhotoDialog />
      <ModelDialog />
      <TourEditor />
      <PropertiesHost />
    </div>
  )
}
