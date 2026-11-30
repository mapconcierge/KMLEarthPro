import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型宣言の無い .mjs
import { assembleAppSw, COEP_TAIL } from '../scripts/build-app-sw.mjs'

const relay = readFileSync(new URL('../src/sw/tile-relay.js', import.meta.url), 'utf-8')
const coi = readFileSync(new URL('../third_party/coi-serviceworker.min.js', import.meta.url), 'utf-8')

describe('app-sw.js の生成（タイル中継 + coi-serviceworker）', () => {
  const out: string = assembleAppSw(relay, coi)

  it('coi-serviceworker の本文を、そのまま（無改造で）含み、その後ろに COEP の設定がある', () => {
    const at = out.indexOf(coi.trimEnd())
    expect(at).toBeGreaterThan(-1)
    expect(out.indexOf('coepCredentialless', at + coi.length)).toBeGreaterThan(-1) // 後ろに COEP の設定
    expect(out.endsWith(`${coi.trimEnd()}\n${COEP_TAIL}`)).toBe(true)
  })
  it('タイル中継が coi より先にある（先に登録した fetch 処理が respondWith するため）', () => {
    expect(out.indexOf("addEventListener('fetch'")).toBeGreaterThan(-1)
    expect(out.indexOf("addEventListener('fetch'")).toBeLessThan(out.indexOf('coepCredentialless'))
    expect(out).toContain(relay.trimEnd())
  })
  it('生成物であることを先頭に書く', () => {
    expect(out.startsWith('// 生成物')).toBe(true)
  })
  it('coi の本体は third_party にあり、MIT のライセンス表記（著作権表示）を残している', () => {
    expect(coi).toContain('coi-serviceworker v0.1.7')
    expect(coi).toContain('MIT')
  })
})
