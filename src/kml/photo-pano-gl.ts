import { buildPanoMesh, viewBasis, type FullVolume } from './photo-geometry'

/**
 * 全周写真（球・円筒）を、WebGL で、視点（原点）から見回す。three.js は使わない（小さな 1 つのメッシュと 1 枚のテクスチャだけ）。
 * 視点の基底（右・上・前）で、各頂点の方向を視点座標へ、透視投影（縦の視野 fovY）する。ブラウザ専用
 */
const VS = `#version 300 es
in vec3 aPos;
in vec2 aUv;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform vec2 uTan; // tan(fovX / 2), tan(fovY / 2)
out vec2 vUv;
void main() {
  float x = dot(aPos, uRight);
  float y = dot(aPos, uUp);
  float d = dot(aPos, uFwd); // 前方への距離（正が前）
  vUv = aUv;
  // z = 0・w = d: 後ろ（d < 0）の頂点は、クリップされる
  gl_Position = vec4(x / uTan.x, y / uTan.y, 0.0, d);
}`
const FS = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vUv);
  outColor = vec4(c.rgb, c.a * uOpacity);
}`

export class PanoRenderer {
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram
  private vao: WebGLVertexArrayObject
  private tex: WebGLTexture
  private count: number
  private u: Record<string, WebGLUniformLocation | null> = {}
  /** 見回しの向き（度）と、縦の視野（度）。変えたら render() を呼ぶ */
  yaw = 0
  pitch = 0
  fovY = 70
  private disposed = false

  /** WebGL2 が使えない・テクスチャが作れないときは Error */
  constructor(
    private canvas: HTMLCanvasElement,
    image: TexImageSource & { width: number; height: number },
    shape: 'sphere' | 'cylinder',
    volume: FullVolume,
  ) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('この環境では WebGL2 が使えないため、全周写真を表示できません')
    this.gl = gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`シェーダーのコンパイルに失敗: ${gl.getShaderInfoLog(s)}`)
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`シェーダーのリンクに失敗: ${gl.getProgramInfoLog(prog)}`)
    this.prog = prog
    for (const n of ['uRight', 'uUp', 'uFwd', 'uTan', 'uTex', 'uOpacity']) this.u[n] = gl.getUniformLocation(prog, n)

    const mesh = buildPanoMesh(shape, volume)
    this.count = mesh.indices.length
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    const buf = (data: ArrayBufferView, target: number) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(target, b)
      gl.bufferData(target, data, gl.STATIC_DRAW)
    }
    buf(mesh.positions, gl.ARRAY_BUFFER)
    const aPos = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0)
    buf(mesh.uvs, gl.ARRAY_BUFFER)
    const aUv = gl.getAttribLocation(prog, 'aUv')
    gl.enableVertexAttribArray(aUv)
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0)
    buf(mesh.indices, gl.ELEMENT_ARRAY_BUFFER)

    this.tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false) // 画像の最初の行（上）が v = 0
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  /** GPU が扱えるテクスチャの最大の一辺（px） */
  static maxTextureSize(): number {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2')
    return gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 0
  }

  /** キャンバスの大きさ（CSS px × devicePixelRatio）に合わせて描き直す */
  render(): void {
    if (this.disposed) return
    const { gl, canvas } = this
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0.04, 0.04, 0.07, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.useProgram(this.prog)
    const { right, up, forward } = viewBasis(this.yaw, this.pitch)
    const tanY = Math.tan((this.fovY * Math.PI) / 360)
    gl.uniform3fv(this.u.uRight, right)
    gl.uniform3fv(this.u.uUp, up)
    gl.uniform3fv(this.u.uFwd, forward)
    gl.uniform2f(this.u.uTan, tanY * (w / h), tanY)
    gl.uniform1f(this.u.uOpacity, 1)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.uniform1i(this.u.uTex, 0)
    gl.bindVertexArray(this.vao)
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
  }

  dispose(): void {
    this.disposed = true
    const { gl } = this
    gl.deleteTexture(this.tex)
    gl.deleteVertexArray(this.vao)
    gl.deleteProgram(this.prog)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

/** 画像を、GPU のテクスチャの上限に収まるように縮小する（収まっていれば、そのまま）。元の画像が CORS で汚染されていると、テクスチャにできない */
export function fitTexture(img: HTMLImageElement, maxSize: number): TexImageSource & { width: number; height: number } {
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (maxSize <= 0 || (w <= maxSize && h <= maxSize)) return img
  const k = maxSize / Math.max(w, h)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.floor(w * k))
  c.height = Math.max(1, Math.floor(h * k))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c
}
