// @vitest-environment jsdom
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { commitTourDraft } from '../src/kml/entry-actions'
import { mapRelativeHrefs } from '../src/kml/merge'
import { mimeForResource } from '../src/kml/kmz'
import { parseKml } from '../src/kml/parse'
import { serializeKml } from '../src/kml/serialize'
import { buildTimeline } from '../src/kml/tour'
import { useKmlStore } from '../src/store/kmlStore'
import { useTourDraft } from '../src/store/tourDraftStore'
import { checkChanges, newEntry, readPlaylist, writePlaylist, type TourEntry } from '../src/kml/tour-edit'
import type { KmlDocument, Tour } from '../src/kml/types'
import { encodeWav } from '../src/kml/wav'

const PLAYLIST = `<gx:FlyTo id="f1"><gx:duration>3</gx:duration><gx:flyToMode>smooth</gx:flyToMode><LookAt><gx:TimeStamp><when>2020</when></gx:TimeStamp><longitude>139.00</longitude><latitude>35</latitude><range>500</range></LookAt></gx:FlyTo>
<gx:AnimatedUpdate><gx:duration>9</gx:duration><Update><targetHref/><Change><Placemark targetId="p1"><visibility>0</visibility></Placemark></Change></Update></gx:AnimatedUpdate>
<gx:Wait><gx:duration>1.5</gx:duration></gx:Wait>
<gx:TourControl><gx:playMode>pause</gx:playMode></gx:TourControl>
<gx:SoundCue><href>files/a.mp3</href><gx:delayedStart>2</gx:delayedStart></gx:SoundCue>
<gx:Unknown><gx:x>1</gx:x></gx:Unknown>`
const KML = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
<gx:Tour id="t1"><name>T</name><gx:Playlist>${PLAYLIST}</gx:Playlist></gx:Tour></Document></kml>`

const load = () => {
  const doc = parseKml(KML)
  const tour = doc.root.children[0] as Tour
  return { doc, tour, entries: readPlaylist(tour, doc.namespaces) }
}
/** 編集した項目を書いて、保存して読み直す */
const save = (doc: KmlDocument, tour: Tour, entries: TourEntry[]) => {
  const ns = { ...doc.namespaces }
  const next = writePlaylist(tour, entries, ns)
  const kml = serializeKml({ ...doc, namespaces: ns, root: { ...doc.root, children: [next] } })
  const again = parseKml(kml)
  const t = again.root.children[0] as Tour
  return { kml, tour: t, entries: readPlaylist(t, again.namespaces), next }
}
const dump = (name: string, kml: string) => process.env.DUMP_KML && writeFileSync(`${process.env.DUMP_KML}/${name}.kml`, kml)
const edit = (entries: TourEntry[], i: number, patch: object) => entries.map((e, j) => (j === i ? { ...e, value: { ...e.value, ...patch } as TourEntry['value'] } : e))

describe('readPlaylist', () => {
  it('全部の項目を、値と一緒に読む', () => {
    const { entries } = load()
    expect(entries.map((e) => e.value.type)).toEqual(['flyTo', 'update', 'wait', 'pause', 'sound', 'other'])
    expect(entries[0].value).toMatchObject({ duration: 3, mode: 'smooth', view: { kind: 'LookAt', longitude: 139, range: 500 } })
    expect(entries[4].value).toEqual({ type: 'sound', href: 'files/a.mp3', delayedStart: 2 })
    expect(entries[1].value).toMatchObject({ duration: 9, targetHref: '' })
    expect((entries[1].value as { changes: string }).changes).toContain('targetId="p1"')
  })
})

describe('writePlaylist', () => {
  it('変えていなければ、同じツアーのまま', () => {
    const { tour, entries, doc } = load()
    expect(writePlaylist(tour, entries, { ...doc.namespaces })).toBe(tour)
  })

  it('変えた値だけを書き換える。id・視点の中の未知の要素・未知の項目は残る', () => {
    const { doc, tour, entries } = load()
    const view = (entries[0].value as { view: object }).view
    const out = save(doc, tour, edit(edit(entries, 0, { duration: 7, view: { ...view, latitude: 36 } }), 4, { href: 'https://example.com/b.mp3', delayedStart: 0 }))
    expect(out.kml).toContain('id="f1"')
    expect(out.kml).toContain('<when>2020</when>')
    expect(out.kml).toContain('<longitude>139.00</longitude>')
    expect(out.kml).toContain('<gx:Unknown><gx:x>1</gx:x></gx:Unknown>')
    expect(out.entries[0].value).toMatchObject({ duration: 7, view: { latitude: 36, longitude: 139 } })
    expect(out.entries[4].value).toEqual({ type: 'sound', href: 'https://example.com/b.mp3', delayedStart: 0 })
    expect(out.next.items.map((i) => i.type)).toEqual(['flyTo', 'update', 'wait', 'pause', 'sound'])
    dump('edited', out.kml)
  })

  it('視点の種類と高度の基準を変えられる', () => {
    const { doc, tour, entries } = load()
    const camera = { kind: 'Camera', longitude: 1, latitude: 2, altitude: 3, heading: 4, tilt: 5, roll: 6, altitudeMode: 'relativeToSeaFloor' }
    const out = save(doc, tour, edit(entries, 0, { view: camera }))
    expect(out.kml).not.toContain('<LookAt>')
    expect(out.kml).toContain('<gx:altitudeMode>relativeToSeaFloor</gx:altitudeMode>')
    expect(out.entries[0].value).toMatchObject({ view: camera })
  })

  it('追加・削除・並べ替え', () => {
    const { doc, tour, entries } = load()
    const added = newEntry({ type: 'flyTo', duration: 4, mode: 'bounce', view: { kind: 'LookAt', longitude: 140, latitude: 36, altitude: 10, heading: 20, tilt: 30, range: 900, altitudeMode: 'absolute' } }, tour.tag)
    const sound = newEntry({ type: 'sound', href: 'c.ogg', delayedStart: 1 }, tour.tag)
    const update = newEntry({ type: 'update', duration: 0, delayedStart: 0, targetHref: 'x.kml', changes: '<Delete><Placemark targetId="p2"/></Delete>' }, tour.tag)
    const out = save(doc, tour, [newEntry({ type: 'pause' }, tour.tag), entries[2], added, sound, update, newEntry({ type: 'wait', duration: 2 }, tour.tag)])
    expect(out.entries.map((e) => e.value.type)).toEqual(['pause', 'wait', 'flyTo', 'sound', 'update', 'wait'])
    expect(out.entries[2].value).toEqual(added.value)
    expect(out.entries[3].value).toEqual(sound.value)
    expect(out.entries[4].value).toMatchObject({ targetHref: 'x.kml' })
    expect((out.entries[4].value as { changes: string }).changes).toContain('targetId="p2"')
    expect(out.kml).toContain('<gx:FlyTo><gx:duration>4</gx:duration><gx:flyToMode>bounce</gx:flyToMode><LookAt>')
    expect(out.kml).toContain('<gx:SoundCue><href>c.ogg</href><gx:delayedStart>1</gx:delayedStart></gx:SoundCue>')
    dump('reordered', out.kml)
  })

  it('新しいツアーは、gx の名前空間を宣言して書く。KML 2.3 の Tour は、接頭辞なしのまま', () => {
    const empty = parseKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>')
    for (const tag of ['gx:Tour', 'Tour'] as const) {
      const base: Tour = { kind: 'Tour', tag, name: 'n', visibility: true, open: false, items: [] }
      const out = save(empty, base, [newEntry({ type: 'wait', duration: 2 }, tag), newEntry({ type: 'sound', href: 'a.mp3', delayedStart: 0 }, tag)])
      expect(out.kml).toContain(tag === 'Tour' ? '<Tour><name>n</name><Playlist><Wait><duration>2</duration></Wait>' : '<gx:Playlist><gx:Wait><gx:duration>2</gx:duration></gx:Wait>')
      expect(out.tour.items.map((i) => i.type)).toEqual(['wait', 'sound'])
      dump(tag === 'Tour' ? 'new-kml23' : 'new-gx', out.kml)
    }
  })
})

describe('checkChanges', () => {
  it('Change・Create・Delete 以外や、壊れた XML を受け付けない', () => {
    expect(checkChanges('', {})).toBeNull()
    expect(checkChanges('<Change><Placemark targetId="a"/></Change>', {})).toBeNull()
    expect(checkChanges('<Change>', {})).toContain('構文')
    expect(checkChanges('<Placemark/>', {})).toContain('Placemark')
    expect(checkChanges('abc', {})).toContain('文字')
  })
})

describe('音声', () => {
  it('SoundCue は、時間を進めずに、鳴らし始める時刻を持つ', () => {
    const tl = buildTimeline({ kind: 'camera', v: [0, 0, 0, 0, 0, 0] }, [{ type: 'wait', duration: 2 }, { type: 'sound', href: 'a.mp3', delayedStart: 1 }, { type: 'wait', duration: 3 }])
    expect(tl.sounds).toEqual([{ at: 3, href: 'a.mp3' }])
    expect(tl.duration).toBe(5)
  })

  it('別のレイヤーへ移すと、同梱した音声のパスも付け替える', () => {
    const { doc } = load()
    const moved = mapRelativeHrefs(doc, (h) => `m1/${h}`)
    expect(serializeKml(moved)).toContain('<href>m1/files/a.mp3</href>')
    expect((moved.root.children[0] as Tour).items.find((i) => i.type === 'sound')).toMatchObject({ href: 'm1/files/a.mp3' })
  })

  it('最後の飛行・待ちより後に鳴り始める音声まで、再生を続ける', () => {
    const start = { kind: 'camera' as const, v: [0, 0, 1000, 0, -90, 0] }
    const sound = { type: 'sound' as const, href: 'a.wav', delayedStart: 3 }
    expect(buildTimeline(start, [sound, { type: 'wait', duration: 1 }]).duration).toBe(3)
    expect(buildTimeline(start, [sound]).duration).toBe(3)
    expect(buildTimeline(start, [sound, { type: 'wait', duration: 5 }]).duration).toBe(5)
  })

  it('href を同じ場所の別の書き方にしても、選んだ音声を同梱する', () => {
    const draft = useTourDraft.getState()
    draft.start({ target: { kind: 'panel', folderId: 'pending' }, tag: 'gx:Tour', name: '音声', description: '', entries: [] })
    useTourDraft.getState().patch({
      entries: [newEntry({ type: 'sound', href: './files/a.wav', delayedStart: 0 })],
      files: { 'files/a.wav': new Uint8Array([1]), 'files/unused.wav': new Uint8Array([2]) },
      resources: { 'files/a.wav': 'blob:a', 'files/unused.wav': 'blob:unused' },
    })
    expect(commitTourDraft(useTourDraft.getState().draft!)).toBe(true)
    const entry = useKmlStore.getState().entries.at(-1)!
    expect(Object.keys(entry.files ?? {})).toEqual(['files/a.wav'])
    expect(Object.keys(entry.resources ?? {})).toEqual(['files/a.wav'])
  })

  it('録音は、16 bit モノラルの WAV にする（範囲外の値は切り詰める）', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 22050)
    const v = new DataView(wav.buffer)
    expect(mimeForResource('files/r.wav', wav)).toBe('audio/wav')
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 22050, 16, 8])
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32767, 32767])
  })

  it('KMZ の音声は、同梱リソースとして扱う', () => {
    expect(mimeForResource('files/a.mp3', new Uint8Array())).toBe('audio/mpeg')
  })
})
