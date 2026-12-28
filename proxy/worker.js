// KML Earth Pro の中継サーバー（Cloudflare Workers）。CORS を許可していないサーバーや、http だけのサーバーの
// KML・画像を、アプリから読めるようにする。だれでも使える中継にならないように、呼び出し元と中身の種類を絞る

const DEFAULT_ORIGINS = 'https://mapconcierge.github.io'
const MAX_BYTES = 50 * 1024 * 1024
const MAX_REDIRECTS = 5
/** 中継する Content-Type（web ページやスクリプトは中継しない） */
const ALLOWED_TYPES = /^(application\/(vnd\.google-earth\.[\w+.-]+|xml|zip|x-zip-compressed|octet-stream)|text\/(xml|plain)|image\/|audio\/|model\/)/i

/** 内部のネットワークを指す名前・アドレスは中継しない */
function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/\.$/, '')
  if (h === 'localhost' || /\.(localhost|local|internal|home\.arpa)$/.test(h)) return true
  if (h.startsWith('[')) return true // IPv6 の直接指定は使わせない
  if (!h.includes('.')) return true
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)
  if (!ip) return false
  const [a, b] = [Number(ip[1]), Number(ip[2])]
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

function checkTarget(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || isPrivateHost(url.hostname)) return null
  return url
}

/** 呼び出し元（Origin か Referer）が、許可したものか */
function callerOrigin(request, env) {
  const allowed = (env?.ALLOWED_ORIGINS ?? DEFAULT_ORIGINS).split(',').map((s) => s.trim())
  let origin = request.headers.get('origin')
  if (!origin) {
    try {
      origin = new URL(request.headers.get('referer')).origin
    } catch {
      return null
    }
  }
  return allowed.includes(origin) ? origin : null
}

/** 上限を超えたら打ち切る */
function limited(body) {
  let size = 0
  return body?.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        size += chunk.byteLength
        if (size > MAX_BYTES) controller.error(new Error('too large'))
        else controller.enqueue(chunk)
      },
    }),
  )
}

export default {
  async fetch(request, env) {
    const origin = callerOrigin(request, env)
    if (!origin) return new Response('Forbidden origin', { status: 403 })
    const cors = { 'access-control-allow-origin': origin, vary: 'origin' }
    const fail = (status, message) => new Response(message, { status, headers: cors })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, HEAD' } })
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Method not allowed')

    let url = checkTarget(new URL(request.url).searchParams.get('url'))
    if (!url) return fail(400, 'Bad url')
    let upstream
    for (let i = 0; ; i++) {
      // クッキーや認証は送らない。転送先も、そのつど調べる
      upstream = await fetch(url.href, { method: request.method, redirect: 'manual', headers: { 'user-agent': 'KMLEarthPro-relay', accept: '*/*' } })
      const location = upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location')
      if (!location) break
      if (i >= MAX_REDIRECTS) return fail(508, 'Too many redirects')
      url = checkTarget(new URL(location, url).href)
      if (!url) return fail(400, 'Bad redirect')
    }
    if (!upstream.ok) return fail(upstream.status, `Upstream ${upstream.status}`)
    const type = upstream.headers.get('content-type') ?? 'application/octet-stream'
    if (!ALLOWED_TYPES.test(type)) return fail(415, 'Unsupported content type')
    if (Number(upstream.headers.get('content-length')) > MAX_BYTES) return fail(413, 'Too large')

    const headers = new Headers({
      ...cors,
      'content-type': type,
      // 本番のページは COEP（require-corp）なので、画像などはこれが無いと遮られる
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
    })
    for (const name of ['cache-control', 'expires', 'last-modified', 'etag']) {
      const value = upstream.headers.get(name)
      if (value) headers.set(name, value)
    }
    return new Response(limited(upstream.body), { status: 200, headers })
  },
}
