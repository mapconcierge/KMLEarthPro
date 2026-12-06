import { useEffect, useState } from 'react'
import { tintIcon, needsTint } from '../adapters/icon-tint'
import { loadIconSize, type IconSize } from '../kml/icon'

/** アイコンの画像を、IconStyle の color（乗算）・不透明度つきで出す（着色済みの画像は、非同期に作る。作れない間・失敗したら元の画像） */
export function useTintedHref(href: string, hex: string, opacity: number): string {
  const [src, setSrc] = useState(href)
  useEffect(() => {
    let alive = true
    setSrc(href)
    if (needsTint(hex, opacity)) void tintIcon(href, hex, opacity).then((t) => alive && t && setSrc(t))
    return () => {
      alive = false
    }
  }, [href, hex, opacity])
  return src
}

/** アイコン画像の自然サイズ（分かるまで null） */
export function useIconSize(href: string): IconSize | null {
  const [size, setSize] = useState<IconSize | null>(null)
  useEffect(() => {
    let alive = true
    setSize(null)
    void loadIconSize(href).then((s) => alive && setSize(s))
    return () => {
      alive = false
    }
  }, [href])
  return size
}

interface Props {
  href: string
  hex: string
  opacity: number
  /** 表示する幅（px）。縦は縦横比のまま */
  width: number
  className?: string
}

export default function TintedIcon({ href, hex, opacity, width, className }: Props) {
  const src = useTintedHref(href, hex, opacity)
  return <img className={className} src={src} alt="" width={width} draggable={false} />
}
