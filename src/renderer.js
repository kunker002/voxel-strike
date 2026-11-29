// Zero-dependency Pure WebGL1 Voxel 3D Batch Renderer with Procedural Krunker-Style Texture Atlas

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
attribute vec4 aCol;
attribute float aEmissive;

uniform mat4 uViewProj;
uniform vec3 uCamPos;

varying vec3 vNorm;
varying vec2 vUv;
varying vec4 vCol;
varying float vEmissive;
varying float vDist;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vNorm = aNorm;
  vUv = aUv;
  vCol = aCol;
  vEmissive = aEmissive;
  vDist = length(aPos - uCamPos);
}
`;

const FRAG_SRC = `
precision mediump float;

uniform sampler2D uAtlas;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uUseFog;

varying vec3 vNorm;
varying vec2 vUv;
varying vec4 vCol;
varying float vEmissive;
varying float vDist;

void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  vec3 n = normalize(vNorm);

  // Crisp hemisphere + directional sunlight lighting
  float ndl = max(dot(n, uSunDir), 0.0);
  float skyFill = n.y * 0.5 + 0.5;
  vec3 ambient = mix(vec3(0.46, 0.44, 0.42), vec3(0.76, 0.84, 0.94), skyFill);
  vec3 light = ambient * 0.62 + vec3(1.0, 0.96, 0.88) * (ndl * 0.68);

  // Subtle side-face contrast for crisp voxel edges
  float sideShade = 1.0 - abs(n.x) * 0.08 - abs(n.z) * 0.04;
  vec3 base = tex.rgb * vCol.rgb;
  vec3 lit = mix(base * light * sideShade, base * 1.18, clamp(vEmissive, 0.0, 1.0));

  float fogFactor = uUseFog * clamp((vDist - uFogNear) / max(uFogFar - uFogNear, 1.0), 0.0, 1.0);
  vec3 finalRgb = mix(lit, uFogColor, fogFactor * 0.88);

  gl_FragColor = vec4(finalRgb, vCol.a * tex.a);
}
`;

// Sky gradient backdrop shader (drawn first without depth write)
const SKY_VERT = `
attribute vec2 aPos;
varying vec2 vScreen;
void main() {
  vScreen = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.999, 1.0);
}
`;

const SKY_FRAG = `
precision mediump float;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform float uPitchOffset;
varying vec2 vScreen;
void main() {
  float t = clamp((vScreen.y + uPitchOffset) * 1.25 - 0.15, 0.0, 1.0);
  vec3 col = mix(uSkyHorizon, uSkyTop, pow(t, 0.75));
  gl_FragColor = vec4(col, 1.0);
}
`;

const FLOATS_PER_VERT = 13; // pos(3) + norm(3) + uv(2) + col(4) + emissive(1)
const NUM_TILES = 8;

// Unit cube faces: normal, 4 corners, UVs
const CUBE_FACES = [
  // +Y top
  { n: [0, 1, 0], v: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
  // -Y bottom
  { n: [0, -1, 0], v: [[-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5]] },
  // +X right
  { n: [1, 0, 0], v: [[0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5]] },
  // -X left
  { n: [-1, 0, 0], v: [[-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5]] },
  // +Z front
  { n: [0, 0, 1], v: [[-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5]] },
  // -Z back
  { n: [0, 0, -1], v: [[0.5, 0.5, -0.5], [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5]] },
];

export class VoxelRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' })
      || canvas.getContext('experimental-webgl');
    if (!gl) throw new Error('WebGL not supported');
    this.gl = gl;

    this.program = this._createProgram(VERT_SRC, FRAG_SRC);
    this.skyProgram = this._createProgram(SKY_VERT, SKY_FRAG);

    this.loc = {
      aPos: gl.getAttribLocation(this.program, 'aPos'),
      aNorm: gl.getAttribLocation(this.program, 'aNorm'),
      aUv: gl.getAttribLocation(this.program, 'aUv'),
      aCol: gl.getAttribLocation(this.program, 'aCol'),
      aEmissive: gl.getAttribLocation(this.program, 'aEmissive'),
      uViewProj: gl.getUniformLocation(this.program, 'uViewProj'),
      uCamPos: gl.getUniformLocation(this.program, 'uCamPos'),
      uAtlas: gl.getUniformLocation(this.program, 'uAtlas'),
      uSunDir: gl.getUniformLocation(this.program, 'uSunDir'),
      uFogColor: gl.getUniformLocation(this.program, 'uFogColor'),
      uFogNear: gl.getUniformLocation(this.program, 'uFogNear'),
      uFogFar: gl.getUniformLocation(this.program, 'uFogFar'),
      uUseFog: gl.getUniformLocation(this.program, 'uUseFog'),
    };

    this.skyLoc = {
      aPos: gl.getAttribLocation(this.skyProgram, 'aPos'),
      uSkyTop: gl.getUniformLocation(this.skyProgram, 'uSkyTop'),
      uSkyHorizon: gl.getUniformLocation(this.skyProgram, 'uSkyHorizon'),
      uPitchOffset: gl.getUniformLocation(this.skyProgram, 'uPitchOffset'),
    };

    // Fullscreen sky quad
    this.skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    // Chunked static world buffers (frustum + distance LOD culled for smooth 400m x 400m rendering)
    this.globalStatic = { buf: null, count: 0 };
    this.staticChunks = [];
    this.frustumPlanes = new Float32Array(24); // 6 planes * 4 floats (a,b,c,d)
    this.lastRenderStats = { chunksDrawn: 0, totalChunks: 0, staticVertsDrawn: 0 };

    // Dynamic world buffer (preallocated for zero GC)
    this.maxDynVerts = 48000;
    this.dynData = new Float32Array(this.maxDynVerts * FLOATS_PER_VERT);
    this.dynVertCount = 0;
    this.dynBuf = gl.createBuffer();

    // Transparent/Additive dynamic buffer (tracers, rotors, shields, smoke)
    this.maxAlphaVerts = 18000;
    this.alphaData = new Float32Array(this.maxAlphaVerts * FLOATS_PER_VERT);
    this.alphaVertCount = 0;
    this.alphaBuf = gl.createBuffer();

    // Viewmodel buffer
    this.maxVmVerts = 6000;
    this.vmData = new Float32Array(this.maxVmVerts * FLOATS_PER_VERT);
    this.vmVertCount = 0;
    this.vmBuf = gl.createBuffer();

    this.atlasTex = this._buildProceduralAtlas();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  _compile(type, src) {
    const gl = this.gl;
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  }

  _createProgram(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, this._compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this._compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p));
    }
    return p;
  }

  // Procedural crisp pixel-art Krunker-style texture atlas (8 tiles x 64px)
  _buildProceduralAtlas() {
    const S = 64;
    const c = document.createElement('canvas');
    c.width = S * NUM_TILES;
    c.height = S;
    const ctx = c.getContext('2d');

    const noise = (ox, alpha = 0.08, step = 4) => {
      for (let y = 0; y < S; y += step) {
        for (let x = 0; x < S; x += step) {
          const v = Math.random() > 0.5 ? 255 : 0;
          ctx.fillStyle = `rgba(${v},${v},${v},${Math.random() * alpha})`;
          ctx.fillRect(ox + x, y, step, step);
        }
      }
    };

    // 0: SOLID (clean crisp white with ultra-subtle border bevel)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(0,0,0,0.06)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);

    // 1: CONCRETE
    let ox = S * 1;
    ctx.fillStyle = '#efefef';
    ctx.fillRect(ox, 0, S, S);
    noise(ox, 0.1, 4);
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, S - 2, S - 2);
    ctx.beginPath();
    ctx.moveTo(ox, S / 2); ctx.lineTo(ox + S, S / 2);
    ctx.stroke();
    // Rivet dots
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    [[8, 8], [56, 8], [8, 40], [56, 40]].forEach(([rx, ry]) => ctx.fillRect(ox + rx, ry, 3, 3));

    // 2: SANDSTONE BRICK
    ox = S * 2;
    ctx.fillStyle = '#f5f2eb';
    ctx.fillRect(ox, 0, S, S);
    noise(ox, 0.09, 4);
    ctx.strokeStyle = 'rgba(70,50,25,0.20)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 4; row++) {
      const y = row * 16;
      ctx.beginPath(); ctx.moveTo(ox, y); ctx.lineTo(ox + S, y); ctx.stroke();
      const offset = (row % 2) * 16;
      for (let bx = offset; bx < S; bx += 32) {
        ctx.beginPath(); ctx.moveTo(ox + bx, y); ctx.lineTo(ox + bx, y + 16); ctx.stroke();
      }
    }

    // 3: WOODEN SUPPLY CRATE
    ox = S * 3;
    ctx.fillStyle = '#f0e2cf';
    ctx.fillRect(ox, 0, S, S);
    noise(ox, 0.12, 4);
    ctx.strokeStyle = 'rgba(60,35,10,0.34)';
    ctx.lineWidth = 5;
    ctx.strokeRect(ox + 3, 3, S - 6, S - 6);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ox + 6, 6); ctx.lineTo(ox + S - 6, S - 6);
    ctx.moveTo(ox + S - 6, 6); ctx.lineTo(ox + 6, S - 6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(60,35,10,0.16)';
    ctx.lineWidth = 2;
    for (let py = 16; py < S; py += 16) {
      ctx.beginPath(); ctx.moveTo(ox + 6, py); ctx.lineTo(ox + S - 6, py); ctx.stroke();
    }

    // 4: COURTYARD / ASPHALT TILE
    ox = S * 4;
    ctx.fillStyle = '#ececec';
    ctx.fillRect(ox, 0, S, S);
    noise(ox, 0.07, 4);
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, S - 2, S - 2);
    ctx.beginPath();
    ctx.moveTo(ox + S / 2, 0); ctx.lineTo(ox + S / 2, S);
    ctx.moveTo(ox, S / 2); ctx.lineTo(ox + S, S / 2);
    ctx.stroke();

    // 5: METAL DECK
    ox = S * 5;
    ctx.fillStyle = '#e4e8ec';
    ctx.fillRect(ox, 0, S, S);
    noise(ox, 0.08, 4);
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 2, 2, S - 4, S - 4);
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    for (let y = 10; y < S - 8; y += 12) {
      for (let x = 10; x < S - 8; x += 12) {
        ctx.fillRect(ox + x, y, 4, 2);
      }
    }

    // 6: HAZARD STRIPES (clipped strictly to tile 6!)
    ox = S * 6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, S, S);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox, 0, S, S);
    ctx.fillStyle = '#252930';
    for (let i = -S; i < S * 2; i += 16) {
      ctx.beginPath();
      ctx.moveTo(ox + i, 0);
      ctx.lineTo(ox + i + 8, 0);
      ctx.lineTo(ox + i - S + 8, S);
      ctx.lineTo(ox + i - S, S);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, 1, S - 2, S - 2);
    ctx.restore();

    // 7: TECH GLASS / WINDOW PANEL (clipped strictly to tile 7!)
    ox = S * 7;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, S, S);
    ctx.clip();
    ctx.fillStyle = '#eaf7ff';
    ctx.fillRect(ox, 0, S, S);
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.beginPath();
    ctx.moveTo(ox + 8, 0); ctx.lineTo(ox + 22, 0); ctx.lineTo(ox, 22); ctx.lineTo(ox, 8);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ox + 34, 0); ctx.lineTo(ox + 42, 0); ctx.lineTo(ox, 42); ctx.lineTo(ox, 34);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(15,35,55,0.38)';
    ctx.lineWidth = 3;
    ctx.strokeRect(ox + 1.5, 1.5, S - 3, S - 3);
    ctx.restore();

    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    return { width: this.canvas.width, height: this.canvas.height, aspect: w / h };
  }

  _disposeStaticChunks() {
    const gl = this.gl;
    if (this.globalStatic.buf) { gl.deleteBuffer(this.globalStatic.buf); this.globalStatic.buf = null; }
    this.globalStatic.count = 0;
    for (const ch of this.staticChunks) {
      if (ch.mainBuf) gl.deleteBuffer(ch.mainBuf);
      if (ch.detailBuf) gl.deleteBuffer(ch.detailBuf);
    }
    this.staticChunks = [];
  }

  _uploadBoxList(list) {
    if (!list.length) return { buf: null, count: 0 };
    const maxVerts = list.length * 36;
    const arr = new Float32Array(maxVerts * FLOATS_PER_VERT);
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      // Skip hidden -Y bottom faces on boxes sitting directly on the ground plane
      const skipBottom = b.minY <= 0.03 && b.minY >= -0.05;
      count = this._writeBox(
        arr, count, maxVerts,
        b.x, b.y, b.z, b.w, b.h, b.d,
        0, 0, 0,
        b.color[0], b.color[1], b.color[2], 1.0,
        b.tex, b.emissive || 0,
        skipBottom
      );
    }
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, arr.subarray(0, count * FLOATS_PER_VERT), gl.STATIC_DRAW);
    return { buf, count };
  }

  // Compile static map boxes into 64m spatial chunks (main + detail LOD) + global ground/landmark chunk
  buildStaticWorld(boxes) {
    this._disposeStaticChunks();
    const CHUNK_SIZE = 64;
    const globalList = [];
    const chunkMap = new Map();

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      // Ground/ocean planes and tall skyline landmarks (>=20m) stay always visible; buildings/ridges cull per 64m chunk
      if (b.w >= 96 || b.d >= 96 || b.maxY >= 20) {
        globalList.push(b);
        continue;
      }
      const cx = Math.floor(b.x / CHUNK_SIZE);
      const cz = Math.floor(b.z / CHUNK_SIZE);
      const key = `${cx},${cz}`;
      let entry = chunkMap.get(key);
      if (!entry) {
        entry = {
          minX: Infinity, minY: Infinity, minZ: Infinity,
          maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
          main: [], detail: [],
        };
        chunkMap.set(key, entry);
      }
      if (b.minX < entry.minX) entry.minX = b.minX;
      if (b.minY < entry.minY) entry.minY = b.minY;
      if (b.minZ < entry.minZ) entry.minZ = b.minZ;
      if (b.maxX > entry.maxX) entry.maxX = b.maxX;
      if (b.maxY > entry.maxY) entry.maxY = b.maxY;
      if (b.maxZ > entry.maxZ) entry.maxZ = b.maxZ;

      const isDetail = Math.max(b.w, b.d) < 6.4 && b.h < 4.2 && b.maxY < 10;
      if (isDetail) entry.detail.push(b);
      else entry.main.push(b);
    }

    this.globalStatic = this._uploadBoxList(globalList);
    for (const entry of chunkMap.values()) {
      const m = this._uploadBoxList(entry.main);
      const d = this._uploadBoxList(entry.detail);
      if (m.count === 0 && d.count === 0) continue;
      this.staticChunks.push({
        minX: entry.minX, minY: entry.minY, minZ: entry.minZ,
        maxX: entry.maxX, maxY: entry.maxY, maxZ: entry.maxZ,
        cx: (entry.minX + entry.maxX) * 0.5,
        cz: (entry.minZ + entry.maxZ) * 0.5,
        radius: Math.hypot((entry.maxX - entry.minX) * 0.5, (entry.maxZ - entry.minZ) * 0.5),
        mainBuf: m.buf, mainCount: m.count,
        detailBuf: d.buf, detailCount: d.count,
      });
    }
  }

  _extractFrustumPlanes(m) {
    const p = this.frustumPlanes;
    // Left: row3 + row0
    p[0] = m[3] + m[0]; p[1] = m[7] + m[4]; p[2] = m[11] + m[8]; p[3] = m[15] + m[12];
    // Right: row3 - row0
    p[4] = m[3] - m[0]; p[5] = m[7] - m[4]; p[6] = m[11] - m[8]; p[7] = m[15] - m[12];
    // Bottom: row3 + row1
    p[8] = m[3] + m[1]; p[9] = m[7] + m[5]; p[10] = m[11] + m[9]; p[11] = m[15] + m[13];
    // Top: row3 - row1
    p[12] = m[3] - m[1]; p[13] = m[7] - m[5]; p[14] = m[11] - m[9]; p[15] = m[15] - m[13];
    // Near: row3 + row2
    p[16] = m[3] + m[2]; p[17] = m[7] + m[6]; p[18] = m[11] + m[10]; p[19] = m[15] + m[14];
    // Far: row3 - row2
    p[20] = m[3] - m[2]; p[21] = m[7] - m[6]; p[22] = m[11] - m[10]; p[23] = m[15] - m[14];
  }

  _aabbInFrustum(minX, minY, minZ, maxX, maxY, maxZ) {
    const p = this.frustumPlanes;
    for (let i = 0; i < 24; i += 4) {
      const nx = p[i], ny = p[i + 1], nz = p[i + 2], d = p[i + 3];
      const px = nx >= 0 ? maxX : minX;
      const py = ny >= 0 ? maxY : minY;
      const pz = nz >= 0 ? maxZ : minZ;
      if (nx * px + ny * py + nz * pz + d < 0) return false;
    }
    return true;
  }

  beginFrame() {
    this.dynVertCount = 0;
    this.alphaVertCount = 0;
    this.vmVertCount = 0;
  }

  pushBox(cx, cy, cz, w, h, d, r, g, b, a = 1, tex = 0, emissive = 0, yaw = 0, pitch = 0, roll = 0) {
    if (a < 0.99) {
      this.alphaVertCount = this._writeBox(
        this.alphaData, this.alphaVertCount, this.maxAlphaVerts,
        cx, cy, cz, w, h, d, yaw, pitch, roll, r, g, b, a, tex, emissive
      );
    } else {
      this.dynVertCount = this._writeBox(
        this.dynData, this.dynVertCount, this.maxDynVerts,
        cx, cy, cz, w, h, d, yaw, pitch, roll, r, g, b, 1.0, tex, emissive
      );
    }
  }

  pushViewmodelBox(cx, cy, cz, w, h, d, r, g, b, a = 1, tex = 0, emissive = 0, yaw = 0, pitch = 0, roll = 0) {
    this.vmVertCount = this._writeBox(
      this.vmData, this.vmVertCount, this.maxVmVerts,
      cx, cy, cz, w, h, d, yaw, pitch, roll, r, g, b, a, tex, emissive
    );
  }

  // Push glowing 3D laser/tracer beam between p1 and p2 (two crossed quads)
  pushBeam(x1, y1, z1, x2, y2, z2, thickness, r, g, b, a = 0.9, emissive = 1.0) {
    if (this.alphaVertCount + 12 > this.maxAlphaVerts) return;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const fx = dx / len, fy = dy / len, fz = dz / len;

    // Build two perpendicular vectors
    let ux = 0, uy = 1, uz = 0;
    if (Math.abs(fy) > 0.92) { ux = 1; uy = 0; uz = 0; }
    // s1 = norm(cross(f, u))
    let s1x = fy * uz - fz * uy;
    let s1y = fz * ux - fx * uz;
    let s1z = fx * uy - fy * ux;
    const l1 = Math.hypot(s1x, s1y, s1z) || 1;
    s1x = (s1x / l1) * thickness;
    s1y = (s1y / l1) * thickness;
    s1z = (s1z / l1) * thickness;

    // s2 = norm(cross(f, s1))
    let s2x = fy * s1z - fz * s1y;
    let s2y = fz * s1x - fx * s1z;
    let s2z = fx * s1y - fy * s1x;
    const l2 = Math.hypot(s2x, s2y, s2z) || 1;
    s2x = (s2x / l2) * thickness;
    s2y = (s2y / l2) * thickness;
    s2z = (s2z / l2) * thickness;

    const u0 = 0.02 / NUM_TILES;
    const u1 = 0.98 / NUM_TILES;
    const quads = [
      [s1x, s1y, s1z],
      [s2x, s2y, s2z],
    ];
    for (let q = 0; q < 2; q++) {
      const [sx, sy, sz] = quads[q];
      const p0 = [x1 - sx, y1 - sy, z1 - sz];
      const p1 = [x1 + sx, y1 + sy, z1 + sz];
      const p2 = [x2 + sx, y2 + sy, z2 + sz];
      const p3 = [x2 - sx, y2 - sy, z2 - sz];
      this.alphaVertCount = this._writeQuadDoubleSided(
        this.alphaData, this.alphaVertCount, this.maxAlphaVerts,
        p0, p1, p2, p3, 0, 1, 0, u0, u1, r, g, b, a, emissive
      );
    }
  }

  _writeQuadDoubleSided(arr, count, maxVerts, p0, p1, p2, p3, nx, ny, nz, u0, u1, r, g, b, a, em) {
    if (count + 12 > maxVerts) return count;
    const pts = [p0, p1, p2, p0, p2, p3, p0, p2, p1, p0, p3, p2];
    const uvs = [[u0, 0], [u1, 0], [u1, 1], [u0, 0], [u1, 1], [u0, 1], [u0, 0], [u1, 1], [u1, 0], [u0, 0], [u0, 1], [u1, 1]];
    let off = count * FLOATS_PER_VERT;
    for (let i = 0; i < 12; i++) {
      const p = pts[i];
      arr[off++] = p[0]; arr[off++] = p[1]; arr[off++] = p[2];
      arr[off++] = nx; arr[off++] = ny; arr[off++] = nz;
      arr[off++] = uvs[i][0]; arr[off++] = uvs[i][1];
      arr[off++] = r; arr[off++] = g; arr[off++] = b; arr[off++] = a;
      arr[off++] = em;
    }
    return count + 12;
  }

  _writeBox(arr, count, maxVerts, cx, cy, cz, w, h, d, yaw, pitch, roll, r, g, b, a, texId, emissive, skipBottom = false) {
    const needed = skipBottom ? 30 : 36;
    if (count + needed > maxVerts) return count;
    const pad = 0.015;
    const u0 = (texId + pad) / NUM_TILES;
    const u1 = (texId + 1 - pad) / NUM_TILES;
    const v0 = pad;
    const v1 = 1 - pad;

    const hasRot = yaw !== 0 || pitch !== 0 || roll !== 0;
    let m00 = 1, m01 = 0, m02 = 0;
    let m10 = 0, m11 = 1, m12 = 0;
    let m20 = 0, m21 = 0, m22 = 1;

    if (hasRot) {
      // Rotation order: Ry(-yaw) * Rx(pitch) * Rz(roll) so local -Z aligns with forwardFromYawPitch
      const cyw = Math.cos(yaw), syw = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const cr = Math.cos(roll), sr = Math.sin(roll);

      m00 = cyw * cr - syw * sp * sr;
      m01 = -cyw * sr - syw * sp * cr;
      m02 = -syw * cp;

      m10 = cp * sr;
      m11 = cp * cr;
      m12 = -sp;

      m20 = syw * cr + cyw * sp * sr;
      m21 = -syw * sr + cyw * sp * cr;
      m22 = cyw * cp;
    }

    const triIdx = [0, 1, 2, 0, 2, 3];
    const uvCorners = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
    let off = count * FLOATS_PER_VERT;

    for (let f = 0; f < 6; f++) {
      if (skipBottom && f === 1) continue;
      const face = CUBE_FACES[f];
      let nx = face.n[0], ny = face.n[1], nz = face.n[2];
      if (hasRot) {
        const rnx = m00 * nx + m01 * ny + m02 * nz;
        const rny = m10 * nx + m11 * ny + m12 * nz;
        const rnz = m20 * nx + m21 * ny + m22 * nz;
        nx = rnx; ny = rny; nz = rnz;
      }

      for (let t = 0; t < 6; t++) {
        const ci = triIdx[t];
        const corner = face.v[ci];
        let vx = corner[0] * w;
        let vy = corner[1] * h;
        let vz = corner[2] * d;
        if (hasRot) {
          const rx = m00 * vx + m01 * vy + m02 * vz;
          const ry = m10 * vx + m11 * vy + m12 * vz;
          const rz = m20 * vx + m21 * vy + m22 * vz;
          vx = rx; vy = ry; vz = rz;
        }
        arr[off++] = cx + vx;
        arr[off++] = cy + vy;
        arr[off++] = cz + vz;
        arr[off++] = nx;
        arr[off++] = ny;
        arr[off++] = nz;
        arr[off++] = uvCorners[ci][0];
        arr[off++] = uvCorners[ci][1];
        arr[off++] = r;
        arr[off++] = g;
        arr[off++] = b;
        arr[off++] = a;
        arr[off++] = emissive;
      }
    }
    return count + needed;
  }

  _bindMeshAttribs(buf) {
    const gl = this.gl;
    const stride = FLOATS_PER_VERT * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(this.loc.aPos);
    gl.vertexAttribPointer(this.loc.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.loc.aNorm);
    gl.vertexAttribPointer(this.loc.aNorm, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(this.loc.aUv);
    gl.vertexAttribPointer(this.loc.aUv, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(this.loc.aCol);
    gl.vertexAttribPointer(this.loc.aCol, 4, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(this.loc.aEmissive);
    gl.vertexAttribPointer(this.loc.aEmissive, 1, gl.FLOAT, false, stride, 48);
  }

  render(viewProj, camPos, map, pitch, vmProj = null) {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Sky gradient pass
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.skyProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.enableVertexAttribArray(this.skyLoc.aPos);
    gl.vertexAttribPointer(this.skyLoc.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.skyLoc.uSkyTop, map.skyTop);
    gl.uniform3fv(this.skyLoc.uSkyHorizon, map.skyHorizon);
    gl.uniform1f(this.skyLoc.uPitchOffset, pitch * 0.42);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Main 3D world pass
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.program);

    const sunLen = Math.hypot(map.sunDir[0], map.sunDir[1], map.sunDir[2]);
    gl.uniformMatrix4fv(this.loc.uViewProj, false, viewProj);
    gl.uniform3f(this.loc.uCamPos, camPos.x, camPos.y, camPos.z);
    gl.uniform3f(this.loc.uSunDir, map.sunDir[0] / sunLen, map.sunDir[1] / sunLen, map.sunDir[2] / sunLen);
    gl.uniform3fv(this.loc.uFogColor, map.fogColor);
    gl.uniform1f(this.loc.uFogNear, map.fogNear);
    gl.uniform1f(this.loc.uFogFar, map.fogFar);
    gl.uniform1f(this.loc.uUseFog, 1.0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(this.loc.uAtlas, 0);

    // Static world: always-visible global ground/landmarks + frustum & distance-LOD culled 64m chunks
    let chunksDrawn = 0;
    let staticVertsDrawn = 0;
    if (this.globalStatic.count > 0 && this.globalStatic.buf) {
      this._bindMeshAttribs(this.globalStatic.buf);
      gl.drawArrays(gl.TRIANGLES, 0, this.globalStatic.count);
      staticVertsDrawn += this.globalStatic.count;
    }

    this._extractFrustumPlanes(viewProj);
    const maxMainDist = Math.max(255, (map.fogFar || 250) * 1.05);
    const maxDetailDist = 155;
    for (let i = 0; i < this.staticChunks.length; i++) {
      const ch = this.staticChunks[i];
      const dist = Math.hypot(ch.cx - camPos.x, ch.cz - camPos.z) - ch.radius;
      if (dist > maxMainDist) continue;
      if (!this._aabbInFrustum(ch.minX, ch.minY, ch.minZ, ch.maxX, ch.maxY, ch.maxZ)) continue;
      chunksDrawn++;
      if (ch.mainCount > 0 && ch.mainBuf) {
        this._bindMeshAttribs(ch.mainBuf);
        gl.drawArrays(gl.TRIANGLES, 0, ch.mainCount);
        staticVertsDrawn += ch.mainCount;
      }
      if (dist <= maxDetailDist && ch.detailCount > 0 && ch.detailBuf) {
        this._bindMeshAttribs(ch.detailBuf);
        gl.drawArrays(gl.TRIANGLES, 0, ch.detailCount);
        staticVertsDrawn += ch.detailCount;
      }
    }
    this.lastRenderStats.chunksDrawn = chunksDrawn;
    this.lastRenderStats.totalChunks = this.staticChunks.length;
    this.lastRenderStats.staticVertsDrawn = staticVertsDrawn;

    // Dynamic opaque entities
    if (this.dynVertCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.dynData.subarray(0, this.dynVertCount * FLOATS_PER_VERT), gl.DYNAMIC_DRAW);
      this._bindMeshAttribs(this.dynBuf);
      gl.drawArrays(gl.TRIANGLES, 0, this.dynVertCount);
    }

    // Dynamic transparent/glow effects (tracers, rotors, shields, boost rings, explosions)
    if (this.alphaVertCount > 0) {
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.alphaBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.alphaData.subarray(0, this.alphaVertCount * FLOATS_PER_VERT), gl.DYNAMIC_DRAW);
      this._bindMeshAttribs(this.alphaBuf);
      gl.drawArrays(gl.TRIANGLES, 0, this.alphaVertCount);
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
    }

    // 3. First-person weapon viewmodel pass (depth cleared so gun never clips into walls!)
    if (this.vmVertCount > 0 && vmProj) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(this.loc.uViewProj, false, vmProj);
      gl.uniform3f(this.loc.uCamPos, 0, 0, 0);
      gl.uniform1f(this.loc.uUseFog, 0.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vmBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.vmData.subarray(0, this.vmVertCount * FLOATS_PER_VERT), gl.DYNAMIC_DRAW);
      this._bindMeshAttribs(this.vmBuf);
      gl.drawArrays(gl.TRIANGLES, 0, this.vmVertCount);
    }
  }
}
