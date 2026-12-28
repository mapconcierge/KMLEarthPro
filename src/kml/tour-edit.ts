// ツアー（gx:Tour）の編集: Playlist の XML 断片（保存のために keep に残しているもの）を読み、書き戻す。
// 各項目は元の要素の XML を持ち、変えた子要素だけを書き換える（触らない項目、未知の要素、属性はそのまま）
import { isSeaFloor } from './altitude-mode'
import { parseFragment } from './feature-data'
import { parsePlaylist, parseView } from './parse'
import type { AbstractView, Tour } from './types'
import { GX, writeXml, type Namespaces, type RawXml } from './xml-extra'
import { t } from '../i18n'

const KML_NS = 'http://www.opengis.net/kml/2.2'

export type FlyToMode = 'bounce' | 'smooth'

export type EntryValue =
  | { type: 'flyTo'; duration: number; mode: FlyToMode; view?: AbstractView }
  | { type: 'wait'; duration: number }
  | { type: 'pause' }
  | { type: 'sound'; href: string; delayedStart: number }
  | { type: 'update'; duration: number; delayedStart: number; targetHref: string; changes: string }
  | { type: 'other'; name: string }

export interface TourEntry {
  /** 一覧で項目を見分ける番号（保存はしない） */
  key: number
  /** 元の要素の XML。新しい項目は、中身の無い要素 */
  xml: string
  value: EntryValue
}

let seq = 0

const TAGS = { flyTo: 'FlyTo', wait: 'Wait', pause: 'TourControl', sound: 'SoundCue', update: 'AnimatedUpdate' } as const
const childOf = (el: Element, name: string) => Array.from(el.children).find((c) => c.localName === name)
const textOf = (el: Element, name: string) => childOf(el, name)?.textContent?.trim() ?? ''
const numberOf = (el: Element, name: string, fallback = 0) => {
  const t = textOf(el, name)
  return t && Number.isFinite(Number(t)) ? Number(t) : fallback
}

/** <Update> の targetHref 以外の中身（Create・Delete・Change）を、XML の文字にする */
function changesOf(update: Element | undefined, ns: Namespaces): string {
  return update
    ? Array.from(update.children)
        .filter((c) => c.localName !== 'targetHref')
        .map((c) => writeXml(c, ns))
        .join('\n')
    : ''
}

function read(el: Element, ns: Namespaces): EntryValue {
  const duration = Math.max(numberOf(el, 'duration'), 0)
  const delayedStart = Math.max(numberOf(el, 'delayedStart'), 0)
  switch (el.localName) {
    case 'FlyTo':
      return { type: 'flyTo', duration, mode: textOf(el, 'flyToMode') === 'smooth' ? 'smooth' : 'bounce', view: parseView(childOf(el, 'LookAt') ?? childOf(el, 'Camera')) }
    case 'Wait':
      return { type: 'wait', duration }
    case 'TourControl':
      return { type: 'pause' }
    case 'SoundCue':
      return { type: 'sound', href: textOf(el, 'href'), delayedStart }
    case 'AnimatedUpdate': {
      const update = childOf(el, 'Update')
      return { type: 'update', duration, delayedStart, targetHref: update ? textOf(update, 'targetHref') : '', changes: changesOf(update, { ...ns }) }
    }
    default:
      return { type: 'other', name: el.nodeName }
  }
}

const playlistRaw = (tour: Tour): RawXml | undefined => tour.keep?.x?.find((x) => x.n === 'gx:Playlist' || x.n === 'Playlist')

/** ツアーの Playlist の項目（文書の順） */
export function readPlaylist(tour: Tour, ns: Namespaces | undefined): TourEntry[] {
  const raw = playlistRaw(tour)
  const el = raw && parseFragment(raw, ns)
  if (!el) return []
  const scratch = { ...ns }
  return Array.from(el.children).map((c) => ({ key: ++seq, xml: writeXml(c, scratch), value: read(c, scratch) }))
}

/** 追加する項目。tag（gx:Tour か、KML 2.3 の Tour）に合わせた、中身の無い要素から作る */
export function newEntry(value: Exclude<EntryValue, { type: 'other' }>, tag: Tour['tag']): TourEntry {
  const prefix = tag === 'gx:Tour' ? 'gx:' : ''
  const name = `${prefix}${TAGS[value.type]}`
  const body = value.type === 'pause' ? `<${prefix}playMode>pause</${prefix}playMode>` : ''
  return { key: ++seq, xml: body ? `<${name}>${body}</${name}>` : `<${name}/>`, value }
}

/** 子要素の順序（gx の仕様の順。KML 2.3 の XSD は順序を問わない） */
const ORDER = ['duration', 'flyToMode', 'LookAt', 'Camera', 'href', 'Update', 'delayedStart', 'playMode']
const VIEW_ORDER = ['TimeStamp', 'TimeSpan', 'ViewerOptions', 'horizFov', 'longitude', 'latitude', 'altitude', 'heading', 'tilt', 'roll', 'range', 'altitudeMode']

/** parent の子に、order の順の位置で要素を足す */
function insert(parent: Element, child: Element, order: string[]) {
  const at = order.indexOf(child.localName)
  parent.insertBefore(child, Array.from(parent.children).find((c) => order.indexOf(c.localName) > at) ?? null)
  return child
}

