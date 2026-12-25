// 観光ツアーの都市の一覧（src/store/tourPlaces.data.ts）を、2 つの CSV から作る。CSV を更新したら実行する:
//   node scripts/gen-tour-places.mjs
// - sampledata/TourList/WorldCities_list.csv … 都市名・国の原本（書き換えない）
// - sampledata/TourList/tour_coordinates.csv … 都市ごとの ID と座標（WGS84 / EPSG:4326）。新しい都市は、ここへ足す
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

const coords = new Map(read('sampledata/TourList/tour_coordinates.csv').map((r) => [r.city, r]))
const places = read('sampledata/TourList/WorldCities_list.csv').map(({ city, country }) => {
  const c = coords.get(city)
  if (!c) throw new Error(`座標がありません: ${city}（sampledata/TourList/tour_coordinates.csv に足してください）`)
  const lat = Number(c.lat)
  const lng = Number(c.lng)
  if (!c.id || !c.lat || !c.lng || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) throw new Error(`ID か座標が不正です: ${city}`)
  return { id: c.id, name: city, country, lng, lat }
})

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
