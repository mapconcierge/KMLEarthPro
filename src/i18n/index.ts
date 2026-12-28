// 画面の言語（日本語・English）。日本語の原文をキーにして、英語の辞書（en.ts）を引く。
// 値は {0}, {1}… に入る。辞書に無い文言は、原文のまま出る

import { useSettings } from '../store/settingsStore'
import { EN } from './en'

export type Lang = 'ja' | 'en'

export function currentLang(): Lang {
  const setting = useSettings.getState().language
  if (setting !== 'system') return setting
  return typeof navigator !== 'undefined' && /^ja\b/i.test(navigator.language) ? 'ja' : 'en'
}

export function t(ja: string, ...values: (string | number | boolean | null | undefined)[]): string {
  const text = currentLang() === 'en' ? (EN[ja] ?? ja) : ja
  if (!values.length) return text
  return text.replace(/\{(\d+)\}/g, (_, i: string) => {
    const v = values[Number(i)]
    return v === null || v === undefined || typeof v === 'boolean' ? '' : String(v)
  })
}
