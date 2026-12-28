// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import { EN } from '../src/i18n/en'

/** 画面の文言が、英語の辞書にそろっているか。src の日本語の文字列（コメントと console の出力を除く）を全部調べる */
// かな・漢字と、全角の記号（：！？／など）
const JA = /[　-ヿ㐀-鿿＀-￯]/

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))
}

interface Node {
  type: string
  [key: string]: any
}

function japanese(file: string): string[] {
  const out: string[] = []
  const visit = (n: Node) => {
    if (n.type === 'CallExpression' && n.callee.object?.name === 'console') return
    if (n.type === 'TSLiteralType') return
    if (n.type === 'JSXText' && JA.test(n.value)) out.push(`t() を通していない JSX の文字: ${n.value.trim()}`)
    else if (n.type === 'Literal' && typeof n.value === 'string' && JA.test(n.value)) out.push(n.value)
    else if (n.type === 'TemplateLiteral' && n.quasis.some((q: Node) => JA.test(q.value.cooked))) out.push(`t() を通していない文字列: ${n.quasis.map((q: Node) => q.value.cooked).join('{}')}`)
    for (const v of Object.values(n)) for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c.type === 'string') visit(c)
  }
  visit(parseSync(file, readFileSync(file, 'utf-8')).program as unknown as Node)
  return out
}

/** 画面に出ないもの（シェーダー、Service Worker、開発時の内部エラー） */
const SKIP = /photo-pano-gl|src\/sw\/|src\/i18n\/|\.test\./
// ＋・－は、画像の拡大・縮小ボタンの記号
const INTERNAL = ['MultiGeometry は展開済みのはず', 't() を通していない JSX の文字: ＋', 't() を通していない JSX の文字: －']

describe('英語の辞書', () => {
  it('画面の文言は、すべて英訳がある', () => {
    const missing = files('src')
      .filter((f) => !SKIP.test(f))
      .flatMap((f) => japanese(f).filter((s) => EN[s] === undefined && !INTERNAL.includes(s) && !s.startsWith('[')).map((s) => `${f}: ${s}`))
    expect(missing).toEqual([])
  })
  it('値の入る場所は、原文と英訳でそろう', () => {
    const slots = (s: string) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort()
    // 「辺」のように、英語では使わない値は無い。順番の入れ替えは可
    const bad = Object.entries(EN).filter(([ja, en]) => slots(ja).join() !== slots(en).join())
    expect(bad).toEqual([])
  })
})
