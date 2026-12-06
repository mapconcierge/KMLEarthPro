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

function readSet(name) {
  const dir = join(pkgDir(name), 'icons')
  return readdirSync(dir)
    .filter((f) => f.endsWith('.svg'))
    .sort()
    .map((f) => [f.replace(/\.svg$/, ''), pathsOf(readFileSync(join(dir, f), 'utf8'), `${name}/${f}`)])
}

const header = (title, license, viewBox) => `// 自動生成: node scripts/gen-glyph-icons.mjs（元データ: ${title}。ライセンス: ${license}。手で編集しない）
// 各アイコンのパスデータ（SVG の path の d）。viewBox は 0 0 ${viewBox} ${viewBox}。ダイアログでそのセットを開いたときに、動的 import で読み込む

export const VIEW_BOX = ${viewBox}
`

const maki = readSet('@mapbox/maki')
writeFileSync(
  new URL('../src/kml/glyph-icons/maki.data.ts', import.meta.url),
  `${header('@mapbox/maki ' + require(`${'@mapbox/maki'}/package.json`).version + '（© Mapbox）', 'CC0-1.0', 15)}
/** [名前, パスデータ（複数のこともある）] */
export const ICONS: [name: string, paths: string[]][] = [
${maki.map(([n, ds]) => `  [${JSON.stringify(n)}, ${JSON.stringify(ds)}],`).join('\n')}
]
`,
)

const temaki = readSet('@rapideditor/temaki')
const groups = JSON.parse(readFileSync(join(pkgDir('@rapideditor/temaki'), 'data', 'icons.json'), 'utf8'))
const missing = temaki.filter(([n]) => !groups[n]).map(([n]) => n)
if (missing.length) console.warn(`グループが無いアイコン（「その他」に入れる）: ${missing.join(', ')}`)
writeFileSync(
  new URL('../src/kml/glyph-icons/temaki.data.ts', import.meta.url),
  `${header('@rapideditor/temaki ' + require(`${'@rapideditor/temaki'}/package.json`).version + '（© Rapid contributors）', 'CC0-1.0', 50)}
/** [名前, パスデータ（複数のこともある）, グループ（分類。複数のこともある）] */
export const ICONS: [name: string, paths: string[], groups: string[]][] = [
${temaki.map(([n, ds]) => `  [${JSON.stringify(n)}, ${JSON.stringify(ds)}, ${JSON.stringify(groups[n]?.groups ?? ['other'])}],`).join('\n')}
]
`,
)
console.log(`Maki ${maki.length} 個、Temaki ${temaki.length} 個（グループ ${new Set(temaki.flatMap(([n]) => groups[n]?.groups ?? ['other'])).size}）を書き出しました`)
