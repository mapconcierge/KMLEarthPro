// 観光ツアーの都市の一覧（src/store/tourPlaces.data.ts）を、2 つの CSV から作る。CSV を更新したら実行する:
//   node scripts/gen-tour-places.mjs
// - sampledata/TourList/WorldCities_list.csv … 都市名・国の原本（書き換えない）
// - sampledata/TourList/tour_coordinates.csv … 都市ごとの ID と座標（WGS84 / EPSG:4326）。新しい都市は、ここへ足す。
//   WorldCities_list.csv に無い場所（富士山など）は、country を書いた行にすると、その国の末尾に加わる。
//   source より右の列（南側・北側のカメラ）は、このスクリプトが書き直す
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('..', import.meta.url)
// どちらの CSV も、値の中にカンマ・引用符を含まない（含んでいたら、列の数が合わなくなるので止める）
const read = (path) => {
  const [head, ...lines] = readFileSync(new URL(path, root), 'utf-8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  const keys = head.split(',')
  return lines.map((line) => {
    const cells = line.split(',')
    if (cells.length !== keys.length || line.includes('"')) throw new Error(`${path}: 読めない行です: ${line}`)
    return Object.fromEntries(keys.map((k, i) => [k, cells[i].trim()]))
  })
}

const COORDS = 'sampledata/TourList/tour_coordinates.csv'
const coords = read(COORDS)
const byCity = new Map(coords.map((r) => [r.city, r]))

const toPlace = (city, country) => {
  const c = byCity.get(city)
  if (!c) throw new Error(`座標がありません: ${city}（${COORDS} に足してください）`)
  const lat = Number(c.lat)
  const lng = Number(c.lng)
  if (!c.id || !country || !c.lat || !c.lng || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) throw new Error(`ID・国・座標のいずれかが不正です: ${city}`)
  c.country = country
  return { id: c.id, name: city, country, lng, lat }
}
const cities = read('sampledata/TourList/WorldCities_list.csv').map(({ city, country }) => toPlace(city, country))
const listed = new Set(cities.map((p) => p.name))
const places = [...cities, ...coords.filter((r) => !listed.has(r.city)).map((r) => toPlace(r.city, r.country))]

// 南側・北側のカメラ。アプリの placeStore.ts の tourPose と同じ式（一致は tests/places.test.ts で確かめる）
const HEIGHT_M = 1500
const TILT_DEG = 55
const NORTH_DISTANCE_RATIO = 0.5
const camera = ({ lat, lng }, heading, height) => {
  const t = (TILT_DEG * Math.PI) / 180
  const range = height / Math.cos(t)
  const horizontal = range * Math.sin(t)
  const north = -horizontal * Math.cos((heading * Math.PI) / 180)
  return [(Number(lat) + north / 110_540).toFixed(6), Number(lng).toFixed(6), height, heading, TILT_DEG, Math.round(range)]
}
const columns = ['cam_lat', 'cam_lng', 'cam_height_above_ground_m', 'heading_deg', 'tilt_deg', 'range_m']
const head = ['city', 'country', 'id', 'lat', 'lng', 'source']
writeFileSync(
  new URL(COORDS, root),
  [
    [...head, ...columns.map((c) => `south_${c}`), ...columns.map((c) => `north_${c}`)],
    ...coords.map((r) => [...head.map((k) => r[k]), ...camera(r, 0, HEIGHT_M), ...camera(r, 180, HEIGHT_M * NORTH_DISTANCE_RATIO)]),
  ]
    .map((row) => row.join(','))
    .join('\n') + '\n',
)

const q = (s) => `'${s.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
writeFileSync(
  new URL('src/store/tourPlaces.data.ts', root),
  `// scripts/gen-tour-places.mjs が作るファイル。直接は編集しない
export const TOUR_CITIES: { id: string; name: string; country: string; lng: number; lat: number }[] = [
${places.map((p) => `  { id: ${q(p.id)}, name: ${q(p.name)}, country: ${q(p.country)}, lng: ${p.lng}, lat: ${p.lat} },`).join('\n')}
]
`,
)
console.log(`${places.length} 都市 / ${new Set(places.map((p) => p.country)).size} か国・地域`)
