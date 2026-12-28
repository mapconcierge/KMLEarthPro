// マイクの録音。録った音は WAV にして渡す（MediaRecorder の形式はブラウザごとに違い、再生できない組み合わせがあるため）

import { useEffect, useRef, useState } from 'react'
import { encodeWav } from '../kml/wav'
import { t } from '../i18n'

/** 変換後の標本化周波数（声の録音に足りる大きさ。モノラルで約 2.6 MB/分） */
const RATE = 22050
/** 録音の上限（秒） */
const MAX_SECONDS = 600

export type RecorderState = 'idle' | 'starting' | 'recording' | 'converting'

async function toWav(blob: Blob): Promise<Uint8Array> {
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * RATE), RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    return encodeWav((await offline.startRendering()).getChannelData(0), RATE)
  } finally {
    void context.close()
  }
}

const fileName = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `recording-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.wav`
}

export function useRecorder() {
  const [state, setState] = useState<RecorderState>('idle')
  const [seconds, setSeconds] = useState(0)
  /** 閉じる・始め直すたびに増やし、古い録音の結果を捨てる */
  const session = useRef(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const supported = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

  const release = (r: MediaRecorder | null) => {
    window.clearInterval(timer.current)
    r?.stream.getTracks().forEach((t) => t.stop())
  }

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }

  const start = async (done: (file: File) => void) => {
    const id = ++session.current
    setState('starting')
    setSeconds(0)
    const fail = (message: string) => {
      setState('idle')
      window.alert(message)
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      if (id === session.current) fail(t('マイクを使えません（ブラウザの設定で、このサイトのマイクを許可してください）'))
      return
    }
    if (id !== session.current) return stream.getTracks().forEach((t) => t.stop())
    const r = new MediaRecorder(stream)
    const chunks: Blob[] = []
    r.ondataavailable = (e) => chunks.push(e.data)
    r.onstop = () => {
      release(r)
      if (id !== session.current) return
      setState('converting')
      void toWav(new Blob(chunks, { type: r.mimeType })).then(
        (bytes) => {
          if (id !== session.current) return
          done(new File([bytes as BlobPart], fileName(new Date()), { type: 'audio/wav' }))
          setState('idle')
        },
        () => id === session.current && fail(t('録音できませんでした')),
      )
    }
    recorder.current = r
    r.start()
    setState('recording')
    const began = Date.now()
    timer.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000)
      setSeconds(s)
      if (s >= MAX_SECONDS) stop()
    }, 250)
  }

  // 閉じたら、録音を捨ててマイクを放す
  useEffect(
    () => () => {
      session.current++
      release(recorder.current)
    },
    [],
  )

  return { state, seconds, supported, start, stop }
}
