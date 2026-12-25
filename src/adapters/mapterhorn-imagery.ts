/**
 * Mapterhorn Imagery: 全世界の衛星・航空画像（Web メルカトル）。3 エンジン共通のラスタータイル。
 * 参照: https://mapterhorn.com/viewer?layer=imagery ・ https://tiles.mapterhorn.com/imagery/tilejson.json
 * - WebP、タイルサイズ 512、{z}/{x}/{y}
 * - 出典（https://download.mapterhorn.com/imagery/attribution.json）: Copernicus Sentinel-2・GLO-30、swisstopo SWISSIMAGE、NASA Blue Marble
 * - TileJSON にズーム範囲の記載は無い。2026-12-25 の確認では、z12 は海を含め全域、z13 は陸地、z14 以上はスイスなど一部だけにあった。
 *   maxzoom は 13 にして、それ以上は各エンジンが拡大する（無いタイルへの要求を減らす）
 * - サーバーは CORS を許可している（Access-Control-Allow-Origin: *）
 */
export const IMAGERY_TILES = 'https://tiles.mapterhorn.com/imagery/{z}/{x}/{y}.webp'
export const IMAGERY_TILE_SIZE = 512
export const IMAGERY_MAX_ZOOM = 13
export const IMAGERY_NAME = 'Mapterhorn Imagery'
export const IMAGERY_URL = 'https://mapterhorn.com/attribution'
/** 出典の表示（HTML。TileJSON の attribution） */
export const IMAGERY_ATTRIBUTION_HTML = `<a href="${IMAGERY_URL}">© Mapterhorn</a>`
