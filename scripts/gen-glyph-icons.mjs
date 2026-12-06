// アイコンセット Maki（@mapbox/maki）と Temaki（@rapideditor/temaki。どちらも CC0-1.0）の SVG から、アプリ内蔵のデータ
// （src/kml/glyph-icons/maki.data.ts・temaki.data.ts）を作る。どちらの SVG も <path> だけで作られているので、各アイコンのパスデータ（d）だけを持つ。
// 使い方: node scripts/gen-glyph-icons.mjs   （パッケージを更新したら、もう一度実行してコミットする）
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`))

/** SVG から、すべての <path d="…"> の d を取り出す（path 以外の図形があれば、想定外なのでエラー。path の fill などの色は、グリフを 1 色で描くので無視する） */
function pathsOf(svg, file) {
  if (/<(circle|rect|polygon|polyline|ellipse|line|g)[\s>]/.test(svg)) throw new Error(`path 以外の図形があります: ${file}`)
  const ds = [...svg.matchAll(/<path\b[^>]*?\sd="([^"]*)"/g)].map((m) => m[1].replace(/&#x[0-9A-Fa-f]+;/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (ds.length === 0) throw new Error(`path がありません: ${file}`)
  return ds
}

/** SVG の viewBox（0 0 幅 高さ。原点が 0 でなければエラー）。Temaki は、アイコンごとに viewBox が違う（15×15 が 485 個、50×50 が 65 個、ほか 7 個）ので、必ず読む */
function viewBoxOf(svg, file) {
  const m = /<svg\b[^>]*\sviewBox="([^"]*)"/.exec(svg)
  if (!m) throw new Error(`viewBox がありません: ${file}`)
  const [x, y, w, h] = m[1].trim().split(/[\s,]+/).map(Number)
  if (x !== 0 || y !== 0 || !(w > 0) || !(h > 0)) throw new Error(`想定外の viewBox（${m[1]}）: ${file}`)
  return [Math.round(w * 1000) / 1000, Math.round(h * 1000) / 1000]
}

/** [名前, パスデータ, viewBox（幅, 高さ）] */
function readSet(name) {
  const dir = join(pkgDir(name), 'icons')
  return readdirSync(dir)
    .filter((f) => f.endsWith('.svg'))
    .sort()
    .map((f) => {
      const svg = readFileSync(join(dir, f), 'utf8')
      return [f.replace(/\.svg$/, ''), pathsOf(svg, `${name}/${f}`), viewBoxOf(svg, `${name}/${f}`)]
    })
}

/** 一番多い viewBox の一辺（正方形のもの）。これと同じアイコンには、viewBox を書かない */
function defaultSide(icons) {
  const count = new Map()
  for (const [, , [w, h]] of icons) if (w === h) count.set(w, (count.get(w) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0][0]
}
const extra = ([w, h], side) => (w === side && h === side ? '' : `, [${w}, ${h}]`)

const header = (title, license, side) => `// 自動生成: node scripts/gen-glyph-icons.mjs（元データ: ${title}。ライセンス: ${license}。手で編集しない）
// 各アイコンのパスデータ（SVG の path の d）。viewBox は 0 0 幅 高さ で、既定は VIEW_BOX × VIEW_BOX（違うアイコンだけ、末尾に [幅, 高さ] を持つ）。
// ダイアログでそのセットを開いたときに、動的 import で読み込む

export const VIEW_BOX = ${side}
`

const maki = readSet('@mapbox/maki')
const makiSide = defaultSide(maki)
writeFileSync(
  new URL('../src/kml/glyph-icons/maki.data.ts', import.meta.url),
  `${header('@mapbox/maki ' + require(`${'@mapbox/maki'}/package.json`).version + '（© Mapbox）', 'CC0-1.0', makiSide)}
/** [名前, パスデータ（複数のこともある）, viewBox（幅, 高さ。既定と違うときだけ）] */
export const ICONS: [name: string, paths: string[], viewBox?: [number, number]][] = [
${maki.map(([n, ds, vb]) => `  [${JSON.stringify(n)}, ${JSON.stringify(ds)}${extra(vb, makiSide)}],`).join('\n')}
]
`,
)

const temaki = readSet('@rapideditor/temaki')
const temakiSide = defaultSide(temaki)
const groups = JSON.parse(readFileSync(join(pkgDir('@rapideditor/temaki'), 'data', 'icons.json'), 'utf8'))
const missing = temaki.filter(([n]) => !groups[n]).map(([n]) => n)
if (missing.length) console.warn(`グループが無いアイコン（「その他」に入れる）: ${missing.join(', ')}`)
writeFileSync(
  new URL('../src/kml/glyph-icons/temaki.data.ts', import.meta.url),
  `${header('@rapideditor/temaki ' + require(`${'@rapideditor/temaki'}/package.json`).version + '（© Rapid contributors）', 'CC0-1.0', temakiSide)}
/** [名前, パスデータ（複数のこともある）, グループ（分類。複数のこともある）, viewBox（幅, 高さ。既定と違うときだけ）] */
export const ICONS: [name: string, paths: string[], groups: string[], viewBox?: [number, number]][] = [
${temaki.map(([n, ds, vb]) => `  [${JSON.stringify(n)}, ${JSON.stringify(ds)}, ${JSON.stringify(groups[n]?.groups ?? ['other'])}${extra(vb, temakiSide)}],`).join('\n')}
]
`,
)
console.log(`Maki ${maki.length} 個（viewBox ${makiSide}）、Temaki ${temaki.length} 個（viewBox ${temakiSide}、違う ${temaki.filter(([, , [w, h]]) => w !== temakiSide || h !== temakiSide).length} 個。グループ ${new Set(temaki.flatMap(([n]) => groups[n]?.groups ?? ['other'])).size}）を書き出しました`)
