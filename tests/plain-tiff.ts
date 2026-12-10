/** 座標情報の無い、最小の TIFF（非圧縮・RGB・8 ビット・1 ストリップ。リトルエンディアン）。geotiff の書き出しは、座標情報を自動で付けるため */
export function plainTiff(w: number, h: number, fill = 120): ArrayBuffer {
  const entries: [number, number, number, number][] = [] // tag, type(3 = SHORT, 4 = LONG), count, value
  const dataLen = w * h * 3
  const ifdOffset = 8
  const nEntries = 9
  const bpsOffset = ifdOffset + 2 + nEntries * 12 + 4
  const stripOffset = bpsOffset + 6
  entries.push([256, 3, 1, w], [257, 3, 1, h], [258, 3, 3, bpsOffset], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, stripOffset], [277, 3, 1, 3], [278, 3, 1, h], [279, 4, 1, dataLen])
  const buf = new ArrayBuffer(stripOffset + dataLen)
  const dv = new DataView(buf)
  dv.setUint16(0, 0x4949, true) // II
  dv.setUint16(2, 42, true)
  dv.setUint32(4, ifdOffset, true)
  dv.setUint16(ifdOffset, nEntries, true)
  entries.forEach(([tag, type, count, value], i) => {
    const o = ifdOffset + 2 + i * 12
    dv.setUint16(o, tag, true)
    dv.setUint16(o + 2, type, true)
    dv.setUint32(o + 4, count, true)
    if (type === 3 && count === 1) dv.setUint16(o + 8, value, true)
    else dv.setUint32(o + 8, value, true)
  })
  dv.setUint32(ifdOffset + 2 + nEntries * 12, 0, true) // 次の IFD なし
  for (let i = 0; i < 3; i++) dv.setUint16(bpsOffset + i * 2, 8, true)
  new Uint8Array(buf, stripOffset).fill(fill)
  return buf
}