/** 子要素の文字を書く（無ければ、順序の位置に作る）。gx は、gx の名前空間の要素にする */
function setText(parent: Element, name: string, value: string, gx: boolean, order = ORDER) {
  const found = childOf(parent, name) ?? insert(parent, parent.ownerDocument.createElementNS(gx ? GX : KML_NS, gx ? `gx:${name}` : name), order)
  found.textContent = value
}

function writeViewValues(el: Element, view: AbstractView, before: AbstractView | undefined) {
  const names = ['longitude', 'latitude', 'altitude', 'heading', 'tilt', view.kind === 'LookAt' ? 'range' : 'roll'] as const
  for (const name of names) {
    const value = (view as unknown as Record<string, number>)[name]
    if (before && (before as unknown as Record<string, number>)[name] === value) continue
    setText(el, name, String(value), false, VIEW_ORDER)
  }
  if (before?.altitudeMode === view.altitudeMode) return
  for (const c of Array.from(el.children)) if (c.localName === 'altitudeMode') c.remove()
  setText(el, 'altitudeMode', view.altitudeMode, isSeaFloor(view.altitudeMode), VIEW_ORDER)
}

function writeView(item: Element, view: AbstractView | undefined) {
  const old = childOf(item, 'LookAt') ?? childOf(item, 'Camera')
  if (old && view && old.localName === view.kind) return writeViewValues(old, view, parseView(old))
  old?.remove()
  if (view) writeViewValues(insert(item, item.ownerDocument.createElementNS(KML_NS, view.kind), ORDER), view, undefined)
}

/**
 * <Update> の中身の確認。問題があれば、その説明。
 * changes は Create・Delete・Change の並び
 */
export function checkChanges(changes: string, ns: Namespaces | undefined): string | null {
  const el = parseFragment({ n: 'Update', xml: `<Update>${changes}</Update>` }, ns)
  if (!el) return t('XML の構文が正しくありません')
  const bad = Array.from(el.children).find((c) => !['Create', 'Delete', 'Change'].includes(c.localName))
  if (bad) return t('<{0}> は書けません（Change・Create・Delete だけ）', bad.nodeName)
  if (Array.from(el.childNodes).some((c) => c.nodeType === 3 && c.textContent?.trim())) return t('要素の外に文字があります')
  return null
}

/** 1 つの項目の XML。値が変わった子要素だけを書き換える */
function writeEntry(entry: TourEntry, ns: Namespaces): string {
  const el = parseFragment({ n: '', xml: entry.xml }, ns)
  if (!el) return entry.xml
  const value = entry.value
  const before = read(el, ns)
  if (value.type === 'other' || JSON.stringify(value) === JSON.stringify(before)) return entry.xml
  const gx = el.namespaceURI === GX
  const changed = <K extends string>(name: K) => (value as Record<K, unknown>)[name] !== (before as Record<K, unknown>)[name]
  // 中身の無い新しい要素には、値が既定と同じでも書く
  const fresh = !el.children.length
  if ('duration' in value && (changed('duration') || fresh)) setText(el, 'duration', String(value.duration), gx)
  if (value.type === 'flyTo') {
    if (changed('mode') || fresh) setText(el, 'flyToMode', value.mode, gx)
    if (JSON.stringify(value.view) !== JSON.stringify(before.type === 'flyTo' ? before.view : undefined)) writeView(el, value.view)
  }
  if (value.type === 'sound' && changed('href')) setText(el, 'href', value.href, false)
  if (value.type === 'update' && (changed('targetHref') || changed('changes'))) {
    const update = childOf(el, 'Update') ?? insert(el, el.ownerDocument.createElementNS(KML_NS, 'Update'), ORDER)
    const next = parseFragment({ n: 'Update', xml: `<Update><targetHref/>${value.changes}</Update>` }, ns)
    if (next) {
      next.firstElementChild!.textContent = value.targetHref
      update.replaceChildren(...Array.from(next.children).map((c) => el.ownerDocument.importNode(c, true)))
    }
  }
  if ((value.type === 'sound' || value.type === 'update') && changed('delayedStart')) setText(el, 'delayedStart', String(value.delayedStart), gx)
  return writeXml(el, ns)
}

const same = (a: TourEntry[], b: TourEntry[]) => a.length === b.length && a.every((e, i) => e.xml === b[i].xml && JSON.stringify(e.value) === JSON.stringify(b[i].value))

/**
 * 編集した項目を、ツアーへ書く。ns は、書き出しで使う接頭辞を記録する（呼ぶ側の文書の名前空間の写し）。
 * 項目を変えていなければ、Playlist の断片はそのまま
 */
export function writePlaylist(tour: Tour, entries: TourEntry[], ns: Namespaces): Tour {
  const gx = tour.tag === 'gx:Tour'
  if (gx) ns.gx ??= GX
  const raw = playlistRaw(tour)
  if (raw && same(entries, readPlaylist(tour, ns))) return tour
  const tag = gx ? 'gx:Playlist' : 'Playlist'
  const playlist = parseFragment(raw ?? { n: tag, xml: `<${tag}/>` }, ns)
  if (!playlist) return tour
  const items = entries.flatMap((e) => {
    const el = parseFragment({ n: '', xml: writeEntry(e, ns) }, ns)
    return el ? [playlist.ownerDocument.importNode(el, true)] : []
  })
  playlist.replaceChildren(...items)
  const next = { n: tag, xml: writeXml(playlist, ns) }
  const rest = tour.keep?.x?.filter((x) => x !== raw) ?? []
  return { ...tour, items: parsePlaylist(playlist, []), keep: { ...tour.keep, x: [...rest, next] } }
}
