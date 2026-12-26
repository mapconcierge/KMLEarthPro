// 残した断片の名前空間の接頭辞。同じ接頭辞が別の URI を指すと、保存で意味が入れ替わるので、別の接頭辞を割り当てる
import { mapDocumentKeeps } from './schema'
import type { KmlDocument } from './types'
import type { Namespaces } from './xml-extra'

/** uri に使う接頭辞。prefix が別の URI に使われていれば prefix2、prefix3… にする。ns に登録する */
export function claimPrefix(ns: Namespaces, prefix: string, uri: string): string {
  let p = prefix
  for (let k = 2; ns[p] !== undefined && ns[p] !== uri; k++) p = `${prefix}${k}`
  ns[p] = uri
  return p
}

/** doc を base の名前空間と一緒に使えるように、衝突する接頭辞を付け替えた文書 */
export function alignNamespaces(doc: KmlDocument, base: Namespaces | undefined): KmlDocument {
  if (!doc.namespaces) return doc
  const taken: Namespaces = { ...doc.namespaces, ...base }
  const namespaces: Namespaces = {}
  const rename = new Map<string, string>()
  for (const [prefix, uri] of Object.entries(doc.namespaces)) {
    const p = base?.[prefix] !== undefined && base[prefix] !== uri ? claimPrefix(taken, prefix, uri) : prefix
    if (p !== prefix) rename.set(prefix, p)
    namespaces[p] = uri
  }
  if (rename.size === 0) return doc
  const name = (n: string) => {
    const i = n.indexOf(':')
    const to = i > 0 ? rename.get(n.slice(0, i)) : undefined
    return to ? `${to}${n.slice(i)}` : n
  }
  // 断片の中の文字は実体参照にしてあるので、< で始まるのはタグだけ
  const xml = (s: string) =>
    s.replace(/<[^!?][^>]*>/g, (tag) =>
      tag.replace(/^(<\/?)([\w.-]+:[\w.-]+)/, (_, a: string, n: string) => a + name(n)).replace(/(\s)([\w.-]+:[\w.-]+)(=")/g, (_, a: string, n: string, b: string) => a + name(n) + b),
    )
  return { ...mapDocumentKeeps(doc, { raw: (r) => ({ ...r, n: name(r.n), xml: xml(r.xml) }), attr: name }), namespaces }
}
