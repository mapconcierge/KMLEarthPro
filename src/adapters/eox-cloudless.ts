/**
 * EOxCloudless 2025: Sentinel-2 の雲なしモザイク画像（全世界・Web メルカトル）。3 エンジン共通のラスタータイル。
 * 参照: https://makewithmaplibre.com/basemaps/styles/eox-cloudless/ （出典・ライセンスはページの記載どおり）
 * - URL は WMTS の行列順（{z}/{y}/{x}）。タイルサイズ 256
 * - ライセンス: 非商用は CC BY-NC-SA 4.0 で無料。商用は EOX のライセンスが必要
 * - 画像の実解像度は約 10 m のため、maxzoom は 13 にして、それ以上は各エンジンが拡大する（要求数を減らす。サーバーは z18 まで返す）
 * - サーバーは CORS で Origin を返す（本番の COEP でも CORS モードの読み込みなら通る）
 */
export const EOX_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg'
export const EOX_TILE_SIZE = 256
export const EOX_MAX_ZOOM = 13
export const EOX_NAME = 'EOxCloudless 2025'
export const EOX_URL = 'https://cloudless.eox.at'
/** 出典の表示（HTML。ページ記載の attribution） */
export const EOX_ATTRIBUTION_HTML = `<a href="${EOX_URL}">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)`
