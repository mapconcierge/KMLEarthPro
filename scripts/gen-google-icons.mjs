// sampledata/IconList/google_maps_icons_list.csv から、アプリ内蔵のアイコン一覧（src/kml/google-icons.data.ts）を作る。
// 使い方: node scripts/gen-google-icons.mjs   （CSV を更新したら、もう一度実行してコミットする）
import { readFileSync, writeFileSync } from 'node:fs'

const CSV = new URL('../sampledata/IconList/google_maps_icons_list.csv', import.meta.url)
const OUT = new URL('../src/kml/google-icons.data.ts', import.meta.url)
const BASE = 'https://maps.google.com/mapfiles/'

/** 引用符つきのフィールドに対応した、最小の CSV パーサー */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') (row.push(field), (field = ''))
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((x) => x !== '')) rows.push(row)
      row = []
    } else field += c
  }
  if (field !== '' || row.length) (row.push(field), rows.push(row))
  return rows
}

const [header, ...rows] = parseCsv(readFileSync(CSV, 'utf8'))
if (header.join(',') !== 'カテゴリ,バリエーション・名称,ファイル名,URL') throw new Error(`CSV の見出しが想定と違います: ${header}`)
const categories = new Map()
for (const [category, label, , url] of rows) {
  if (!url.startsWith(BASE)) throw new Error(`想定外の URL: ${url}`)
  if (!categories.has(category)) categories.set(category, [])
  categories.get(category).push([label, url.slice(BASE.length)])
}
const body = [...categories]
  .map(([name, icons]) => `  { name: ${JSON.stringify(name)}, icons: [\n${icons.map(([l, p]) => `    [${JSON.stringify(l)}, ${JSON.stringify(p)}],`).join('\n')}\n  ] },`)
  .join('\n')
writeFileSync(
  OUT,
  `// 自動生成: node scripts/gen-google-icons.mjs（元データ: sampledata/IconList/google_maps_icons_list.csv。手で編集しない）
// Google 互換のアイコン一覧。画像は ${BASE} からの相対パス（外部の画像。CORS・CORP が許可されているので、着色（乗算）もできる）

export const GOOGLE_ICON_BASE = '${BASE}'

/** [表示名（バリエーション・名称）, GOOGLE_ICON_BASE からの相対パス] */
export type GoogleIconEntry = [label: string, path: string]

export const GOOGLE_ICON_CATEGORIES: { name: string; icons: GoogleIconEntry[] }[] = [
${body}
]
`,
)
console.log(`${rows.length} 個のアイコン、${categories.size} カテゴリを書き出しました: ${OUT.pathname}`)
