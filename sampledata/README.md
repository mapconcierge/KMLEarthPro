# サンプルデータ / Sample Data

KMLEarthPro の動作確認用のサンプルデータです。KML / KMZ をドラッグ＆ドロップで読み込めます（フォルダごとのドロップも可）。
Sample data for trying KMLEarthPro. Drag & drop KML / KMZ files (or a whole folder).

## ライセンス / License

[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)（Creative Commons Attribution-ShareAlike 4.0 International）

- 帰属表示 / Attribution: 古橋大地研究室（青山学院大学 地球社会共生学部） / Furuhashi Lab, Aoyama Gakuin University
- 地図画像に OpenStreetMap のデータが含まれる場合は、© OpenStreetMap contributors の表示も必要です（ODbL）。
  If a map image contains OpenStreetMap data, also credit © OpenStreetMap contributors (ODbL).
- `ScreenOverlay/habs_cc.kml` は、外部の「歴史的農業環境閲覧システム」（農研機構）のデータへリンクする KML です。リンク先のデータの利用条件は、同システムの[FAQ](https://habs.rad.naro.go.jp/habs_faq.html)に従います（このライセンスの対象外）。
  `habs_cc.kml` only links to external data of the Historical Agro-Environment Browsing System (NARO); the linked data is governed by its own terms, not this license.

## 内容 / Contents

| パス / Path | 内容 / Description |
|---|---|
| `Placemark/DroneFlightPlan_Point.kmz`, `_Polygon.kmz`, `DroneFlightPlan_Line.kml` | ドローン飛行計画の点・面・線 |
| `GroundImageOverlay/OSM_GroundImageOverlay.kmz` | GroundOverlay（地図画像、日本語名の同梱画像） |
| `ScreenOverlay/habs_cc.kml` | ScreenOverlay と階層 NetworkLink |
| `SuperOverlay/Kazawa_SuperOverlay_GoogleEarthPro.kmz` | Google Earth Pro で生成した SuperOverlay（43 MB、4896 KML + 4896 PNG） |
| `SuperOverlay/Kazawa_SuperOverlay_MapTiler/` | MapTiler で生成した、ドローン空撮画像の SuperOverlay（フォルダごとドロップ） |
