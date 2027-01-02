# KML Earth Pro

**A Google Earth Pro alternative Digital Earth Browser — an OGC KML 2.3 compliant open-source web application**

[![Deploy to GitHub Pages](https://github.com/mapconcierge/KMLEarthPro/actions/workflows/deploy.yml/badge.svg)](https://github.com/mapconcierge/KMLEarthPro/actions/workflows/deploy.yml)

**English** (below) | [日本語](#kml-earth-pro日本語) (further down)

---

## Overview

KML Earth Pro is an open-source web app that aims to bring Google Earth Pro-like operation and KML compatibility to the browser.

- **KML/KMZ support**: reading, rendering and saving the full OGC KML 2.3 specification (work in progress — see [Development Phases](#development-phases))
- **3D engines**: [Navara](https://navara.world/) / [CesiumJS](https://cesium.com/) (switchable)
- **2.75D engine (default)**: [MapLibre GL JS](https://maplibre.org/)
- **Static hosting**: published for free on GitHub Pages (no server or paid service required)
- **License**: CC0 1.0 (see [LICENSE](LICENSE))

## Usage

**Top menu.** *KML Earth Pro* (version information, settings), *File* (open .kml / .kmz, save as KML / KMZ), *View* (sidebar, grid), *Edit* (copy, paste, delete, clear all places, delete contents, properties) and *Add* (folder, placemark, path, polygon, model, photo overlay, image overlay, tour). *File*, *Edit* and *Add* act on the item selected in the places panel; with nothing selected, new items go to the Pending folder. *Open* with a KML layer or one of its folders selected imports the file as a folder inside it.

**View menu.** “Sidebar” shows or hides the left panel. “Grid” draws a latitude / longitude grid on all three engines, in the units chosen under Settings ▸ View (decimal degrees, DMS, DM, UTM or MGRS), with a spacing that follows the visible extent (the extent is approximate in tilted 3D views). Both are kept in the browser.

**Settings.** Language (English, 日本語 or the system default — the default; browsers not set to Japanese show English; switching keeps the loaded layers), coordinate format (decimal degrees, DMS, DM, UTM, MGRS), units, terrain exaggeration (0.01–10), jump speed (0.001–10) and what Ctrl / Shift + drag does (Google Earth Pro — the default —, MapLibre GL JS, Navara or CesiumJS). Settings are kept in the browser.

**NetworkLinks on servers without CORS.** A browser cannot read a file from a server that does not allow CORS, or (from the published https page) from an http-only server. To load such links, deploy the relay in [proxy/](proxy/README.md) to your own Cloudflare account and enter its URL in Settings ▸ General ▸ Relay server URL. It is used only when a direct request fails; the URLs that go through it are sent to that server. No relay is configured by default. Styles referenced in another file (`root.kmz#pin`) are not applied; default markers are shown.

1. [Open KML Earth Pro](https://mapconcierge.github.io/KMLEarthPro/)
2. Drag and drop a KML/KMZ file, or load one from the left sidebar.
3. Navigate the globe (Google Earth Pro-compatible controls).
4. Type a place name, coordinates (`35.68, 139.76`) or the name of a loaded KML into the search box in the left sidebar and press Enter. Choose a result to fly there.
   - Coordinates and KML names are searched inside the browser only.
   - Place names are searched with [Nominatim](https://nominatim.org/) (the public OpenStreetMap geocoder). **The text you typed is sent to Nominatim only when you press Enter** (there is no autocomplete). Results covering a wide area are limited to a view height of 500 km.
   - The crosshair button at the top right of the map moves the camera to your current location (Geolocation API; the browser asks for permission). The position is only used to move the camera, though map tiles around it are then requested from the tile servers. The version number at the top left links to the [releases](https://github.com/mapconcierge/KMLEarthPro/releases).
5. In the sidebar's "Layers" you can toggle (click the ⓘ next to a layer for details): [Mapterhorn](https://mapterhorn.com/) Imagery (satellite and aerial imagery; off by default; shared by all three engines); EOxCloudless 2025 (Sentinel-2 cloud-free mosaic; on by default; shared by all three engines); terrain (3D display of Mapterhorn elevation; on by default — turn it off to get a flat globe, and KML altitudes and camera elevation are then treated as 0 m); the basemap (OpenFreeMap for MapLibre and CesiumJS, Papers for Navara); PLATEAU buildings (CesiumJS only); and buildings (worldwide; all three engines — Re:Earth Buildings for Navara and CesiumJS, OpenFreeMap buildings for MapLibre). Hiding the basemap does not hide terrain or KML (MapLibre's buildings are part of the basemap, so they are hidden with it).
6. Keyboard shortcuts (shared by all three engines; not active inside input fields): **N** = rotate north up, **U** = look straight down, **R** = north up and straight down. The camera turns smoothly (0.4–0.9 s animation) around the point you are looking at (the ground at the center of the screen). Pressing the mouse button stops the animation.
7. Features with an altitude (`altitudeMode`) are drawn in all three engines. Navara and CesiumJS draw them at their 3D positions. MapLibre (2.75D) draws points and lines in an overlay layer (SVG/HTML) at the raised position (polygon fills and walls use `fill-extrusion`). MapLibre's overlay layer does no depth testing (it stays visible even behind a mountain).
8. **Image overlay** — right-click "Add ▸ **Image Overlay**" to create a GroundOverlay that places an image at the right position, size and orientation on the map (a georeferencing editor). Images can be png, jpeg, webp or gif (files are embedded in the KMZ; URLs are referenced as-is), and also **TIFF / GeoTIFF** (color images up to 30 MB and 100 megapixels; converted to PNG and embedded in the KMZ). Elevation TIFFs (floating point etc.) cannot be loaded.
   - You align the image in one of two ways: (1) on-map handles (corner = scale, edge = stretch, center = move, top circle = rotate; free-form mode moves the four corners individually) plus numeric input (north / south / east / west / rotation), or (2) **control points** (pair 3–4 or more points on the image with points on the map; the position and distortion are computed automatically with an affine or projective fit — handy for old maps and scanned images).
   - Rectangles are saved as `LatLonBox` (with rotation); trapezoids and parallelograms as `gx:LatLonQuad`. Existing GroundOverlays can be edited with the same editor from "Properties" in the tree.
   - The position can also be set automatically from the georeferencing of a GeoTIFF (tiepoint + pixel scale, or a transformation matrix; the CRS comes from its EPSG code) or from a **world file** (`.pgw`, `.jgw`, `.tfw`, `.gfw`, `.wld`, etc.; select it together with the image, or add it afterwards). The CRS is picked automatically from a `.prj` file with the same name; without one, EPSG:4326 is assumed only when the values look like degrees — for projected coordinates, the position is set once you choose a CRS.
   - Supported CRSs: WGS 84, JGD2011 and JGD2000 (geographic), Web Mercator, UTM (zones 51–54N), and the Japan Plane Rectangular Coordinate Systems I–XIX (JGD2011 and JGD2000). Others (including the old Tokyo Datum) are not supported; the ~1 m difference between WGS 84 and JGD is ignored; the four corners of a projected image are approximated by their longitudes/latitudes, so a very wide extent can be slightly off.
9. **Photo overlay** — right-click "Add ▸ **Photo Overlay**" to create a KML **PhotoOverlay** with a position (Point), a viewpoint (Camera), a field of view (ViewVolume) and a shape (rectangle / cylinder / sphere). The photo is embedded in the KMZ (URLs are referenced as-is).
10. **3D model** — right-click "Add ▸ **3Dモデル**" to place a KML **`<Model>`**: GLB (recommended), glTF, or COLLADA (.dae, converted to GLB in the browser; the original is kept). Position it by clicking or dragging on the map, turn it with the heading handle, and set altitude, heading, tilt, roll and scale numerically. Model files are bundled into the KMZ. Google Earth Pro does not display glTF/GLB models. See [docs/model-profile.md](docs/model-profile.md) (the tilt/roll directions are not verified against Google Earth Pro).
   - Set the position and view by dragging ◎ (photo position), 📷 (camera position), the circle at the tip of the fan (heading) and the left/right edges of the fan (field of view) on the map, or by typing values in the dialog. Undo/redo, "Use current map view", "Aim at photo position" and a preview are available.
   - Clicking a map marker (a camera icon) flies to the photo's viewpoint (MapLibre instead stays looking straight down and moves closer to the marker), and the photo fades in once the camera arrives. Closing it (× or Esc) moves to a top-down view centered on the photo's marker. A rectangular photo is overlaid on the map with the aspect ratio of its view volume (you can change its opacity to compare it with the map). Cylinder/sphere panoramas are shown in WebGL: drag to look around, use the wheel to zoom.
   - PhotoOverlays in KML are read and saved (ImagePyramid is preserved) and shown as markers in all three engines. Existing PhotoOverlays can be edited with the same tool from "Properties" in the tree (re-selecting the photo, position, viewpoint, field of view and shape; a viewpoint you did not touch is kept as in the document). The Camera height is always shown as "height above ground", regardless of `altitudeMode`.
   - **Limitations (including unverified points)**: the photo is not placed inside the 3D scene; it is shown in a viewer (an HTML layer) whose perspective does not match the map. The center direction of a panorama is assumed to be the Camera heading, and whether it looks the same as in Google Earth Pro has **not been verified**. ImagePyramid (tiles) is supported: panoramas load the tiles in view at the level that matches the screen (finer as you zoom in); rectangular photos are composed from one level of up to 4096 px on the long side. `gridOrigin` lowerLeft has been checked only with synthetic tiles. MapLibre does not apply roll when rendering.
10. **Sightseeing tour** — "Places ▸ お気に入り ▸ 観光ツアー" lists cities by country. Clicking a city (or "▶ 巡回", which visits the cities in random order) flies to a view from the south, then circles half way around the target and views it from the north at half the distance.
11. **Camera position** — the bottom-left of the status bar shows the camera's latitude and longitude (`Lat,Lon(°): 35.362806,138.730435`), elevation above the geoid (EGM2008, with the geoid height N) and ellipsoidal height in real time. "LookAt コピー" copies the current view, aimed at the ground in the center of the screen, as a one-line KML `<LookAt>` (the `absolute` altitude is the elevation above the geoid, as KML defines it; this app does not yet add the geoid height when it reads `absolute` LookAt altitudes).

## Local Development

```bash
# Install dependencies
pnpm install

# Start the dev server
pnpm dev

# Type check
pnpm typecheck

# Production build
pnpm build
```

## Project Structure

```
src/
  components/     UI components (map views, sidebar, status bar)
  kml/            KML document model, parser, KMZ, serializer, semantic checks (see Development Phases for the supported scope)
  ../fixtures/    KML validation data and XSDs (`pnpm validate:kml`; see fixtures/README.md)
  adapters/       MapLibre / Navara adapters (Cesium uses its bundled KmlDataSource)
  workers/        Web Workers (XML parsing, terrain computation) (planned)
docs/
  kml-conformance.csv    KML 2.3 feature conformance table
  claude-code-master-prompt.md  Development specification
```

## Development Phases

| Phase | Scope | Status |
|------|------|------|
| Phase 0 | Foundation, GitHub Pages delivery, Navara proof of concept | ✅ Done (common model for the three engines, matching camera position and field of view, automatic delivery with GitHub Actions, KML rendering in Navara. Remaining issues: the Navara terrain layer is a stopgap ([#8](https://github.com/mapconcierge/KMLEarthPro/issues/8)); Cesium's onStop is handled with a workaround ([#7](https://github.com/mapconcierge/KMLEarthPro/issues/7)); a self-referencing NetworkLink crashes the tab in Cesium because the standard handling has no recursion guard, so NetworkLinks are stripped and fetched by our own code ([#10](https://github.com/mapconcierge/KMLEarthPro/issues/10))) |
| Phase 1 | KML/KMZ → display in three engines → save (basic path) | ✅ Done (common model, parser, MapLibre/Navara display, KML/KMZ saving. KMZ writes bundled files back. Validation against the KML 2.2 / 2.3 XSDs (XSD 1.1 via Java Xerces) and some semantic checks exist; ATS is not implemented (carried over). NetworkLink fetching/refreshing and Region-based visibility switching work in all three engines. The 3D visible extent is approximate. Altitude modes (relativeToGround / absolute / extrude) are rendered in Navara and CesiumJS, with absolute corrected by the geoid height; MapLibre is 2D and ignores altitude. GroundOverlay (map images) is rendered in all three engines; Navara tiles the image with a Service Worker, so HTTPS or localhost is required. ScreenOverlay (screen-fixed images) is drawn in an HTML layer shared by all three engines) |
| Phase 2 | NetworkLink, Update, Region, time | ✅ Done (`<Update>` — Change / Create / Delete — is applied both from `NetworkLinkControl` of a NetworkLink and from `gx:AnimatedUpdate` in tours; SuperOverlay — hierarchical NetworkLink + Region — works in all three engines: nested KML inside KMZ, dropping a folder, Region-controlled fetching, lazy loading of GroundOverlay images. Time (TimeStamp / TimeSpan) is carried over to Phase 3–4) |
| Phase 3 | PhotoOverlay, Model, Tour, full KML 2.3 | 🚧 Nearly done (PhotoOverlay: reading, saving, marker display, photo viewer (rectangle and panorama) and the creation/editing tool. Model: reading, saving, display in all three engines and the placement tool. ExtendedData, Schema and TimeStamp / TimeSpan are shown in the balloon, including BalloonStyle `$[...]` substitution. `ExtendedData` values can be edited in the properties dialog (the "拡張データ" tab: one object as a field / value table, a folder or KML as an attribute table) and exported as CSV; `Schema`, `TimeStamp` and `TimeSpan` are not editable. A time slider filters features by TimeStamp / TimeSpan in all three engines (by default it shows less than one day from the earliest time; the start and end can be typed down to the second, or widened to the whole range. Options: time zone — UTC, the computer's or a specific one —, animation speed and loop playback). The panel can be dragged anywhere on the map or minimized. The 3D engines always light the viewed longitude as daytime (CesiumJS at solar noon, Navara at 9:00). Tours (`gx:Tour`) can be played, paused, stopped and repeated in all three engines by clicking them in the tree (`FlyTo` bounce / smooth, `Wait`, `TourControl`, `gx:SoundCue`; `gx:AnimatedUpdate` switches the features at the end of its duration, without interpolation; stopping the tour restores the original content, which is also what gets saved; the tour panel can also be dragged or minimized). Tours can be created (right-click a folder in the places panel, 追加 ▸ ツアー) and edited (right-click a tour, プロパティ) in a tour editor: capture the current view, reorder items, preview, choose audio files or record from the microphone (bundled into the KMZ; on the published site, audio from other servers plays only if they allow CORS), and edit `AnimatedUpdate` contents as XML. The rest of KML 2.3 is not implemented) |
| Phase 4 | Earth Pro product features and legacy features | 🚧 In progress (top menu — KML Earth Pro / File / View / Edit / Add — with a sidebar toggle and a latitude / longitude grid, and a settings dialog: English / Japanese, coordinate format, units, terrain exaggeration, jump speed, and the Ctrl / Shift drag scheme) |
| Phase 5 | Performance, device differences, distribution | 🚧 In progress (alongside Phase 4) |

> **Note:** Elements the app does not display or edit (`ExtendedData`, `TimeStamp` / `TimeSpan`, `Schema`, `gx:Tour`, `gx:Track` and others) are kept and written back when you save. Elements and values are preserved, but the file is not byte-identical: comments and indentation change, and some default values are written out.

## Sample Data

Sample files for trying the app are in [`sampledata/`](sampledata/) — free to use under **CC BY-SA 4.0** (except third-party files; see [details](sampledata/README.md)).

| Folder | Contents |
|---|---|
| `Placemark/` | Points, lines and polygons of a drone flight plan (KML / KMZ) |
| `GroundImageOverlay/` | GroundOverlay that places a map image (KMZ) |
| `ScreenOverlay/` | A screen-fixed ScreenOverlay, and a hierarchical NetworkLink to the Historical Agro-Environmental Viewing System (`habs_cc.kml`) |
| `TourList/` | A list of cities for sightseeing tours (`WorldCities_list.csv`: date, city, country, target area, Instagram URL; `tour_coordinates.csv`: ID and latitude/longitude per city, WGS84; run `node scripts/gen-tour-places.mjs` after editing) |
| `ExtendedData/` | Google's KML documentation sample with `ExtendedData` (third-party) |
| `NetworkLink/` | A KMZ with a NetworkLink to an external site (third-party) |
| `Tour/` | A sample `gx:Tour` for trying tour playback |
| `TimeSpan/` | Data for trying the time slider (a KMZ of Tokyo's population over time). A third-party work, not covered by CC BY-SA 4.0 ([details](sampledata/README.md)) |
| `IconList/` | A list of Google's sample icons (© Google) (`google_maps_icons_list.csv`; a list of URLs — the images are not included) |
| `SuperOverlay/` | SuperOverlay (hierarchical NetworkLink + Region): a Google Earth Pro KMZ (43 MB) and a MapTiler folder (load it by dropping the whole folder) |

See [`sampledata/README.md`](sampledata/README.md) for details.

## Data Sources & Licenses

- Google-compatible icons (placemark styles in "Add ▸ Placemark"): © Google. Images from `maps.google.com/mapfiles/` are referenced and displayed by URL (the images are not bundled or redistributed). The list is in `sampledata/IconList/` — the images are not covered by CC BY-SA 4.0.
- Symbol icons (placemark styles in "Add ▸ Placemark"): [Maki](https://labs.mapbox.com/maki-icons/) (© Mapbox, CC0-1.0) and [Temaki](https://rapideditor.github.io/temaki/docs/) (© Rapid contributors, CC0-1.0). The path data of each icon is built into the app and rendered to images (PNG) (generated by `scripts/gen-glyph-icons.mjs` from the npm packages `@mapbox/maki` and `@rapideditor/temaki`).
- Sample data (`sampledata/`): [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (attribution: Furuhashi Laboratory, Aoyama Gakuin University; images derived from OSM also require the © OpenStreetMap contributors notice; `TimeSpan/` and the files in `ExtendedData/` and `NetworkLink/` are third-party works and are not covered).

- Satellite imagery (default display): [EOxCloudless 2025](https://cloudless.eox.at) by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025) — **non-commercial use only (CC BY-NC-SA 4.0); commercial use requires a license from EOX**. Tiles: `tiles.maps.eox.at` (following [Make with MapLibre's guide](https://makewithmaplibre.com/basemaps/styles/eox-cloudless/)).
- Terrain (elevation): [Mapterhorn](https://mapterhorn.com/) (via [Re:Earth Terrain](https://terrain.reearth.land/) for Navara and CesiumJS; EGM2008 corrected).
- Basemap: [OpenFreeMap](https://openfreemap.org/) — ODbL
- Place search: [Nominatim](https://nominatim.org/) — © OpenStreetMap contributors, ODbL (following the [usage policy](https://operations.osmfoundation.org/policies/nominatim/): only when Enter is pressed, at most once per second).
- Map engine: [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) — BSD-3-Clause
- 3D engine: [Navara](https://github.com/maplibre/navara) — MIT/Apache-2.0
- 3D sub-engine: [CesiumJS](https://cesium.com/platform/cesiumjs/) — Apache-2.0
- KMLEarthPro's own source code: [Public Domain / CC0](LICENSE)

## Author

Taichi FURUHASHI ([@mapconcierge](https://github.com/mapconcierge))  
Furuhashi Laboratory, School of Global Studies and Collaboration, Aoyama Gakuin University

## Related Links

- [OGC KML 2.3 Specification](https://docs.ogc.org/is/12-007r2/12-007r2.html)
- [Navara documentation](https://navara.world/docs/)
- [Technical design document](docs/digital-earth-technical-design.md) (Japanese)

---

# KML Earth Pro（日本語）

<a id="kml-earth-pro日本語"></a>

[English](#kml-earth-pro) (above) | **日本語**

Google Earth Pro の代替 Digital Earth Browser — OGC KML 2.3 対応 OSS Web アプリ

## 概要

KML Earth Pro は、Google Earth Pro と同等の操作性・KML 互換性をブラウザ上で実現する OSS です。

- **KML/KMZ 対応**: OGC KML 2.3 全仕様の読み込み・実行・保存
- **3D エンジン**: [Navara](https://navara.world/) / [CesiumJS](https://cesium.com/)（切替可）
- **2.75D エンジン（既定）**: [MapLibre GL JS](https://maplibre.org/)
- **静的配信**: GitHub Pages から無料で公開（必須サーバー・有料サービス不要）
- **ライセンス**: CC0 1.0（[LICENSE](LICENSE) を参照）

## 使い方

**上部メニュー。**「KML Earth Pro」（バージョン情報・設定）、「ファイル」（.kml／.kmz を開く、KML／KMZ で保存）、「表示」（サイドバー・グリッド）、「編集」（コピー・貼り付け・削除・場所全体のクリア・コンテンツを削除・プロパティ）、「追加」（フォルダ・目印・パス・ポリゴン・モデル・写真オーバーレイ・イメージ オーバーレイ・ツアー）。ファイル以下の操作は、「場所」パネルで選んでいる項目に対して働きます（何も選んでいなければ「保留」フォルダ）。KML レイヤーやその中のフォルダを選んで「開く」と、読み込んだファイルを、その中のフォルダとして取り込みます。

**「表示」メニュー。**「サイドバー」で左の欄の表示・非表示を切り替えます。「グリッド」は、緯度経度のグリッドを 3 エンジンで描きます。単位は「設定 ▸ 表示」の緯度経度の書式（度・度分秒・度分・UTM・MGRS）に合わせ、間隔は見えている範囲に応じて変わります（3D を傾けた視点では、範囲は近似）。どちらもブラウザに保存します。

**設定。**言語（English・日本語・システムのデフォルト〈初期値。日本語以外の環境は英語〉。切り替えても、読み込んだレイヤーは残ります）、緯度経度の書式（度・度分秒・度分・UTM・MGRS）、測定単位、地形の起伏の強調度（0.01〜10）、ジャンプ速度（0.001〜10）、Ctrl／Shift＋ドラッグの操作体系（Google Earth Pro〈初期値〉・MapLibre GL JS・Navara・CesiumJS）を選べます。設定はブラウザに保存します。

**CORS を許可していないサーバーの NetworkLink。** ブラウザは、CORS を許可していないサーバーのファイルと、（公開している https のページからは）http だけのサーバーのファイルを読めません。読み込むには、[proxy/](proxy/README.md) の中継サーバーを自分の Cloudflare アカウントに配置し、その URL を「設定 ▸ 全般 ▸ 中継サーバーの URL」に入れてください。直接の取得に失敗したときだけ使い、中継した URL はそのサーバーに送られます。初期状態では未設定です。別のファイルのスタイル（`root.kmz#pin`）は適用されず、既定のマーカーになります。

1. [KML Earth Pro を開く](https://mapconcierge.github.io/KMLEarthPro/)
2. KML/KMZ ファイルをドラッグ＆ドロップ、または左サイドバーから読み込む
3. 地球儀を操作（Google Earth Pro 互換操作）
4. 左サイドバーの検索欄に、地名・座標（`35.68, 139.76`）・読み込み済み KML の名前を入れて Enter。結果を選ぶとそこへ飛びます
   - 座標と KML の名前はブラウザ内だけで検索します
   - 地名は [Nominatim](https://nominatim.org/)（OpenStreetMap の公開ジオコーダ）で検索します。**Enter を押したときだけ、入力した文字列が Nominatim へ送られます**（自動補完なし）。広域の結果は 500 km の高さまでの表示に丸めます
   - 地図の右上の「現在地」ボタンで、現在地へ移動します（Geolocation API。ブラウザが許可を確認します）。取得した位置は移動にだけ使いますが、その周辺の地図タイルは配信元へ要求されます。左上のバージョン表記は、[リリース一覧](https://github.com/mapconcierge/KMLEarthPro/releases)へのリンクです。
5. 左サイドバーの「レイヤ」（各レイヤの ⓘ で補足情報を表示）で、[Mapterhorn](https://mapterhorn.com/) Imagery（衛星・航空画像。既定でオフ。3 エンジン共通）、EOxCloudless 2025（Sentinel-2 の雲なしモザイク画像。既定でオン。3 エンジン共通）、地形（Mapterhorn の標高の 3 次元表示。既定でオン。オフにすると平らな地球になり、高度つきの KML・カメラの標高も 0 m 扱い）、ベースマップ（MapLibre・CesiumJS は OpenFreeMap、Navara は Papers）、PLATEAU 建築物〈CesiumJS のみ〉・建物（全世界）〈3 エンジン共通。Navara・CesiumJS は Re:Earth Buildings、MapLibre は OpenFreeMap の建物〉の表示を切り替えます。ベースマップを隠しても、地形と KML は隠れません（MapLibre の建物はベースマップの一部なので、一緒に隠れます）
6. ショートカットキー（3 エンジン共通。入力欄の中では使いません）: **N** = 北を上に向ける、**U** = カメラを直下視にする、**R** = 北を上＆直下視。見ている地点（画面の中心の地表）を軸に、カメラを滑らかに（0.4〜0.9 秒のアニメーションで）回します。途中でマウスを押すと止まります
7. 高度（altitudeMode）つきの地物は、3 エンジンで描きます。Navara・CesiumJS は 3 次元の位置に、MapLibre（2.75D）は、点・線を地図の上に重ねた層（SVG・HTML）で、持ち上げた位置に描きます（Polygon の塗り・壁は `fill-extrusion`）。MapLibre の重ねる層は、奥行きを判定しません（山の陰に入っても、手前に見えます）。
8. 右クリック「追加 ▸ **イメージ オーバーレイ**」で、画像（png・jpeg・webp・gif。ファイルは KMZ に同梱、URL はそのまま参照）を、地図の上の正しい位置・大きさ・向きに貼る GroundOverlay を作ります（ジオリファレンスエディタ）。位置は、(1) 地図の上のハンドル（隅 = 拡大縮小、辺 = 伸縮、中心 = 移動、上の丸 = 回転。自由変形で 4 隅を個別に動かす）と数値入力（北・南・東・西・回転）、(2) **コントロールポイント**（画像上の点と地図上の点を 3〜4 組以上対応づけると、アフィン・射影で位置・変形を自動計算。古地図・スキャン画像向け）で合わせます。矩形は `LatLonBox`（回転つき）、台形・平行四辺形は `gx:LatLonQuad` で保存します。既存の GroundOverlay も、ツリーの「プロパティ」で、同じエディタで直せます。画像は png・jpeg・webp・gif に加えて、**TIFF / GeoTIFF**（色の画像で、30 MB・1 億画素まで。PNG にして KMZ に同梱）も読めます。GeoTIFF の座標情報（タイポイント + 画素の大きさ、または変換行列。座標系は EPSG）と、**ワールドファイル**（`.pgw`・`.jgw`・`.tfw`・`.gfw`・`.wld` など。画像と一緒に選ぶか、あとから追加）の座標情報から、位置を自動で合わせます。座標系は、同名の `.prj` から自動で選び、無ければ、値が度に見えるときだけ 4326、投影座標なら、座標系を選んでから位置が決まります。座標系は、WGS 84・JGD2011・JGD2000（経緯度）、Web メルカトル、UTM（51〜54N）、日本の平面直角座標系 I〜XIX（JGD2011・JGD2000）に対応します（それ以外・旧日本測地系は未対応。WGS 84 / JGD の差 約 1 m は無視。投影座標の 4 隅は、4 隅の経緯度で近似するため、広い範囲では、わずかにずれます）。標高の TIFF（浮動小数など）は読めません
9. 右クリック「追加 ▸ **フォト オーバーレイ**」で、写真を、位置（Point）・視点（Camera）・視野（ViewVolume）・形状（矩形 / 円筒 / 球）つきの **PhotoOverlay** として作れます。写真は KMZ に同梱（URL はそのまま参照）。地図の上の ◎（写真の位置）・📷（撮影位置）・扇形の先の丸（向き）・扇形の左右の端（視野）をドラッグするか、ダイアログの数値で決めます（元に戻す / やり直す、「いまの地図の視点を取り込む」、「写真の位置に向ける」、プレビューあり）。地図のマーカー（カメラのアイコン）をクリックすると、写真の視点へ飛び（MapLibre は、真上から見下ろしたまま地点に近づきます）、到着後に写真のビューアーが徐々に現れます。閉じる（×・Esc）と、地点のマーカーを中心に、真上から見下ろす視点へ移ります。ビューアーでは、 矩形は、視体積の縦横比で、地図の上に重ねます（濃さを変えて見比べられる）。円筒・球の全周写真は、WebGL で、ドラッグで見回し、ホイールで拡大縮小します。KML の PhotoOverlay の読み込み・保存（ImagePyramid も保持）・3 エンジンでのマーカー表示に対応します。**制限（未確認を含む）**: 写真は地図の 3D の中には置かれず、ビューアー（HTML の層）で見ます（地図の遠近とは一致しません）。全周写真の中心の向きを Camera の heading と仮定しており、Google Earth Pro での見え方の一致は未確認です。ImagePyramid（タイル）に対応しています: 全周写真は、見ている範囲のタイルを画面の解像度に合うレベルで読みます（拡大すると細かくなります）。矩形の写真は、長い辺が 4096 px 以内のレベルを 1 枚にまとめます。`gridOrigin` の lowerLeft は、作り物のタイルでのみ確認しています。MapLibre は roll を描画に反映しません。既存の PhotoOverlay も、ツリーの「プロパティ」で、同じツールで編集できます（写真の選び直し・位置・視点・視野・形状。触っていない視点は、文書のまま保ちます）。Camera の高さは、altitudeMode に関わらず「地表からの高さ」として表示します
10. 右クリック「追加 ▸ **3Dモデル**」で、KML の **`<Model>`** を置きます。形式は **GLB（推奨）**・glTF・**COLLADA（.dae）**。COLLADA はブラウザ内で GLB に変換して表示し、原本を保存します。地図のクリック・ドラッグで位置を、丸のハンドルで向きを決め、高度・heading・tilt・roll・縮尺は数値でも指定できます。モデルのファイルは KMZ に同梱します（.kml 保存では同梱できないため、確認を出します）。glTF / GLB のモデルは、Google Earth Pro では表示されません。規約と制限は [docs/model-profile.md](docs/model-profile.md)（tilt・roll の向きは、Google Earth Pro の実機では未確認）
10. **観光ツアー** — 「場所 ▸ お気に入り ▸ 観光ツアー」に、都市が国ごとに並びます。都市をクリックすると（「▶ 巡回」はランダムな順）、南側から北を見たあと、注視点を中心に半周し、距離を半分に縮めて北側から南を見ます
11. **カメラの座標** — ステータスバーの左下に、カメラの緯度・経度（`Lat,Lon(°): 35.362806,138.730435`）・標高（ジオイド EGM2008。ジオイド高 N を併記）・楕円体高をリアルタイムで表示します。「LookAt コピー」は、画面の中心の地表を注視点にしたいまの視点を、1 行の KML `<LookAt>` でコピーします（`absolute` の altitude は、KML の定義どおり標高。このアプリが `absolute` の LookAt を読むときは、まだジオイド高を足していません）

## ローカル開発

```bash
# 依存関係のインストール
pnpm install

# 開発サーバー起動
pnpm dev

# 型チェック
pnpm typecheck

# 本番ビルド
pnpm build
```

## プロジェクト構成

```
src/
  components/     UI コンポーネント（地図ビュー、サイドバー、ステータスバー）
  kml/            KML 文書モデル・パーサー・KMZ・シリアライザ・意味検査（対応範囲は「開発段階」を参照）
  ../fixtures/    KML の検証用データと XSD（`pnpm validate:kml`。詳細は fixtures/README.md）
  adapters/       MapLibre / Navara アダプター（Cesium は同梱 KmlDataSource を使用）
  workers/        Web Workers（XML解析・地形計算）（実装予定）
docs/
  kml-conformance.csv    KML 2.3 機能対応表
  claude-code-master-prompt.md  開発仕様書
```

## 開発段階

| 段階 | 内容 | 状態 |
|------|------|------|
| Phase 0 | 基盤構築・GitHub Pages 配信・Navara 実証 | ✅ 完了（3 エンジンの共通モデル・カメラ位置と画角の整合・GitHub Actions による自動配信・Navara での KML 描画まで。残課題: Navara の地形レイヤーは暫定対応〈[#8](https://github.com/mapconcierge/KMLEarthPro/issues/8)〉、Cesium の onStop は回避策で対応〈[#7](https://github.com/mapconcierge/KMLEarthPro/issues/7)〉、Cesium の自己参照 NetworkLink は標準処理に再帰の歯止めが無くタブがクラッシュするため、NetworkLink を取り除いて自前で取得する対策済み〈[#10](https://github.com/mapconcierge/KMLEarthPro/issues/10)〉） |
| Phase 1 | KML/KMZ→3エンジン表示→保存の基本経路 | ✅ 完了（共通モデル・パーサー・MapLibre/Navara 表示・KML/KMZ 保存まで。KMZ は同梱ファイルも書き戻し。KML 2.2 / 2.3 の XSD（Java の Xerces で XSD 1.1）による検証と一部の意味検査あり、ATS は未実装（持ち越し）。NetworkLink の取得・更新と Region 表示切替に 3 エンジンで対応。3D の表示範囲は近似。高度モード〈relativeToGround / absolute / extrude〉は Navara・CesiumJS で描画し、absolute はジオイド高で補正。MapLibre は 2D のため高度を無視。GroundOverlay〈地図画像〉は 3 エンジンで描画。Navara は Service Worker で画像をタイルにして貼るため、HTTPS か localhost が必要。ScreenOverlay〈画面に固定の画像〉は 3 エンジン共通の HTML の層で描画） |
| Phase 2 | NetworkLink・Update・Region・時間 | ✅ 完了（`<Update>`〈Change・Create・Delete〉は、NetworkLink の `NetworkLinkControl` とツアーの `gx:AnimatedUpdate` の両方で適用する。SuperOverlay〈階層 NetworkLink + Region〉に 3 エンジンで対応: KMZ 内の入れ子 KML・フォルダのドロップ・Region による取得制御・GroundOverlay 画像の遅延読み込み。時間〈TimeStamp / TimeSpan〉は Phase 3–4 に持ち越し） |
| Phase 3 | PhotoOverlay・Model・Tour・KML 2.3 全仕様 | 🚧 ほぼ完了（PhotoOverlay の読み込み・保存・マーカー表示・写真ビューアー〈矩形・全周〉・作成ツールまで。Model は読み書き・3 エンジンでの表示・配置ツールまで。ExtendedData・Schema・TimeStamp / TimeSpan は吹き出しに表示し、BalloonStyle の `$[...]` も置き換える。ExtendedData の値は、プロパティの「拡張データ」タブで編集でき（1 つの地物は項目と値の表、フォルダと KML は属性テーブル）、CSV に書き出せる。Schema・TimeStamp・TimeSpan は編集しない。時間スライダーで、TimeStamp / TimeSpan による絞り込みと再生が 3 エンジンでできる〈既定は最初の時刻から 1 日未満。開始と終了は秒まで手入力でき、全期間にもできる。オプションで、時間の表示（UTC・コンピュータのタイムゾーン・特定のタイムゾーン）、アニメーション速度、繰り返し再生を選べる。パネルは地図の上の好きな位置へ移動でき、最小化もできる〉。3D の 2 エンジンは、見ている経度がいつも日中になる太陽にしている（CesiumJS は正午、Navara は午前 9 時）。ツアー（`gx:Tour`）は、ツリーで選ぶと 3 エンジンで再生でき、一時停止・停止・繰り返し再生ができる〈`FlyTo` の bounce / smooth、`Wait`、`TourControl`、`gx:SoundCue`。`gx:AnimatedUpdate` は時間の終わりに地物を切り替える（途中の補間はしない）。ツアーを停止すると元の内容に戻り、保存されるのも元の内容。ツアーのパネルも移動と最小化ができる〉。ツアーは、エディタで作成（場所パネルのフォルダを右クリックして「追加 ▸ ツアー」）と編集（ツアーを右クリックしてプロパティ）ができる〈いまの視点の取り込み、並べ替え、試し再生、音声ファイルの選択とマイクでの録音（KMZ に同梱。公開サイトでは、別のサーバーの音声は CORS を許可している場合だけ鳴る）、`AnimatedUpdate` の中身の XML 編集〉。KML 2.3 の残りの要素は未実装） |
| Phase 4 | Earth Pro 製品機能・歴代機能 | 🚧 実装中（上部メニュー〈KML Earth Pro／ファイル／表示／編集／追加。サイドバーの表示切り替えと緯度経度グリッド〉と設定ダイアログ〈英日の言語切り替え・緯度経度の書式・測定単位・地形の起伏の強調度・ジャンプ速度・Ctrl／Shift ドラッグの操作体系〉） |
| Phase 5 | 性能・機種差・配布整備 | 🚧 実装中（Phase 4 と並行） |

> **注意:** 表示や編集に対応していない要素（`ExtendedData`・`TimeStamp` / `TimeSpan`・`Schema`・`gx:Tour`・`gx:Track` など）は、そのまま持ち、保存で書き戻します。要素と値は保ちますが、バイト単位の一致ではありません（コメントと字下げは変わり、省略値の一部は書き出します）。

## サンプルデータ

[`sampledata/`](sampledata/) に、動作確認用のサンプルデータを置いています。自由に使えます（ライセンス: **CC BY-SA 4.0**。第三者の作品を除く。[詳細](sampledata/README.md)）。

| フォルダ | 内容 |
|---|---|
| `Placemark/` | ドローン飛行計画の点・線・面（KML / KMZ） |
| `GroundImageOverlay/` | 地図画像を貼る GroundOverlay（KMZ） |
| `ScreenOverlay/` | 画面に固定する ScreenOverlay と、歴史的農業環境閲覧システムへの階層 NetworkLink（`habs_cc.kml`） |
| `TourList/` | 観光ツアーの都市の一覧（`WorldCities_list.csv`。日付・都市名・国・対象エリア・Instagram URL。`tour_coordinates.csv` は都市ごとの ID と緯度経度〈WGS84〉。編集したら `node scripts/gen-tour-places.mjs`） |
| `ExtendedData/` | Google の KML ドキュメントの `ExtendedData` のサンプル（第三者の作品） |
| `NetworkLink/` | 外部サイトへの NetworkLink を持つ KMZ（第三者の作品） |
| `Tour/` | ツアー再生の確認用（`gx:Tour`） |
| `TimeSpan/` | 時間スライダーの確認用（東京の人口の時系列 KMZ）。第三者の作品で、CC BY-SA 4.0 の対象外（[詳細](sampledata/README.md)） |
| `IconList/` | Google のサンプルアイコン（© Google）の一覧（`google_maps_icons_list.csv`。URL の一覧で、画像は含まない） |
| `SuperOverlay/` | SuperOverlay（階層 NetworkLink + Region）。Google Earth Pro の KMZ（43 MB）と、MapTiler のフォルダ（フォルダごとドロップで読み込めます） |

詳しくは [`sampledata/README.md`](sampledata/README.md) を参照してください。

## データソース・ライセンス

- Google 互換のアイコン（「追加 ▸ 目印」のスタイル）: © Google。`maps.google.com/mapfiles/` の画像を、URL で参照して表示します（画像は同梱・再配布しません）。一覧は `sampledata/IconList/` — 画像は CC BY-SA 4.0 の対象外
- 記号アイコン（「追加 ▸ 目印」のスタイル）: [Maki](https://labs.mapbox.com/maki-icons/)（© Mapbox、CC0-1.0）・[Temaki](https://rapideditor.github.io/temaki/docs/)（© Rapid contributors、CC0-1.0）。各アイコンのパスデータをアプリに内蔵し、画像（PNG）にして使います（`scripts/gen-glyph-icons.mjs` が npm パッケージ `@mapbox/maki`・`@rapideditor/temaki` から生成）
- サンプルデータ（`sampledata/`）: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)（帰属表示: 古橋大地研究室・青山学院大学。OSM 由来の画像は © OpenStreetMap contributors の表示も必要。`TimeSpan/`・`ExtendedData/`・`NetworkLink/` のファイルは第三者の作品で対象外）

- 衛星画像（既定の表示）: [EOxCloudless 2025](https://cloudless.eox.at) by EOX IT Services GmbH（Contains modified Copernicus Sentinel data 2025）— **非商用利用のみ（CC BY-NC-SA 4.0）。商用利用には EOX のライセンスが必要**。タイル: `tiles.maps.eox.at`（[Make with MapLibre の解説](https://makewithmaplibre.com/basemaps/styles/eox-cloudless/)に従う）
- 地形（標高）: [Mapterhorn](https://mapterhorn.com/)（Navara・CesiumJS は [Re:Earth Terrain](https://terrain.reearth.land/) 経由。EGM2008 補正）
- ベースマップ: [OpenFreeMap](https://openfreemap.org/) — ODbL
- 地名検索: [Nominatim](https://nominatim.org/) — © OpenStreetMap contributors, ODbL（[利用方針](https://operations.osmfoundation.org/policies/nominatim/)に従い、Enter 押下時のみ・1 秒 1 回以内）
- 地図エンジン: [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) — BSD-3-Clause
- 3D エンジン: [Navara](https://github.com/maplibre/navara) — MIT/Apache-2.0
- 3D サブエンジン: [CesiumJS](https://cesium.com/platform/cesiumjs/) — Apache-2.0
- KMLEarthPro 独自ソースコード: [Public Domain / CC0](LICENSE)

## 著者

Taichi FURUHASHI ([@mapconcierge](https://github.com/mapconcierge))  
青山学院大学 地球社会共生学部 古橋研究室

## 関連リンク

- [OGC KML 2.3 仕様](https://docs.ogc.org/is/12-007r2/12-007r2.html)
- [Navara ドキュメント](https://navara.world/docs/)
- [技術設計書](docs/digital-earth-technical-design.md)
