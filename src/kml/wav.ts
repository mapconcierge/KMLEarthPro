/** モノラルの波形（-1〜1）を、16 bit PCM の WAV にする */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, t: string) => [...t].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  b.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  b.setUint32(16, 16, true)
  b.setUint16(20, 1, true) // PCM
  b.setUint16(22, 1, true) // モノラル
  b.setUint32(24, rate, true)
  b.setUint32(28, rate * 2, true)
  b.setUint16(32, 2, true)
  b.setUint16(34, 16, true)
  text(36, 'data')
  b.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => b.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 0x7fff), true))
  return new Uint8Array(b.buffer)
}
