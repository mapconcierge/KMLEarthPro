# KML `<Model>` の対応プロファイル

KML Earth Pro が `<Model>`（Placemark の形状）を読み書き・描画するときの規約。実装は `src/kml/model-asset.ts`・`src/kml/model-pose.ts`。

## 参照できる形式（`Model/Link/href`）

| 形式 | 扱い | Google Earth Pro |
|---|---|---|
| `.glb`（推奨） | そのまま描く | 表示されない |
| `.gltf` ＋ バッファ・テクスチャ | 参照を data: URI に置き換えて描く | 表示されない |
| `.dae`（COLLADA） | ブラウザ内で GLB に変換して描く。原本は変えずに保存 | 表示される想定（未確認） |

- Google Earth Pro の列は、このアプリでの確認結果ではない。
- 1 モデルの上限は 50 MB。
- 参照は、KMZ 内の相対パス、URL から読んだ KML の相対パス、`http(s):`・`data:` の URL。
- `ResourceMap/Alias` は、`sourceHref`（モデル内の参照名）を `targetHref`（KML 基準のファイル）に対応づける。
- glTF の必須拡張は、各エンジンの glTF ローダーが対応する範囲に限る。アニメーションは再生しない。

## 座標軸・単位

| | 上 | 北（heading 0） | 東 | 単位 |
|---|---|---|---|---|
| KML のモデル座標 | +Z | +Y | +X | m |
| glTF / GLB（このアプリの規約） | +Y | +Z | −X | m |
| COLLADA | `<up_axis>` と `<unit>` を反映。Z_UP なら +Y が北 | | | |

- COLLADA は、変換時に上の軸まわりに 180° 回して、glTF の規約に合わせる。
- `Y_UP` の COLLADA も同じ規則で変換する。Google Earth Pro での向きは確認していない。

## 向き・縮尺・高さ

- 順序: 縮尺 → roll（南北の軸）→ tilt（東西の軸）→ heading（上下の軸）→ `Location` へ移動。
- 正の角は、軸の正の側から原点を見て時計回り。heading は北から東へ。tilt が正なら北側が下がり、roll が正なら東側が上がる。
- **tilt・roll の向きは未確認。** KML の文章には定めがなく（図のみ）、Google Earth Pro の実機と比べていない。`sampledata/model-check.kmz` で比べられる。
- `Scale` の x・y・z は、KML のモデル座標の軸（東・北・上）。
- `altitudeMode`: `clampToGround` は地表、`relativeToGround` は地表＋altitude、`absolute` は標高（EGM2008 のジオイド高を足して楕円体高にする。KML の仕様は EGM96）。
- KML の XSD は `tilt` を 0〜180 に制限している。範囲外の値も読み書きするが、その文書は XSD に適合しない。

## 線の描画

- 面（三角形・多角形）をもつ形状の線（稜線）は描かない。COLLADA は `<mesh>` ごと、glTF・GLB は `meshes[]` ごとに判定する。
- 線だけの形状は描く。COLLADA の `constant` の色は `<emission>`、指定がなければ黒。
- Navara は線を描けないので、線を細い三角柱にして描く。太さは実寸（モデルの対角線の 0.1 %）で、頂点ごとの色は反映しない。
- 原本のファイルは変えず、表示用のデータだけを直す。

## 制限（COLLADA の変換）

three.js の `ColladaLoader` と `GLTFExporter` を使う。COLLADA の仕様の全部には対応しない。反射（specular）は失われる。ブラウザが読めないテクスチャ（TIFF・DDS など）は付かない。

## テスト用のモデル

`node scripts/gen-test-models.mjs` で `fixtures/models/compass.glb`・`compass.dae` を作る（CC0）。北へ赤、東へ緑、上へ青の腕。
