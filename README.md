# KML Earth Pro

Google Earth Pro の代替 Digital Earth Browser — OGC KML 2.3 対応 OSS Web アプリ

**A Google Earth Pro alternative Digital Earth Browser — OGC KML 2.3 compliant OSS web application**

[![Deploy to GitHub Pages](https://github.com/mapconcierge/KMLEarthPro/actions/workflows/deploy.yml/badge.svg)](https://github.com/mapconcierge/KMLEarthPro/actions/workflows/deploy.yml)

---

## 概要 / Overview

KML Earth Pro は、Google Earth Pro と同等の操作性・KML 互換性をブラウザ上で実現する OSS です。

- **KML/KMZ 対応**: OGC KML 2.3 全仕様の読み込み・実行・保存
- **3D エンジン**: [Navara](https://navara.world/)（既定）/ [CesiumJS](https://cesium.com/)（切替可）
- **2D エンジン**: [MapLibre GL JS](https://maplibre.org/)
- **静的配信**: GitHub Pages から無料で公開（必須サーバー・有料サービス不要）
- **ライセンス**: Apache-2.0

## 使い方 / Usage

1. [KML Earth Pro を開く](https://mapconcierge.github.io/KMLEarthPro/)
2. KML/KMZ ファイルをドラッグ＆ドロップ、または左サイドバーから読み込む
3. 地球儀を操作（Google Earth Pro 互換操作）
4. 左サイドバーの検索欄に、地名・座標（`35.68, 139.76`）・読み込み済み KML の名前を入れて Enter。結果を選ぶとそこへ飛びます
   - 座標と KML の名前はブラウザ内だけで検索します
   - 地名は [Nominatim](https://nominatim.org/)（OpenStreetMap の公開ジオコーダ）で検索します。**Enter を押したときだけ、入力した文字列が Nominatim へ送られます**（自動補完なし）。広域の結果は 500 km の高さまでの表示に丸めます
5. 左サイドバーの「レイヤ」で、EOxCloudless 2025（Sentinel-2 の雲なしモザイク画像。既定でオン。3 エンジン共通）、地形（Mapterhorn の標高の 3 次元表示。既定でオン。オフにすると平らな地球になり、高度つきの KML・カメラの標高も 0 m 扱い）、ベースマップ（MapLibre・CesiumJS は OpenFreeMap、Navara は Papers）、PLATEAU 建築物〈CesiumJS のみ〉・建物（全世界）〈3 エンジン共通。Navara・CesiumJS は Re:Earth Buildings、MapLibre は OpenFreeMap の建物〉の表示を切り替えます。ベースマップを隠しても、地形と KML は隠れません（MapLibre の建物はベースマップの一部なので、一緒に隠れます）
6. ショートカットキー（3 エンジン共通。入力欄の中では使いません）: **N** = 北を上に向ける、**U** = カメラを直下視にする、**R** = 北を上＆直下視。見ている地点（画面の中心の地表）を軸に、カメラを滑らかに（0.4〜0.9 秒のアニメーションで）回します。途中でマウスを押すと止まります
7. 高度（altitudeMode）つきの地物は、3 エンジンで描きます。Navara・CesiumJS は 3 次元の位置に、MapLibre（2.75D）は、点・線を地図の上に重ねた層（SVG・HTML）で、持ち上げた位置に描きます（Polygon の塗り・壁は `fill-extrusion`）。MapLibre の重ねる層は、奥行きを判定しません（山の陰に入っても、手前に見えます）。
8. 右クリック「追加 ▸ **イメージ オーバーレイ**」で、画像（png・jpeg・webp・gif。ファイルは KMZ に同梱、URL はそのまま参照）を、地図の上の正しい位置・大きさ・向きに貼る GroundOverlay を作ります（ジオリファレンスエディタ）。位置は、(1) 地図の上のハンドル（隅 = 拡大縮小、辺 = 伸縮、中心 = 移動、上の丸 = 回転。自由変形で 4 隅を個別に動かす）と数値入力（北・南・東・西・回転）、(2) **コントロールポイント**（画像上の点と地図上の点を 3〜4 組以上対応づけると、アフィン・射影で位置・変形を自動計算。古地図・スキャン画像向け）で合わせます。矩形は `LatLonBox`（回転つき）、台形・平行四辺形は `gx:LatLonQuad` で保存します。既存の GroundOverlay も、ツリーの「プロパティ」で、同じエディタで直せます。画像は png・jpeg・webp・gif に加えて、**TIFF / GeoTIFF**（色の画像で、30 MB・1 億画素まで。PNG にして KMZ に同梱）も読めます。GeoTIFF の座標情報（タイポイント + 画素の大きさ、または変換行列。座標系は EPSG）と、**ワールドファイル**（`.pgw`・`.jgw`・`.tfw`・`.gfw`・`.wld` など。画像と一緒に選ぶか、あとから追加）の座標情報から、位置を自動で合わせます。座標系は、同名の `.prj` から自動で選び、無ければ、値が度に見えるときだけ 4326、投影座標なら、座標系を選んでから位置が決まります。座標系は、WGS 84・JGD2011・JGD2000（経緯度）、Web メルカトル、UTM（51〜54N）、日本の平面直角座標系 I〜XIX（JGD2011・JGD2000）に対応します（それ以外・旧日本測地系は未対応。WGS 84 / JGD の差 約 1 m は無視。投影座標の 4 隅は、4 隅の経緯度で近似するため、広い範囲では、わずかにずれます）。標高の TIFF（浮動小数など）は読めません
9. 右クリック「追加 ▸ **フォト オーバーレイ**」で、写真を、位置（Point）・視点（Camera）・視野（ViewVolume）・形状（矩形 / 円筒 / 球）つきの **PhotoOverlay** として作れます。写真は KMZ に同梱（URL はそのまま参照）。地図の上の ◎（写真の位置）・📷（撮影位置）・扇形の先の丸（向き）・扇形の左右の端（視野）をドラッグするか、ダイアログの数値で決めます（元に戻す / やり直す、「いまの地図の視点を取り込む」、「写真の位置に向ける」、プレビューあり）。地図のマーカー（カメラのアイコン）をクリックすると、写真の視点へ飛び、写真のビューアーが開きます: 矩形は、視体積の縦横比で、地図の上に重ねます（濃さを変えて見比べられる）。円筒・球の全周写真は、WebGL で、ドラッグで見回し、ホイールで拡大縮小します。KML の PhotoOverlay の読み込み・保存（ImagePyramid も保持）・3 エンジンでのマーカー表示に対応します。**制限（未確認を含む）**: 写真は地図の 3D の中には置かれず、ビューアー（HTML の層）で見ます（地図の遠近とは一致しません）。全周写真の中心の向きを Camera の heading と仮定しており、Google Earth Pro での見え方の一致は未確認です。ImagePyramid は、レベル 0 の 1 枚だけ表示します。MapLibre は roll を描画に反映しません。既存の PhotoOverlay も、ツリーの「プロパティ」で、同じツールで編集できます（写真の選び直し・位置・視点・視野・形状。触っていない視点は、文書のまま保ちます）。Camera の高さは、altitudeMode に関わらず「地表からの高さ」として表示します

## ローカル開発 / Local Development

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

## プロジェクト構成 / Project Structure

```
src/
  components/     UI コンポーネント（地図ビュー、サイドバー、ステータスバー）
  kml/            KML 文書モデル・パーサー・KMZ・シリアライザ・意味検査（Phase 1 範囲）
  ../fixtures/    KML の検証用データと XSD（`pnpm validate:kml`。詳細は fixtures/README.md）
  adapters/       MapLibre / Navara アダプター（Cesium は同梱 KmlDataSource を使用）
  workers/        Web Workers（XML解析・地形計算）（実装予定）
docs/
  kml-conformance.csv    KML 2.3 機能対応表
  claude-code-master-prompt.md  開発仕様書
```

## 開発段階 / Development Phases

| 段階 | 内容 | 状態 |
|------|------|------|
| Phase 0 | 基盤構築・GitHub Pages 配信・Navara 実証 | ✅ 完了（3 エンジンの共通モデル・カメラ位置と画角の整合・GitHub Actions による自動配信・Navara での KML 描画まで。残課題: Navara の地形レイヤーは暫定対応〈[#8](https://github.com/mapconcierge/KMLEarthPro/issues/8)〉、Cesium の onStop は回避策で対応〈[#7](https://github.com/mapconcierge/KMLEarthPro/issues/7)〉、Cesium の自己参照 NetworkLink は標準処理に再帰の歯止めが無くタブがクラッシュするため、NetworkLink を取り除いて自前で取得する対策済み〈[#10](https://github.com/mapconcierge/KMLEarthPro/issues/10)〉） |
| Phase 1 | KML/KMZ→3エンジン表示→保存の基本経路 | 🚧 進行中（共通モデル・パーサー・MapLibre/Navara 表示・KML/KMZ 保存まで。KMZ は同梱ファイルも書き戻し。KML 2.2 / 2.3 の XSD（Java の Xerces で XSD 1.1）による検証と一部の意味検査あり、ATS は未実装。NetworkLink の取得・更新と Region 表示切替に 3 エンジンで対応。3D の表示範囲は近似。高度モード〈relativeToGround / absolute / extrude〉は Navara・CesiumJS で描画し、absolute はジオイド高で補正。MapLibre は 2D のため高度を無視。GroundOverlay〈地図画像〉は 3 エンジンで描画。Navara は Service Worker で画像をタイルにして貼るため、HTTPS か localhost が必要。ScreenOverlay〈画面に固定の画像〉は 3 エンジン共通の HTML の層で描画） |
| Phase 2 | NetworkLink・Update・Region・時間 | 🚧 進行中（SuperOverlay〈階層 NetworkLink + Region〉に 3 エンジンで対応: KMZ 内の入れ子 KML・フォルダのドロップ・Region による取得制御・GroundOverlay 画像の遅延読み込み。Update・時間〈TimeStamp / TimeSpan〉は未着手） |
| Phase 3 | PhotoOverlay・Model・Tour・KML 2.3 全仕様 | 🚧 進行中（PhotoOverlay の読み込み・保存・マーカー表示・写真ビューアー〈矩形・全周〉・作成ツールまで。Model・Tour・KML 2.3 全仕様は未着手） |
| Phase 4 | Earth Pro 製品機能・歴代機能 | 未着手 |
| Phase 5 | 性能・機種差・配布整備 | 未着手 |

## サンプルデータ / Sample Data

[`sampledata/`](sampledata/) に、動作確認用のサンプルデータを置いています。自由に使えます（ライセンス: **CC BY-SA 4.0**）。
Sample files for trying the app are in [`sampledata/`](sampledata/) — free to use under **CC BY-SA 4.0**.

| フォルダ / Folder | 内容 / Contents |
|---|---|
| `Placemark/` | ドローン飛行計画の点・線・面（KML / KMZ） |
| `GroundImageOverlay/` | 地図画像を貼る GroundOverlay（KMZ） |
| `ScreenOverlay/` | 画面に固定する ScreenOverlay と、歴史的農業環境閲覧システムへの階層 NetworkLink（`habs_cc.kml`） |
| `TourList/` | 観光ツアーの都市の一覧（`WorldCities_list.csv`。都市名・国・対象エリア・緯度経度・Instagram URL） |
| `IconList/` | Google のサンプルアイコン（© Google）の一覧（`google_maps_icons_list.csv`。URL の一覧で、画像は含まない） |
| `SuperOverlay/` | SuperOverlay（階層 NetworkLink + Region）。Google Earth Pro の KMZ（43 MB）と、MapTiler のフォルダ（フォルダごとドロップで読み込めます） |

詳しくは [`sampledata/README.md`](sampledata/README.md) を参照してください。

## データソース・ライセンス / Data Sources & Licenses

- Google 互換のアイコン（「追加 ▸ 目印」のスタイル）: © Google。`maps.google.com/mapfiles/` の画像を、URL で参照して表示します（画像は同梱・再配布しません）。一覧は `sampledata/IconList/` — 画像は CC BY-SA 4.0 の対象外
- 記号アイコン（「追加 ▸ 目印」のスタイル）: [Maki](https://labs.mapbox.com/maki-icons/)（© Mapbox、CC0-1.0）・[Temaki](https://rapideditor.github.io/temaki/docs/)（© Rapid contributors、CC0-1.0）。各アイコンのパスデータをアプリに内蔵し、画像（PNG）にして使います（`scripts/gen-glyph-icons.mjs` が npm パッケージ `@mapbox/maki`・`@rapideditor/temaki` から生成）
- サンプルデータ（`sampledata/`）: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)（帰属表示: 古橋大地研究室・青山学院大学。OSM 由来の画像は © OpenStreetMap contributors の表示も必要）

- 衛星画像（既定の表示）: [EOxCloudless 2025](https://cloudless.eox.at) by EOX IT Services GmbH（Contains modified Copernicus Sentinel data 2025）— **非商用利用のみ（CC BY-NC-SA 4.0）。商用利用には EOX のライセンスが必要**。タイル: `tiles.maps.eox.at`（[Make with MapLibre の解説](https://makewithmaplibre.com/basemaps/styles/eox-cloudless/)に従う）
- 地形（標高）: [Mapterhorn](https://mapterhorn.com/)（Navara・CesiumJS は [Re:Earth Terrain](https://terrain.reearth.land/) 経由。EGM2008 補正）
- ベースマップ: [OpenFreeMap](https://openfreemap.org/) — ODbL
- 地名検索: [Nominatim](https://nominatim.org/) — © OpenStreetMap contributors, ODbL（[利用方針](https://operations.osmfoundation.org/policies/nominatim/)に従い、Enter 押下時のみ・1 秒 1 回以内）
- 地図エンジン: [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) — BSD-3-Clause
- 3D エンジン: [Navara](https://github.com/maplibre/navara) — MIT/Apache-2.0
- 3D サブエンジン: [CesiumJS](https://cesium.com/platform/cesiumjs/) — Apache-2.0
- KMLEarthPro 独自ソースコード: [Public Domain / CC0](LICENSE)

## 著者 / Author

Taichi FURUHASHI ([@mapconcierge](https://github.com/mapconcierge))  
青山学院大学 地球社会共生学部 古橋研究室

## 関連リンク / Related Links

- [OGC KML 2.3 仕様](https://docs.ogc.org/is/12-007r2/12-007r2.html)
- [Navara ドキュメント](https://navara.world/docs/)
- [技術設計書](docs/digital-earth-technical-design.md)
