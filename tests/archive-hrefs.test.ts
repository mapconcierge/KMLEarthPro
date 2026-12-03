// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { inlineResourceHrefs, rebaseArchiveHrefs } from '../src/kml/archive-hrefs'
import { sniffImageMime } from '../src/kml/kmz'
import { resolveIconHref } from '../src/kml/style'

const kml = (href: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><GroundOverlay><Icon><href>${href}</href></Icon></GroundOverlay></kml>`
const hrefOf = (xml: string | null) => /<href>([^<]*)<\/href>/.exec(xml ?? '')?.[1]

describe('rebaseArchiveHrefs', () => {
  it('.. を含む相対パスを、アーカイブのルートからのパスへ直す（MapTiler）', () => {
    expect(hrefOf(rebaseArchiveHrefs(kml('../../0/0/0'), '0/0'))).toBe('0/0/0')
    expect(hrefOf(rebaseArchiveHrefs(kml('../../1/0/1'), '3/2'))).toBe('1/0/1')
  })
  it('ルート直下の KML の files/… は、そのまま（変更なしは null）', () => {
    expect(rebaseArchiveHrefs(kml('files/a.png'), '')).toBeNull()
    expect(hrefOf(rebaseArchiveHrefs(kml('./files/a.png'), ''))).toBe('files/a.png')
  })
  it('サブフォルダの KML の相対パスは、そのフォルダを基準にする', () => {
    expect(hrefOf(rebaseArchiveHrefs(kml('img/a.png'), 'sub'))).toBe('sub/img/a.png')
  })
  it('絶対 URL・data: は変えない', () => {
    expect(rebaseArchiveHrefs(kml('https://example.com/a.png'), 'sub')).toBeNull()
    expect(rebaseArchiveHrefs(kml('data:image/png;base64,AAAA'), 'sub')).toBeNull()
  })
  it('空白・括弧・日本語・% を含む名前でも、resolveIconHref で元のリソースを引ける（往復）', () => {
    const name = 'files/地図 (1)_13_100%.png'
    const resources = { [name]: 'blob:x' }
    const out = rebaseArchiveHrefs(kml('../files/地図 (1)_13_100%.png'), 'sub')
    expect(resolveIconHref(hrefOf(out)!, resources)).toBe('blob:x')
  })
  it('ルートより外へ出るパスは変えない', () => {
    expect(rebaseArchiveHrefs(kml('../../../x.png'), 'a')).toBeNull()
  })
})

describe('inlineResourceHrefs', () => {
  it('同梱リソースにあるものだけ Blob URL にする', () => {
    const out = inlineResourceHrefs(kml('files/a b.png'), { 'files/a b.png': 'blob:abc' })
    expect(hrefOf(out)).toBe('blob:abc')
    expect(inlineResourceHrefs(kml('files/none.png'), { 'files/a.png': 'blob:abc' })).toBeNull()
  })
})

describe('sniffImageMime', () => {
  it('PNG・JPEG・GIF・WebP を判定し、それ以外は undefined', () => {
    expect(sniffImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png')
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffImageMime(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe('image/gif')
    expect(sniffImageMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp')
    expect(sniffImageMime(Uint8Array.from([0x3c, 0x3f, 0x78, 0x6d, 0x6c]))).toBeUndefined() // <?xml
    expect(sniffImageMime(new Uint8Array())).toBeUndefined()
  })
})

describe('folderToKmz', () => {
  const u8 = (s: string) => new TextEncoder().encode(s)
  it('直下の doc.kml をメインにして、残りを同梱ファイルにした KMZ にする（.DS_Store は除く）', async () => {
    const { folderToKmz } = await import('../src/kml/ingest')
    const { readKmlFile } = await import('../src/kml/kmz')
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
    const f = folderToKmz('Kazawa', { 'doc.kml': u8('<kml/>'), '0/0/0.kml': u8('<kml a="1"/>'), '0/0/0': png, '.DS_Store': u8('x'), '1/.DS_Store': u8('x') })!
    expect(f.name).toBe('Kazawa.kmz')
    const r = await readKmlFile(f)
    expect(r.kml).toBe('<kml/>')
    expect(Object.keys(r.files).sort()).toEqual(['0/0/0', '0/0/0.kml'])
    expect(Object.keys(r.resources)).toEqual(['0/0/0']) // 拡張子なしの PNG も、画像として同梱リソースになる
  })
  it('doc.kml が無ければ直下の最初の .kml、直下に .kml が無ければ null', async () => {
    const { folderToKmz } = await import('../src/kml/ingest')
    const { readKmlFile } = await import('../src/kml/kmz')
    expect((await readKmlFile(folderToKmz('a', { 'x.kml': u8('<kml id="x"/>') })!)).kml).toBe('<kml id="x"/>')
    expect(folderToKmz('a', { 'sub/doc.kml': u8('<kml/>') })).toBeNull()
  })
})
