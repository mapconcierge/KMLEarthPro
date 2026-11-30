/**
 * 開発時（DEV）だけ、E2E が各エンジンの内部状態を読むための窓口を `window.__kmlEarthPro.debug` に登録する。
 * 本番ビルドでは何もしない（import.meta.env.DEV が false になり、取り除かれる）
 */
export function registerDebug(name: string, read: () => unknown): void {
  if (!import.meta.env.DEV) return
  const g = globalThis as unknown as { __kmlEarthPro?: { debug?: Record<string, () => unknown> } }
  g.__kmlEarthPro ??= {}
  ;(g.__kmlEarthPro.debug ??= {})[name] = read
}
