# サンプルデータ / Sample Data

KMLEarthPro の動作確認用のサンプルデータです。KML / KMZ をドラッグ＆ドロップで読み込めます（フォルダごとのドロップも可）。
Sample data for trying KMLEarthPro. Drag & drop KML / KMZ files (or a whole folder).

## ライセンス / License

[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)（Creative Commons Attribution-ShareAlike 4.0 International）

- 帰属表示 / Attribution: 古橋大地研究室（青山学院大学 地球社会共生学部） / Furuhashi Lab, Aoyama Gakuin University
- 地図画像に OpenStreetMap のデータが含まれる場合は、© OpenStreetMap contributors の表示も必要です（ODbL）。
  If a map image contains OpenStreetMap data, also credit © OpenStreetMap contributors (ODbL).
- `TourList/tour_coordinates.csv` の出典が「OSM」の行は、[Nominatim](https://nominatim.org/) で引いた © OpenStreetMap contributors のデータ（ODbL）です。
  Rows marked "OSM" in `TourList/tour_coordinates.csv` were geocoded with Nominatim from © OpenStreetMap contributors data (ODbL).
- `ScreenOverlay/habs_cc.kml` は、外部の「歴史的農業環境閲覧システム」（農研機構）のデータへリンクする KML です。リンク先のデータの利用条件は、同システムの[FAQ](https://habs.rad.naro.go.jp/habs_faq.html)に従います（このライセンスの対象外）。
  `habs_cc.kml` only links to external data of the Historical Agro-Environment Browsing System (NARO); the linked data is governed by its own terms, not this license.
- `TourList/WorldCities_list.csv` の Instagram URL は、各都市の投稿へのリンクです。リンク先の投稿そのもの（動画・画像）は、このライセンスの対象外で、各投稿の条件に従います。
  The Instagram URLs in `TourList/WorldCities_list.csv` are links to posts; the linked posts themselves are not covered by this license.
- `IconList/google_maps_icons_list.csv` は、**© Google** のサンプルアイコン画像（`maps.google.com/mapfiles/`）の一覧（カテゴリ・名称・ファイル名・URL・HTTP ステータス）です。**画像そのものは Google の著作物で、このライセンス（CC BY-SA 4.0）の対象外**です（この一覧は画像を含まず、URL を並べたものです。画像の利用は、Google の条件に従ってください）。
  `IconList/google_maps_icons_list.csv` is a list of **© Google** sample icon images (`maps.google.com/mapfiles/`) with category, name, file name, URL and HTTP status. **The images themselves are Google's and are not covered by this license (CC BY-SA 4.0)**; the list contains URLs only, not the images.

- `TimeSpan/923465-TokyoPopulation1955_2025.kmz` は第三者の作品で、**このライセンス（CC BY-SA 4.0）の対象外**です。ファイル内の表示: 作成 TSUCHIYA Kazuaki（2007 年 6 月 16 日付）、人口データ 東京都、行政界 ESRI ジャパン。利用条件はファイルに書かれていないため、再利用する場合は各権利者に確認してください。
  `TimeSpan/923465-TokyoPopulation1955_2025.kmz` is a third-party work and **is not covered by this license**. Credits in the file: author TSUCHIYA Kazuaki (dated 2007-06-16), population data from the Tokyo Metropolitan Government, municipal boundaries from ESRI Japan. The file states no terms of use; check with the rights holders before reusing it.
- `ExtendedData/KML_ExtendedData_GoogleSample.kml` は、Google の KML ドキュメント [Adding Custom Data](https://developers.google.com/kml/documentation/extendeddata) のサンプル（© Google。コードサンプルは [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)）で、**このライセンス（CC BY-SA 4.0）の対象外**です。
  A sample from Google's KML documentation (© Google; code samples are licensed under Apache 2.0). **Not covered by this license.**
- `NetworkLink/oif_oef_casualties.kmz` は、外部サイト [mapthefallen.org](http://www.mapthefallen.org) へリンクするだけの第三者の KMZ で、**このライセンスの対象外**です。リンク先のデータの利用条件は未確認です。
  A third-party KMZ that only links to mapthefallen.org; **not covered by this license**. The terms of the linked data have not been checked.
- `PhotoOverlay/sphere/gigapan_76564.kml`（と `.zip`）が参照するパノラマ写真は、撮影 Taichi FURUHASHI、**CC BY-SA 4.0** です。画像タイルは gigapan.org から読み込みます。ファイル内の説明には CC BY-SA 2.1 と書かれています。
  The panorama referenced by `PhotoOverlay/sphere/gigapan_76564.kml` (and `.zip`) is a photo by Taichi FURUHASHI, licensed **CC BY-SA 4.0**. Its image tiles are loaded from gigapan.org. The description inside the file says CC BY-SA 2.1.
- `PhotoOverlay/rectangle/MtBUKOoldPhotoOverlay.kmz` の写真は © mapconcierge、**CC BY-SA 4.0** です。
  The photos in `PhotoOverlay/rectangle/MtBUKOoldPhotoOverlay.kmz` are © mapconcierge, licensed **CC BY-SA 4.0**.

## 内容 / Contents

| パス / Path | 内容 / Description |
|---|---|
| `Placemark/DroneFlightPlan_Point.kmz`, `_Polygon.kmz`, `DroneFlightPlan_Line.kml` | ドローン飛行計画の点・面・線 |
| `GroundImageOverlay/OSM_GroundImageOverlay.kmz` | GroundOverlay（地図画像、日本語名の同梱画像） |
| `ScreenOverlay/habs_cc.kml` | ScreenOverlay と階層 NetworkLink |
| `ExtendedData/KML_ExtendedData_GoogleSample.kml` | ExtendedData（`Data` / `value`）を持つ目印 2 件。吹き出しの表示の確認用（上記） |
| `NetworkLink/oif_oef_casualties.kmz` | 外部サイトへの NetworkLink（上記）。リンク先は HTTP のみのため、HTTPS の公開サイトでは読み込めない見込み（未確認） |
| `SuperOverlay/Kazawa_SuperOverlay_GoogleEarthPro.kmz` | Google Earth Pro で生成した SuperOverlay（43 MB、4896 KML + 4896 PNG） |
| `TimeSpan/923465-TokyoPopulation1955_2025.kmz` | 時間スライダーの確認用。東京の市区町村の人口（1955〜2029 年の 5 年ごと、TimeSpan）を高さで表した面と凡例。第三者の作品（上記） |
| `PhotoOverlay/rectangle/MtBUKOoldPhotoOverlay.kmz` | PhotoOverlay（矩形）の確認用。武甲山の古い写真（画像を同梱） |
| `PhotoOverlay/sphere/gigapan_76564.kml`（`.zip` は同じ KML を圧縮したもの） | PhotoOverlay（球・タイル画像）の確認用。岩手県大槌町赤浜のパノラマ（上記） |
| `Tour/tokyo-fuji-tour.kml` | ツアー（`gx:Tour`）の再生の確認用。東京タワーを 1 周し、一時停止のあと富士山へ |
| `model-check.kmz` | 3D モデル（COLLADA）の向きの確認用（CC0）。基準・tilt 30・roll 30 の 3 つ。Google Earth Pro と見比べる（`docs/model-profile.md`） |
| `TourList/WorldCities_list.csv` | 観光ツアーの都市の一覧（日付・都市名・国・対象エリア・Instagram URL）。アプリの「お気に入り ▸ 観光ツアー」の元データ |
| `TourList/tour_coordinates.csv` | 観光ツアーの都市の ID・緯度経度（WGS84。名所の周辺）・出典と、南側・北側のカメラの位置。CSV に無い場所（富士山）は `country` を書いた行。CSV を編集したら `node scripts/gen-tour-places.mjs` |
| `IconList/google_maps_icons_list.csv` | Google のサンプルアイコンの一覧（© Google。464 個・16 カテゴリ + 取得できなかった 1 個）。アプリの「追加 ▸ 目印 ▸ スタイル ▸ アイコン ▸ Google互換」の元データ（`node scripts/gen-google-icons.mjs` で `src/kml/google-icons.data.ts` を生成） |
| `SuperOverlay/Kazawa_SuperOverlay_MapTiler/` | MapTiler で生成した、ドローン空撮画像の SuperOverlay（フォルダごとドロップ） |
