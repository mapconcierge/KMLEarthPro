// KML の「要素のパス・属性・文字」の集まり。保存で変わってよい書き方の違いは、そろえる
const DEFAULTS: Record<string, string> = { visibility: '1', open: '0', extrude: '0', tessellate: '0', altitudeMode: 'clampToGround', refreshVisibility: '0', flyToView: '0' }

const value = (name: string, raw: string): string => {
  const t = raw.trim()
  if (name === 'coordinates') return t.split(/\s+/).map((c) => c.split(',').map(Number).concat(0).slice(0, 3).join(',')).join(' ')
  if (t !== '' && Number.isFinite(Number(t))) return String(Number(t))
  return t
}

export function elementFacts(xml: string): Map<string, number> {
  const dom = new DOMParser().parseFromString(xml, 'application/xml')
  const out = new Map<string, number>()
  const add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1)
  const walk = (el: Element, path: string) => {
    const name = el.localName === 'Url' ? 'Link' : el.localName
    const here = `${path}/${name}`
    const attrs = Array.from(el.attributes)
      .filter((a) => !a.name.startsWith('xmlns'))
      .map((a) => `@${a.name}=${value(a.name, a.value)}`)
      .sort()
      .join('')
    // XHTML で書いた説明は、文字列（エスケープ）にして保存する。中のタグは、1 つの文字列として比べる
    const mixed = name === 'description' && el.children.length > 0
    const text = mixed ? el.innerHTML.replace(/ xmlns="[^"]*"/g, '') : el.children.length ? '' : (el.textContent ?? '')
    const plain = mixed || name === 'description' ? text.trim() : value(name, text)
    if (DEFAULTS[name] !== plain || el.children.length) add(`${here}${attrs}=${plain}`)
    if (!mixed) for (const c of Array.from(el.children)) walk(c, here)
  }
  walk(dom.documentElement, '')
  return out
}
