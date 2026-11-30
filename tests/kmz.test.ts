// @vitest-environment happy-dom
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { readKmlFile, writeKmz, zipNameFixes } from '../src/kml/kmz'
import { resolveIconHref } from '../src/kml/style'

// ZIP のファイル名の符号化（OSM_GroundImageOverlay.kmz の `files/地図.png` が MapLibre で描けなかった原因）

const KML = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name></Document></kml>'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const u8 = (s: string) => new TextEncoder().encode(s)

/**
 * 名前が ASCII のプレースホルダーの KMZ を作り、その名前のバイト列を differing で差し替え、
 * ファイル名の UTF-8 フラグ（bit 11）を落とす。Google Earth Pro などが作る「フラグ無しの非 ASCII 名」を再現する
 */
function zipWithRawName(placeholder: string, raw: number[], flagged = false): Uint8Array {
  const buf = zipSync({ 'doc.kml': [u8(KML), { level: 0 }], [`files/${placeholder}.png`]: [PNG, { level: 0 }] })
  const needle = u8(`files/${placeholder}.png`)
  const replacement = [...u8('files/'), ...raw, ...u8('.png')]
  expect(replacement.length).toBe(needle.length)
  for (let i = 0; i + needle.length <= buf.length; i++) {
    if (needle.every((b, j) => buf[i + j] === b)) {
      buf.set(replacement, i)
      i += needle.length - 1
    }
  }
  const v = new DataView(buf.buffer)
  for (let i = 0; i + 46 < buf.length; i++) {
    // ローカルヘッダ（PK\x03\x04: フラグは +6）と中央ディレクトリ（PK\x01\x02: フラグは +8）
    if (v.getUint32(i, true) === 0x04034b50 && buf[i + 30] === 'f'.charCodeAt(0)) v.setUint16(i + 6, flagged ? 0x800 : 0, true)
    if (v.getUint32(i, true) === 0x02014b50 && buf[i + 46] === 'f'.charCodeAt(0)) v.setUint16(i + 8, flagged ? 0x800 : 0, true)
  }
  return buf
}

const UTF8_地図 = [0xe5, 0x9c, 0xb0, 0xe5, 0x9b, 0xb3]
const SJIS_地図 = [0x92, 0x6e, 0x90, 0x7d]
const kmzFile = (b: Uint8Array) => new File([b as BlobPart], 'a.kmz')

describe('KMZ のファイル名の符号化', () => {
  it('UTF-8 のバイト列でフラグ（bit 11）が無い名前を、UTF-8 として読む（Google Earth Pro の KMZ）', async () => {
    const r = await readKmlFile(kmzFile(zipWithRawName('XXXXXX', UTF8_地図)))
    expect(Object.keys(r.files)).toEqual(['files/地図.png'])
    expect(Object.keys(r.resources)).toEqual(['files/地図.png'])
    // KML の href（files/地図.png）で画像を引ける
    expect(resolveIconHref('files/地図.png', r.resources)).toBe(r.resources['files/地図.png'])
  })
  it('Shift_JIS の名前（日本語 Windows の標準）も読む', async () => {
    const r = await readKmlFile(kmzFile(zipWithRawName('XXXX', SJIS_地図)))
    expect(Object.keys(r.files)).toEqual(['files/地図.png'])
  })
  it('フラグが立っている UTF-8 の名前は、そのまま（誤って直さない）', async () => {
    const r = await readKmlFile(kmzFile(zipWithRawName('XXXXXX', UTF8_地図, true)))
    expect(Object.keys(r.files)).toEqual(['files/地図.png'])
    expect(zipNameFixes(zipWithRawName('XXXXXX', UTF8_地図, true)).size).toBe(0)
  })
  it('ASCII の名前は触らない。UTF-8 でも Shift_JIS でもない並びは、元の読みのまま', async () => {
    const plain = await readKmlFile(kmzFile(zipSync({ 'doc.kml': u8(KML), 'files/a.png': PNG })))
    expect(Object.keys(plain.files)).toEqual(['files/a.png'])
    // 0xff 0xff は UTF-8 としても Shift_JIS としても不正
    expect(zipNameFixes(zipWithRawName('XXXX', [0xff, 0xff, 0x41, 0x42])).size).toBe(0)
  })
  it('読んで保存し直しても、名前が化けない（UTF-8 のフラグ付きで書き戻す）', async () => {
    const r = await readKmlFile(kmzFile(zipWithRawName('XXXXXX', UTF8_地図)))
    const saved = writeKmz(r.kml, r.files)
    const again = await readKmlFile(kmzFile(saved))
    expect(Object.keys(again.files)).toEqual(['files/地図.png'])
    expect(zipNameFixes(saved).size).toBe(0) // フラグが立っており、直す必要が無い
  })
  it('壊れた ZIP（中央ディレクトリが読めない）でも落ちない', () => {
    expect(zipNameFixes(new Uint8Array([1, 2, 3])).size).toBe(0)
  })
})

describe('resolveIconHref の名前の照合', () => {
  const res = { 'files/ぱ.png': 'blob:x/nfc', 'files/100%.png': 'blob:x/pct' }
  it('NFD（濁点・半濁点の分解）で保存された名前でも、NFC の href で引ける', () => {
    const nfd = { ['files/ぱ.png']: 'blob:x/nfd' } // は + 半濁点
    expect(resolveIconHref('files/ぱ.png', nfd)).toBe('blob:x/nfd')
    expect(resolveIconHref('files/ぱ.png', res)).toBe('blob:x/nfc')
  })
  it('不正な % 列でも例外にならず、そのままのパスで引く', () => {
    expect(resolveIconHref('files/100%.png', res)).toBe('blob:x/pct')
    expect(resolveIconHref('files/none.png', res)).toBeUndefined()
  })
})
