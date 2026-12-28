import { useEffect, useMemo, useState } from 'react'
import { glyphHref, parseGlyphHref, type GlyphSet, type GlyphViewBox } from '../kml/glyph-icon'
import { t } from '../i18n'

interface Props {
  set: GlyphSet
  /** いまのアイコンの画像（そのセットのアイコンなら、選択状態にし、カテゴリも合わせる） */
  href: string
  disabled: boolean
  onPick: (href: string) => void
}

interface Loaded {
  /** [名前, パスデータ, グループ, viewBox（アイコンごとに違う。幅, 高さ）] */
  icons: [string, string[], string[], [number, number]][]
}

const ALL = ''

/** セットのデータを、開いたときに読み込む（動的 import。メインのバンドルを太らせない） */
async function load(set: GlyphSet): Promise<Loaded> {
  if (set === 'maki') {
    const m = await import('../kml/glyph-icons/maki.data')
    return { icons: m.ICONS.map(([n, d, vb]) => [n, d, [], vb ?? [m.VIEW_BOX, m.VIEW_BOX]]) }
  }
  const t = await import('../kml/glyph-icons/temaki.data')
  return { icons: t.ICONS.map(([n, d, g, vb]) => [n, d, g, vb ?? [t.VIEW_BOX, t.VIEW_BOX]]) }
}

/**
 * 記号アイコンセット（Maki・Temaki。どちらも CC0-1.0）の一覧。カテゴリ（Temaki はグループ）・名前での絞り込み・一覧。
 * 選ぶと、白い円＋グリフの画像（Canvas で描く data: URI）が、アイコンになる
 */
export default function GlyphIconPicker({ set, href, disabled, onPick }: Props) {
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState(false)
  const [category, setCategory] = useState(ALL)
  const [filter, setFilter] = useState('')
  const current = parseGlyphHref(href)
  const selected = current?.set === set ? current.name : undefined

  useEffect(() => {
    let alive = true
    setData(null)
    setError(false)
    setFilter('')
    load(set).then(
      (d) => alive && setData(d),
      () => alive && setError(true),
    )
    return () => {
      alive = false
    }
  }, [set])

  // 選択中のアイコンのカテゴリへ合わせる（プロパティを開き直したとき）
  useEffect(() => {
    if (!data || !selected) return
    const g = data.icons.find(([n]) => n === selected)?.[2][0]
    if (g) setCategory(g)
  }, [data, selected])

  const groups = useMemo(() => {
    const count = new Map<string, number>()
    for (const [, , gs] of data?.icons ?? []) for (const g of gs) count.set(g, (count.get(g) ?? 0) + 1)
    return [...count].sort(([a], [b]) => a.localeCompare(b))
  }, [data])

  if (error) return <p className="pm-note">{t('アイコンの一覧を読み込めませんでした')}</p>
  if (!data) return <p className="pm-note">{t('読み込み中…')}</p>

  const q = filter.trim().toLowerCase()
  const shown = data.icons.filter(([n, , gs]) => (category === ALL || gs.includes(category)) && (!q || n.toLowerCase().includes(q)))
  return (
    <div className="pm-google">
      <div className="pm-google-head">
        <select aria-label={t('アイコンのカテゴリ')} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value={ALL}>{t('すべて（{0}）', data.icons.length)}</option>
          {groups.map(([g, n]) => (
            <option key={g} value={g}>
              {t('{0}（{1}）', g, n)}
            </option>
          ))}
        </select>
        <input aria-label={t('アイコンを名前で絞り込む')} placeholder={t('名前で絞り込み')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="pm-icons pm-google-grid" role="listbox" aria-label={t('{0} のアイコン', set === 'maki' ? 'maki' : 'temaki')}>
        {shown.map(([name, paths, , vb]) => (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={selected === name}
            aria-label={name}
            title={name}
            className={selected === name ? 'active' : ''}
            disabled={disabled}
            onClick={() => onPick(glyphHref(set, name, paths, vb satisfies GlyphViewBox))}
          >
            <svg viewBox={`0 0 ${vb[0]} ${vb[1]}`} width={22} height={22} fill="currentColor" aria-hidden="true">
              {paths.map((d, i) => (
                <path key={i} d={d} />
              ))}
            </svg>
          </button>
        ))}
      </div>
    </div>
  )
}
