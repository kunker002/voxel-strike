// Large-Scale 400m x 400m Human-Scale Multi-District Tactical Voxel Maps
// 8 Themes: sandstorm, skyline, cargo, canyon, arctic, cyber, temple, carrier
// Reference Scale: Character height = 1.85m, eye height = 1.65m, walk speed ~9.8-11.2 m/s (35-50s cross-map)

export const TEX = {
  SOLID: 0,
  CONCRETE: 1,
  SANDSTONE: 2,
  CRATE: 3,
  TILE: 4,
  METAL: 5,
  HAZARD: 6,
  GLASS: 7,
};

function makeBox(cx, bottomY, cz, w, h, d, color, tex = TEX.CONCRETE, emissive = 0, collidable = true) {
  return {
    x: cx,
    y: bottomY + h * 0.5,
    z: cz,
    w,
    h,
    d,
    minX: cx - w * 0.5,
    maxX: cx + w * 0.5,
    minY: bottomY,
    maxY: bottomY + h,
    minZ: cz - d * 0.5,
    maxZ: cz + d * 0.5,
    color,
    tex,
    emissive,
    collidable,
    _stamp: 0,
  };
}

// Smooth human-scale stairs: stepH guaranteed <= 0.42m (well under 0.62m auto-step height)
// (x0, z0) is the ground entry edge; dir is ascending direction toward the upper landing
function addStairs(boxes, x0, y0, z0, width, totalH, totalLen, dir, steps, color, tex) {
  const safeSteps = Math.max(steps, Math.ceil(totalH / 0.42));
  const stepH = totalH / safeSteps;
  const stepL = totalLen / safeSteps;
  for (let i = 0; i < safeSteps; i++) {
    const h = stepH * (i + 1);
    let cx = x0;
    let cz = z0;
    let w = width;
    let d = stepL;
    if (dir === '+z') cz = z0 + stepL * (i + 0.5);
    else if (dir === '-z') cz = z0 - stepL * (i + 0.5);
    else if (dir === '+x') { cx = x0 + stepL * (i + 0.5); w = stepL; d = width; }
    else if (dir === '-x') { cx = x0 - stepL * (i + 0.5); w = stepL; d = width; }
    boxes.push(makeBox(cx, y0, cz, w, h, d, color, tex));
  }
}

// Wall segment with a real walk-through doorway or window opening
// axis: 'x' (wall runs along X at fixed z) or 'z' (wall runs along Z at fixed x)
function addWallWithOpening(boxes, cx, bottomY, cz, length, height, thick, axis, opening, color, tex) {
  const isX = axis === 'x';
  const pushSeg = (offset, segLen, segBottom, segH) => {
    if (segLen <= 0.12 || segH <= 0.08) return;
    const bx = isX ? cx + offset : cx;
    const bz = isX ? cz : cz + offset;
    const bw = isX ? segLen : thick;
    const bd = isX ? thick : segLen;
    boxes.push(makeBox(bx, segBottom, bz, bw, segH, bd, color, tex));
  };

  if (!opening) {
    pushSeg(0, length, bottomY, height);
    return;
  }

  const openW = Math.min(opening.width, length - 1.2);
  const openOff = opening.offset || 0;
  const sillH = opening.sill || 0;
  const openH = Math.min(opening.height, height - sillH - 0.25);

  const half = length * 0.5;
  const oMin = openOff - openW * 0.5;
  const oMax = openOff + openW * 0.5;

  // Left & right piers
  const leftLen = oMin - (-half);
  const rightLen = half - oMax;
  if (leftLen > 0.12) pushSeg(-half + leftLen * 0.5, leftLen, bottomY, height);
  if (rightLen > 0.12) pushSeg(oMax + rightLen * 0.5, rightLen, bottomY, height);

  // Sill below window (if any)
  if (sillH > 0.08) pushSeg(openOff, openW, bottomY, sillH);
  // Lintel above opening
  const topY = bottomY + sillH + openH;
  const lintelH = (bottomY + height) - topY;
  if (lintelH > 0.08) pushSeg(openOff, openW, topY, lintelH);
}

// Real hollow, enterable multi-story human-scale building
// Supports open doorways on any side, 2nd-floor windows, rooftop parapets with tactical gaps,
// optional open mezzanine/balcony interior, and trim accents.
function addEnterableBuilding(boxes, cx, cz, w, d, floorH = 3.8, stories = 1, opts = {}) {
  const {
    wallThick = 0.75,
    wallCol,
    wallTex = TEX.CONCRETE,
    trimCol,
    roofCol,
    roofTex = TEX.CONCRETE,
    doors = { n: true, s: true, e: false, w: false },
    doorW = 3.8,
    doorH = 3.1,
    upperDoors = null, // { n, s, e, w } for 2nd floor bridge/balcony entries
    windowsOnUpper = true,
    parapet = true,
    mezzanine = null, // 'n' | 's' | 'e' | 'w' | null (for tall open-bay halls)
    interiorCover = true,
  } = opts;

  const halfW = w * 0.5;
  const halfD = d * 0.5;
  const totalH = floorH * stories;
  const slabH = 0.42;

  for (let fl = 0; fl < stories; fl++) {
    const by = fl * floorH;
    const isGround = fl === 0;
    const sideSpec = isGround ? doors : (upperDoors || {});
    const mkOpen = (side, span) => {
      if (sideSpec[side]) {
        return { width: Math.min(doorW, span - 2.2), height: Math.min(doorH, floorH - 0.55), sill: 0 };
      }
      if (!isGround && windowsOnUpper && span >= 10) {
        return { width: Math.min(4.2, span * 0.34), height: 1.55, sill: 1.15 };
      }
      return null;
    };

    // North (-Z), South (+Z), West (-X), East (+X) walls
    addWallWithOpening(boxes, cx, by, cz - halfD + wallThick * 0.5, w, floorH, wallThick, 'x', mkOpen('n', w), wallCol, wallTex);
    addWallWithOpening(boxes, cx, by, cz + halfD - wallThick * 0.5, w, floorH, wallThick, 'x', mkOpen('s', w), wallCol, wallTex);
    addWallWithOpening(boxes, cx - halfW + wallThick * 0.5, by, cz, d - wallThick * 2, floorH, wallThick, 'z', mkOpen('w', d - wallThick * 2), wallCol, wallTex);
    addWallWithOpening(boxes, cx + halfW - wallThick * 0.5, by, cz, d - wallThick * 2, floorH, wallThick, 'z', mkOpen('e', d - wallThick * 2), wallCol, wallTex);

    // Inter-floor slab (for 2+ story non-mezzanine buildings)
    if (fl > 0 && !mezzanine) {
      boxes.push(makeBox(cx, by - slabH, cz, w - wallThick * 1.6, slabH, d - wallThick * 1.6, roofCol || wallCol, roofTex));
    }
  }

  // Optional interior mezzanine catwalk (inset 7.2m on each end so side staircases stay completely clear of all 4 door aisles!)
  if (mezzanine && stories >= 2) {
    const mzY = floorH;
    if (mezzanine === 'n' || mezzanine === 's') {
      const mzD = d * 0.34;
      const mzW = Math.max(8, w - wallThick * 2 - 16.5);
      const mzZ = mezzanine === 'n' ? cz - halfD + wallThick + mzD * 0.5 : cz + halfD - wallThick - mzD * 0.5;
      boxes.push(makeBox(cx, mzY - 0.35, mzZ, mzW, 0.35, mzD, roofCol || wallCol, TEX.METAL));
      const railZ = mezzanine === 'n' ? mzZ + mzD * 0.5 - 0.18 : mzZ - mzD * 0.5 + 0.18;
      boxes.push(makeBox(cx, mzY, railZ, mzW * 0.72, 1.0, 0.25, trimCol || wallCol, TEX.METAL));
    } else {
      const mzW = w * 0.34;
      const mzD = Math.max(8, d - wallThick * 2 - 16.5);
      const mzX = mezzanine === 'w' ? cx - halfW + wallThick + mzW * 0.5 : cx + halfW - wallThick - mzW * 0.5;
      boxes.push(makeBox(mzX, mzY - 0.35, cz, mzW, 0.35, mzD, roofCol || wallCol, TEX.METAL));
      const railX = mezzanine === 'w' ? mzX + mzW * 0.5 - 0.18 : mzX - mzW * 0.5 + 0.18;
      boxes.push(makeBox(railX, mzY, cz, 0.25, 1.0, mzD * 0.72, trimCol || wallCol, TEX.METAL));
    }
  }

  // Solid walkable roof slab
  boxes.push(makeBox(cx, totalH - slabH, cz, w, slabH, d, roofCol || wallCol, roofTex));

  // Decorative accent trim band near roofline
  if (trimCol) {
    boxes.push(makeBox(cx, totalH - 0.55, cz - halfD - 0.08, w + 0.3, 0.45, 0.18, trimCol, TEX.SOLID, 0.12, false));
    boxes.push(makeBox(cx, totalH - 0.55, cz + halfD + 0.08, w + 0.3, 0.45, 0.18, trimCol, TEX.SOLID, 0.12, false));
  }

  // Rooftop tactical parapet: center shield + corner piers, leaving wide open stair-entry gaps around ±0.28*span
  if (parapet) {
    const pH = 1.05;
    const pT = 0.55;
    const addBrokenParapet = (px, pz, len, axis) => {
      const isX = axis === 'x';
      const seg = (off, segL) => {
        if (segL < 0.8) return;
        const bx = isX ? px + off : px;
        const bz = isX ? pz : pz + off;
        boxes.push(makeBox(bx, totalH, bz, isX ? segL : pT, pH, isX ? pT : segL, wallCol, wallTex));
      };
      if (len < 13) {
        // Short roof edge: two corner piers leaving open center
        seg(-len * 0.36, len * 0.28);
        seg(len * 0.36, len * 0.28);
      } else {
        // Standard/large roof edge: corner piers + center cover, open around ±0.28*len for stairs
        seg(-len * 0.45, len * 0.10);
        seg(0, len * 0.28);
        seg(len * 0.45, len * 0.10);
      }
    };
    addBrokenParapet(cx, cz - halfD + pT * 0.5, w, 'x');
    addBrokenParapet(cx, cz + halfD - pT * 0.5, w, 'x');
    addBrokenParapet(cx - halfW + pT * 0.5, cz, d - pT * 2, 'z');
    addBrokenParapet(cx + halfW - pT * 0.5, cz, d - pT * 2, 'z');
  }

  // Interior tactical cover (carefully offset from center doorways so rooms never snag!)
  if (interiorCover && w >= 14 && d >= 12) {
    const ox = Math.min(w * 0.24, 5.2);
    const oz = Math.min(d * 0.22, 4.2);
    boxes.push(makeBox(cx - ox, 0, cz - oz, 2.2, 1.45, 2.2, trimCol || [0.74, 0.56, 0.34], TEX.CRATE));
    boxes.push(makeBox(cx + ox, 0, cz + oz, 2.2, 1.45, 2.2, trimCol || [0.74, 0.56, 0.34], TEX.CRATE));
  }
}

// Low-poly voxel vehicle cover (car / van / truck / bus) — 3 to 4 boxes total
function addVehicle(boxes, cx, bottomY, cz, orient, kind, bodyCol, accentCol) {
  const isX = orient === 'x';
  const dim = (len, wid) => (isX ? [len, wid] : [wid, len]);
  if (kind === 'car') {
    const [lw, ld] = dim(4.8, 2.2);
    const [cw, cd] = dim(2.4, 2.0);
    boxes.push(makeBox(cx, bottomY + 0.28, cz, lw, 0.92, ld, bodyCol, TEX.METAL));
    boxes.push(makeBox(cx, bottomY + 1.20, cz, cw, 0.72, cd, [0.22, 0.32, 0.42], TEX.GLASS, 0.08));
  } else if (kind === 'van') {
    const [lw, ld] = dim(5.8, 2.4);
    const [cw, cd] = dim(4.2, 2.25);
    boxes.push(makeBox(cx, bottomY + 0.30, cz, lw, 1.05, ld, bodyCol, TEX.METAL));
    boxes.push(makeBox(cx - (isX ? 0.55 : 0), bottomY + 1.35, cz - (isX ? 0 : 0.55), cw, 1.05, cd, accentCol || bodyCol, TEX.CONCRETE));
  } else if (kind === 'truck') {
    const [bw, bd] = dim(8.6, 2.8);
    const [cabW, cabD] = dim(2.4, 2.6);
    const [cargoW, cargoD] = dim(5.8, 2.7);
    boxes.push(makeBox(cx, bottomY + 0.35, cz, bw, 0.75, bd, [0.22, 0.25, 0.29], TEX.METAL));
    boxes.push(makeBox(cx + (isX ? 2.9 : 0), bottomY + 1.1, cz + (isX ? 0 : 2.9), cabW, 1.65, cabD, accentCol || bodyCol, TEX.METAL));
    boxes.push(makeBox(cx - (isX ? 1.3 : 0), bottomY + 1.1, cz - (isX ? 0 : 1.3), cargoW, 2.2, cargoD, bodyCol, TEX.CONCRETE));
  } else {
    // Transit bus
    const [lw, ld] = dim(11.0, 2.9);
    boxes.push(makeBox(cx, bottomY + 0.35, cz, lw, 1.25, ld, bodyCol, TEX.METAL));
    boxes.push(makeBox(cx, bottomY + 1.60, cz, lw - 0.3, 1.35, ld - 0.15, accentCol || [0.24, 0.48, 0.68], TEX.GLASS, 0.10));
  }
}

// Low-poly voxel tree (trunk + 2 canopy blocks)
function addTree(boxes, cx, cz, trunkCol, leafCol) {
  boxes.push(makeBox(cx, 0, cz, 1.1, 4.8, 1.1, trunkCol, TEX.CRATE));
  boxes.push(makeBox(cx, 4.2, cz, 5.0, 2.6, 5.0, leafCol, TEX.CONCRETE));
  boxes.push(makeBox(cx, 6.8, cz, 3.2, 1.8, 3.2, leafCol, TEX.CONCRETE));
}

// Shipping container (human-scale 9.6m x 3.2m x 3.4m)
function addContainer(boxes, cx, bottomY, cz, orient, color) {
  const w = orient === 'x' ? 9.6 : 3.4;
  const d = orient === 'x' ? 3.4 : 9.6;
  boxes.push(makeBox(cx, bottomY, cz, w, 3.2, d, color, TEX.METAL));
}

// Uniform 2D Spatial Hash Grid for O(1) collision & fast 2D DDA raycasting across 400m x 400m
function buildSpatialGrid(boxes, halfSize, cellSize = 16) {
  const minBound = -halfSize - 16;
  const maxBound = halfSize + 16;
  const cols = Math.ceil((maxBound - minBound) / cellSize);
  const rows = cols;
  const cells = new Array(cols * rows);
  for (let i = 0; i < cells.length; i++) cells[i] = [];

  const collidables = [];
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (!b.collidable) continue;
    collidables.push(b);
    const c0 = Math.max(0, Math.min(cols - 1, Math.floor((b.minX - minBound) / cellSize)));
    const c1 = Math.max(0, Math.min(cols - 1, Math.floor((b.maxX - minBound) / cellSize)));
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor((b.minZ - minBound) / cellSize)));
    const r1 = Math.max(0, Math.min(rows - 1, Math.floor((b.maxZ - minBound) / cellSize)));
    for (let r = r0; r <= r1; r++) {
      const rowOff = r * cols;
      for (let c = c0; c <= c1; c++) {
        cells[rowOff + c].push(b);
      }
    }
  }

  return { minBound, cellSize, cols, rows, cells, collidables };
}

// ===== 8 DISTINCT ARCHITECTURAL THEMES =====
const MAP_THEMES = {
  sandstorm: {
    id: 'sandstorm',
    name: '沙尘大都会 Sandstorm City',
    landmarkStyle: 'minaret',
    skyTop: [0.24, 0.56, 0.90],
    skyHorizon: [0.92, 0.85, 0.72],
    fogColor: [0.87, 0.80, 0.68],
    fogNear: 125,
    fogFar: 325,
    sunDir: [0.60, 0.78, 0.35],
    ground: [0.76, 0.69, 0.56],
    groundTex: TEX.SANDSTONE,
    road: [0.30, 0.31, 0.34],
    sidewalk: [0.68, 0.64, 0.56],
    wallMain: [0.85, 0.76, 0.58],
    wallSec: [0.76, 0.66, 0.50],
    wallTex: TEX.SANDSTONE,
    indWall: [0.58, 0.56, 0.52],
    whWall: [0.64, 0.56, 0.44],
    resWall: [0.88, 0.79, 0.62],
    alleyWall: [0.80, 0.68, 0.50],
    overpass: [0.56, 0.54, 0.50],
    roof: [0.66, 0.60, 0.50],
    accent1: [0.92, 0.62, 0.18],
    accent2: [0.18, 0.62, 0.78],
    accent3: [0.82, 0.32, 0.22],
    crate: [0.76, 0.56, 0.34],
    foliage: [0.36, 0.52, 0.26],
    trunk: [0.46, 0.32, 0.20],
    perimeter: [0.72, 0.62, 0.46],
    emissiveAccent: 0.18,
  },
  skyline: {
    id: 'skyline',
    name: '天际都会 Skyline Metro',
    landmarkStyle: 'spire',
    skyTop: [0.20, 0.48, 0.84],
    skyHorizon: [0.72, 0.85, 0.96],
    fogColor: [0.68, 0.80, 0.92],
    fogNear: 130,
    fogFar: 340,
    sunDir: [0.52, 0.78, 0.34],
    ground: [0.40, 0.44, 0.50],
    groundTex: TEX.TILE,
    road: [0.22, 0.25, 0.30],
    sidewalk: [0.58, 0.62, 0.68],
    wallMain: [0.68, 0.74, 0.80],
    wallSec: [0.52, 0.58, 0.66],
    wallTex: TEX.CONCRETE,
    indWall: [0.44, 0.50, 0.56],
    whWall: [0.48, 0.54, 0.62],
    resWall: [0.74, 0.78, 0.84],
    alleyWall: [0.58, 0.64, 0.70],
    overpass: [0.46, 0.52, 0.60],
    roof: [0.38, 0.43, 0.50],
    accent1: [0.18, 0.78, 0.96],
    accent2: [0.96, 0.74, 0.18],
    accent3: [0.90, 0.32, 0.26],
    crate: [0.74, 0.58, 0.36],
    foliage: [0.22, 0.54, 0.32],
    trunk: [0.40, 0.30, 0.22],
    perimeter: [0.48, 0.54, 0.62],
    emissiveAccent: 0.30,
  },
  cargo: {
    id: 'cargo',
    name: '巨型港区 Cargo Port',
    landmarkStyle: 'crane_hub',
    skyTop: [0.18, 0.42, 0.68],
    skyHorizon: [0.76, 0.84, 0.90],
    fogColor: [0.72, 0.80, 0.86],
    fogNear: 125,
    fogFar: 330,
    sunDir: [0.46, 0.80, -0.38],
    ground: [0.36, 0.40, 0.44],
    groundTex: TEX.TILE,
    road: [0.24, 0.27, 0.31],
    sidewalk: [0.50, 0.54, 0.58],
    wallMain: [0.48, 0.54, 0.60],
    wallSec: [0.36, 0.42, 0.48],
    wallTex: TEX.METAL,
    indWall: [0.42, 0.48, 0.54],
    whWall: [0.22, 0.44, 0.66],
    resWall: [0.62, 0.66, 0.70],
    alleyWall: [0.54, 0.48, 0.42],
    overpass: [0.44, 0.48, 0.54],
    roof: [0.34, 0.38, 0.44],
    accent1: [0.94, 0.72, 0.16],
    accent2: [0.78, 0.24, 0.20],
    accent3: [0.16, 0.58, 0.54],
    crate: [0.80, 0.58, 0.32],
    foliage: [0.28, 0.48, 0.30],
    trunk: [0.40, 0.28, 0.18],
    perimeter: [0.40, 0.46, 0.52],
    emissiveAccent: 0.20,
  },
  canyon: {
    id: 'canyon',
    name: '红岩峡谷基地 Canyon Base',
    landmarkStyle: 'radar',
    skyTop: [0.32, 0.36, 0.62],
    skyHorizon: [0.96, 0.66, 0.44],
    fogColor: [0.90, 0.64, 0.46],
    fogNear: 120,
    fogFar: 320,
    sunDir: [0.72, 0.46, 0.52],
    ground: [0.70, 0.46, 0.30],
    groundTex: TEX.SANDSTONE,
    road: [0.34, 0.30, 0.28],
    sidewalk: [0.62, 0.44, 0.32],
    wallMain: [0.72, 0.42, 0.28],
    wallSec: [0.54, 0.34, 0.24],
    wallTex: TEX.SANDSTONE,
    indWall: [0.48, 0.50, 0.54],
    whWall: [0.52, 0.46, 0.42],
    resWall: [0.76, 0.52, 0.38],
    alleyWall: [0.66, 0.40, 0.28],
    overpass: [0.46, 0.48, 0.52],
    roof: [0.50, 0.42, 0.38],
    accent1: [1.0, 0.52, 0.16],
    accent2: [0.24, 0.72, 0.86],
    accent3: [0.84, 0.30, 0.22],
    crate: [0.76, 0.54, 0.32],
    foliage: [0.38, 0.48, 0.24],
    trunk: [0.44, 0.28, 0.18],
    perimeter: [0.64, 0.36, 0.24],
    emissiveAccent: 0.24,
  },
  arctic: {
    id: 'arctic',
    name: '极地科考城 Arctic Outpost',
    landmarkStyle: 'polar_dome',
    skyTop: [0.32, 0.60, 0.88],
    skyHorizon: [0.88, 0.94, 0.99],
    fogColor: [0.84, 0.91, 0.97],
    fogNear: 120,
    fogFar: 315,
    sunDir: [0.48, 0.72, 0.50],
    ground: [0.86, 0.92, 0.97],
    groundTex: TEX.TILE,
    road: [0.36, 0.44, 0.52],
    sidewalk: [0.72, 0.82, 0.90],
    wallMain: [0.86, 0.90, 0.94],
    wallSec: [0.64, 0.82, 0.94],
    wallTex: TEX.CONCRETE,
    indWall: [0.46, 0.54, 0.64],
    whWall: [0.78, 0.84, 0.90],
    resWall: [0.84, 0.88, 0.92],
    alleyWall: [0.68, 0.80, 0.90],
    overpass: [0.38, 0.46, 0.56],
    roof: [0.62, 0.76, 0.88],
    accent1: [0.95, 0.42, 0.14],
    accent2: [0.22, 0.86, 0.98],
    accent3: [0.96, 0.76, 0.18],
    crate: [0.92, 0.46, 0.18],
    foliage: [0.22, 0.44, 0.38],
    trunk: [0.36, 0.28, 0.24],
    perimeter: [0.62, 0.80, 0.94],
    emissiveAccent: 0.26,
  },
  cyber: {
    id: 'cyber',
    name: '赛博不夜城 Cyber Metropolis',
    landmarkStyle: 'neon_spire',
    skyTop: [0.05, 0.10, 0.20],
    skyHorizon: [0.12, 0.22, 0.36],
    fogColor: [0.10, 0.18, 0.30],
    fogNear: 115,
    fogFar: 310,
    sunDir: [0.35, 0.85, 0.40],
    ground: [0.15, 0.18, 0.24],
    groundTex: TEX.TILE,
    road: [0.11, 0.13, 0.18],
    sidewalk: [0.22, 0.26, 0.34],
    wallMain: [0.22, 0.26, 0.35],
    wallSec: [0.18, 0.22, 0.30],
    wallTex: TEX.CONCRETE,
    indWall: [0.20, 0.24, 0.32],
    whWall: [0.24, 0.28, 0.38],
    resWall: [0.26, 0.30, 0.40],
    alleyWall: [0.20, 0.24, 0.34],
    overpass: [0.26, 0.32, 0.42],
    roof: [0.18, 0.22, 0.30],
    accent1: [0.14, 0.92, 0.98],
    accent2: [0.98, 0.28, 0.42],
    accent3: [1.0, 0.68, 0.16],
    crate: [0.24, 0.66, 0.78],
    foliage: [0.16, 0.56, 0.52],
    trunk: [0.26, 0.22, 0.28],
    perimeter: [0.16, 0.20, 0.28],
    emissiveAccent: 0.82,
  },
  temple: {
    id: 'temple',
    name: '丛林古城 Jungle Ruins',
    landmarkStyle: 'ziggurat',
    skyTop: [0.22, 0.56, 0.62],
    skyHorizon: [0.76, 0.88, 0.78],
    fogColor: [0.68, 0.82, 0.72],
    fogNear: 118,
    fogFar: 315,
    sunDir: [0.55, 0.78, 0.30],
    ground: [0.30, 0.46, 0.28],
    groundTex: TEX.TILE,
    road: [0.44, 0.46, 0.38],
    sidewalk: [0.54, 0.56, 0.46],
    wallMain: [0.56, 0.58, 0.48],
    wallSec: [0.44, 0.48, 0.38],
    wallTex: TEX.SANDSTONE,
    indWall: [0.48, 0.50, 0.42],
    whWall: [0.52, 0.54, 0.44],
    resWall: [0.60, 0.60, 0.48],
    alleyWall: [0.50, 0.52, 0.42],
    overpass: [0.46, 0.48, 0.40],
    roof: [0.42, 0.48, 0.36],
    accent1: [0.94, 0.76, 0.22],
    accent2: [0.18, 0.80, 0.58],
    accent3: [0.84, 0.42, 0.20],
    crate: [0.68, 0.52, 0.30],
    foliage: [0.18, 0.52, 0.24],
    trunk: [0.42, 0.28, 0.16],
    perimeter: [0.38, 0.44, 0.34],
    emissiveAccent: 0.28,
  },
  carrier: {
    id: 'carrier',
    name: '海上要塞 Naval Fortress',
    landmarkStyle: 'island',
    skyTop: [0.16, 0.46, 0.84],
    skyHorizon: [0.68, 0.86, 0.96],
    fogColor: [0.64, 0.82, 0.94],
    fogNear: 135,
    fogFar: 350,
    sunDir: [0.50, 0.82, -0.28],
    ground: [0.28, 0.32, 0.38],
    groundTex: TEX.TILE,
    road: [0.20, 0.23, 0.28],
    sidewalk: [0.42, 0.47, 0.54],
    wallMain: [0.46, 0.52, 0.58],
    wallSec: [0.36, 0.41, 0.48],
    wallTex: TEX.METAL,
    indWall: [0.40, 0.46, 0.52],
    whWall: [0.44, 0.50, 0.56],
    resWall: [0.54, 0.60, 0.66],
    alleyWall: [0.42, 0.48, 0.54],
    overpass: [0.38, 0.44, 0.50],
    roof: [0.32, 0.36, 0.42],
    accent1: [0.96, 0.82, 0.22],
    accent2: [0.22, 0.84, 0.98],
    accent3: [0.92, 0.34, 0.22],
    crate: [0.76, 0.58, 0.34],
    foliage: [0.28, 0.50, 0.36],
    trunk: [0.38, 0.30, 0.22],
    perimeter: [0.34, 0.40, 0.48],
    emissiveAccent: 0.28,
  },
};

function _buildCentralLandmark(boxes, t) {
  const em = t.emissiveAccent;

  // Elevated Central Plaza Podium (26m x 26m at y = 3.6m) with 4 cardinal wide stairs
  boxes.push(makeBox(0, 0, 0, 26, 3.6, 26, t.wallSec, t.wallTex));
  boxes.push(makeBox(0, 3.6, 0, 22, 0.14, 22, t.accent1, TEX.HAZARD, 0.10, false));
  boxes.push(makeBox(0, 3.66, 0, 20, 0.14, 20, t.roof, TEX.TILE, 0, false));

  // 4 wide staircases ascending the central plaza podium (N/S/E/W)
  addStairs(boxes, 0, 0, 21.5, 5.2, 3.6, 8.5, '-z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, 0, 0, -21.5, 5.2, 3.6, 8.5, '+z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, 21.5, 0, 0, 5.2, 3.6, 8.5, '-x', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, -21.5, 0, 0, 5.2, 3.6, 8.5, '+x', 9, t.overpass, TEX.CONCRETE);

  // Corner chest-high cover blocks on the central deck
  [[-9.5, -9.5], [9.5, -9.5], [-9.5, 9.5], [9.5, 9.5]].forEach(([px, pz]) => {
    boxes.push(makeBox(px, 3.6, pz, 2.8, 1.35, 2.8, t.wallMain, t.wallTex));
  });

  // Towering theme-specific centerpiece landmark (visible from across the 400m city!)
  const style = t.landmarkStyle;
  if (style === 'ziggurat') {
    boxes.push(makeBox(0, 3.6, 0, 14, 3.2, 14, t.wallMain, TEX.SANDSTONE));
    boxes.push(makeBox(0, 6.8, 0, 9.5, 3.2, 9.5, t.wallSec, TEX.SANDSTONE));
    boxes.push(makeBox(0, 10.0, 0, 6.0, 1.4, 6.0, t.accent1, TEX.SOLID, 0.35));
    [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]].forEach(([px, pz]) => {
      boxes.push(makeBox(px, 11.4, pz, 1.1, 8.5, 1.1, t.wallMain, TEX.SANDSTONE));
    });
    boxes.push(makeBox(0, 19.9, 0, 7.2, 1.6, 7.2, t.accent1, TEX.SANDSTONE, 0.25));
    boxes.push(makeBox(0, 21.5, 0, 2.4, 8.0, 2.4, t.accent2, TEX.SOLID, 0.85));
  } else if (style === 'polar_dome') {
    boxes.push(makeBox(0, 3.6, 0, 11, 5.5, 11, t.wallMain, TEX.CONCRETE));
    boxes.push(makeBox(0, 9.1, 0, 11.4, 1.2, 11.4, t.accent1, TEX.SOLID, 0.22, false));
    boxes.push(makeBox(0, 10.3, 0, 8.4, 5.5, 8.4, t.accent2, TEX.GLASS, 0.35));
    boxes.push(makeBox(0, 15.8, 0, 9.0, 1.2, 9.0, t.overpass, TEX.METAL));
    boxes.push(makeBox(0, 17.0, 0, 2.0, 15.0, 2.0, t.accent1, TEX.METAL));
    boxes.push(makeBox(0, 32.0, 0, 3.0, 2.0, 3.0, t.accent2, TEX.SOLID, 0.95));
  } else if (style === 'radar') {
    boxes.push(makeBox(0, 3.6, 0, 9.5, 6.5, 9.5, t.indWall, TEX.CONCRETE));
    boxes.push(makeBox(0, 10.1, 0, 5.2, 16.0, 5.2, t.overpass, TEX.METAL));
    boxes.push(makeBox(0, 25.0, 0, 14.5, 6.8, 1.8, [0.92, 0.94, 0.96], TEX.GLASS, 0.35));
    boxes.push(makeBox(0, 28.4, 0, 2.8, 3.2, 2.8, t.accent1, TEX.SOLID, 0.95));
  } else if (style === 'crane_hub') {
    [[-7.5, -7.5], [7.5, -7.5], [-7.5, 7.5], [7.5, 7.5]].forEach(([px, pz]) => {
      boxes.push(makeBox(px, 3.6, pz, 2.2, 24, 2.2, t.accent1, TEX.HAZARD));
    });
    boxes.push(makeBox(0, 25.6, -7.5, 17.5, 2.6, 2.6, t.accent1, TEX.METAL));
    boxes.push(makeBox(0, 25.6, 7.5, 17.5, 2.6, 2.6, t.accent1, TEX.METAL));
    boxes.push(makeBox(0, 21.0, 0, 8.0, 5.0, 8.0, t.accent2, TEX.GLASS, 0.30));
    boxes.push(makeBox(0, 28.2, 0, 2.2, 7.5, 2.2, t.accent3, TEX.SOLID, 0.85));
  } else if (style === 'island') {
    boxes.push(makeBox(0, 3.6, 0, 10, 10, 16, t.wallMain, TEX.METAL));
    boxes.push(makeBox(0, 13.6, -1, 8.5, 7.0, 12, t.wallSec, TEX.METAL));
    boxes.push(makeBox(0, 16.0, -1, 9.0, 2.6, 9.0, t.accent2, TEX.GLASS, 0.55, false));
    boxes.push(makeBox(0, 20.6, -2, 3.0, 13.5, 3.0, t.overpass, TEX.METAL));
    boxes.push(makeBox(0, 28.0, -2, 11.5, 1.6, 1.4, [0.92, 0.94, 0.96], TEX.SOLID, 0.35));
    boxes.push(makeBox(0, 34.1, -2, 2.2, 2.0, 2.2, t.accent3, TEX.SOLID, 0.95));
  } else if (style === 'neon_spire' || style === 'spire') {
    [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5]].forEach(([px, pz]) => {
      boxes.push(makeBox(px, 3.6, pz, 2.4, 26, 2.4, t.wallMain, TEX.CONCRETE));
    });
    boxes.push(makeBox(0, 27.6, -6.5, 15.5, 2.4, 2.4, t.accent1, TEX.GLASS, Math.max(0.45, em)));
    boxes.push(makeBox(0, 27.6, 6.5, 15.5, 2.4, 2.4, t.accent1, TEX.GLASS, Math.max(0.45, em)));
    boxes.push(makeBox(-6.5, 27.6, 0, 2.4, 2.4, 11.0, t.accent2, TEX.GLASS, Math.max(0.45, em)));
    boxes.push(makeBox(6.5, 27.6, 0, 2.4, 2.4, 11.0, t.accent2, TEX.GLASS, Math.max(0.45, em)));
    boxes.push(makeBox(0, 3.6, 0, 5.4, 30.0, 5.4, t.wallSec, TEX.METAL));
    boxes.push(makeBox(0, 33.6, 0, 3.4, 4.5, 3.4, t.accent1, TEX.SOLID, 0.95));
  } else {
    // Minaret / Sandstone Clock Spire (Sandstorm)
    boxes.push(makeBox(0, 3.6, 0, 9.6, 12.0, 9.6, t.wallMain, TEX.SANDSTONE));
    boxes.push(makeBox(0, 15.6, 0, 10.6, 1.4, 10.6, t.accent1, TEX.SANDSTONE, 0.15));
    boxes.push(makeBox(0, 17.0, 0, 7.2, 11.0, 7.2, t.wallSec, TEX.SANDSTONE));
    boxes.push(makeBox(0, 21.0, 0, 7.6, 3.2, 3.2, t.accent2, TEX.GLASS, 0.45, false));
    boxes.push(makeBox(0, 21.0, 0, 3.2, 3.2, 7.6, t.accent2, TEX.GLASS, 0.45, false));
    boxes.push(makeBox(0, 28.0, 0, 8.2, 1.2, 8.2, t.accent1, TEX.SOLID, 0.25));
    boxes.push(makeBox(0, 29.2, 0, 3.6, 6.5, 3.6, t.wallMain, TEX.SANDSTONE));
    boxes.push(makeBox(0, 35.7, 0, 2.0, 2.2, 2.0, t.accent1, TEX.SOLID, 0.85));
  }

  // 4 Corner Plaza Pavilions & Sightline Breakers (forming distinct courtyard lanes around the podium)
  [
    [-34, -34, 'se'], [34, -34, 'sw'], [-34, 34, 'ne'], [34, 34, 'nw'],
  ].forEach(([px, pz, corner]) => {
    addEnterableBuilding(boxes, px, pz, 14, 14, 3.8, 1, {
      wallCol: t.wallMain,
      wallTex: t.wallTex,
      trimCol: t.accent1,
      roofCol: t.roof,
      doors: { n: true, s: true, e: false, w: false },
      doorW: 4.2,
      doorH: 3.1,
      parapet: true,
      interiorCover: false,
    });
    // Stairs onto pavilion roof from the plaza-facing side (aligned with open parapet gap, clear of N/S doors)
    const sx = corner.includes('e') ? px + 7 + 5.8 : px - 7 - 5.8;
    const sDir = corner.includes('e') ? '-x' : '+x';
    const sz = pz + (pz < 0 ? 3.8 : -3.8);
    addStairs(boxes, sx, 0, sz, 3.0, 3.8, 5.8, sDir, 9, t.overpass, TEX.METAL);
    // Low planter cover outside each pavilion
    boxes.push(makeBox(px * 0.56, 0, pz * 0.56, 4.6, 1.25, 2.2, t.wallSec, t.wallTex));
  });

  // Mid-avenue plaza entrance chicanes (prevent cross-map spawn sniping through x=0 or z=0)
  boxes.push(makeBox(0, 0, -45, 7.5, 2.4, 2.2, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(0, 0, 45, 7.5, 2.4, 2.2, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(-45, 0, 0, 2.2, 2.4, 7.5, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(45, 0, 0, 2.2, 2.4, 7.5, t.wallSec, TEX.CONCRETE));
}

function _buildIndustrialDistrict(boxes, t) {
  // NORTHWEST SECTOR: x in [-196, -66], z in [-196, -66]
  // Landmark: Twin tall industrial smokestacks with beacon tips
  [[-168, -170], [-146, -172]].forEach(([sx, sz]) => {
    boxes.push(makeBox(sx, 0, sz, 7.0, 5.0, 7.0, t.indWall, TEX.CONCRETE));
    boxes.push(makeBox(sx, 5.0, sz, 4.4, 21.0, 4.4, t.wallSec, TEX.METAL));
    boxes.push(makeBox(sx, 19.5, sz, 4.7, 2.4, 4.7, t.accent1, TEX.HAZARD, 0.25, false));
    boxes.push(makeBox(sx, 26.0, sz, 2.6, 1.6, 2.6, t.accent3, TEX.SOLID, 0.90));
  });

  // Main Enterable 2-Level Factory Hall at (-100, -104) — 36m x 26m with interior mezzanine & rooftop access!
  addEnterableBuilding(boxes, -100, -104, 36, 26, 4.0, 2, {
    wallCol: t.indWall,
    wallTex: TEX.CONCRETE,
    trimCol: t.accent1,
    roofCol: t.roof,
    roofTex: TEX.METAL,
    doors: { n: true, s: true, e: true, w: true },
    doorW: 5.2,
    doorH: 3.4,
    upperDoors: { e: true, w: true },
    windowsOnUpper: true,
    parapet: true,
    mezzanine: 'n',
    interiorCover: true,
  });
  // Dual interior side stairs flush to factory mezzanine ends (x = -109.0 / -91.0, z = -111.83) with 2m wall landing!
  addStairs(boxes, -115.2, 0, -111.83, 3.2, 4.0, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -84.8, 0, -111.83, 3.2, 4.0, 6.2, '-x', 10, t.overpass, TEX.METAL);
  // Exterior stairs onto factory roof (y = 8.0m) — offset cleanly from doorways & aligned with open parapet gaps!
  addStairs(boxes, -110, 0, -130.5, 3.8, 8.0, 13.5, '+z', 20, t.overpass, TEX.METAL);
  addStairs(boxes, -68.5, 0, -96.5, 3.8, 8.0, 13.5, '-x', 20, t.overpass, TEX.METAL);

  // Secondary Foundry Workshop at (-162, -104) — 26m x 24m hollow enterable hall
  addEnterableBuilding(boxes, -162, -104, 26, 24, 3.8, 1, {
    wallCol: t.indWall,
    wallTex: TEX.METAL,
    trimCol: t.accent2,
    roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true },
    doorW: 4.6,
    doorH: 3.2,
    parapet: true,
    interiorCover: true,
  });
  addStairs(boxes, -169.5, 0, -85.5, 3.4, 3.8, 6.5, '-z', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -154.5, 0, -122.5, 3.4, 3.8, 6.5, '+z', 10, t.overpass, TEX.METAL);

  // Chemical Silo & Pipe Yard at (-100, -164)
  [[-116, -162], [-100, -162], [-84, -162]].forEach(([tx, tz], i) => {
    boxes.push(makeBox(tx, 0, tz, 6.5, 8.5, 6.5, i === 1 ? t.accent1 : t.wallSec, TEX.METAL));
    boxes.push(makeBox(tx, 8.5, tz, 7.0, 0.7, 7.0, t.overpass, TEX.METAL));
  });
  // Overhead industrial pipeline connecting silos (visual landmark + drone obstacle, high clearance y = 6.2m)
  boxes.push(makeBox(-100, 6.2, -162, 42, 1.4, 1.8, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(-132, 0, -148, 8.0, 2.6, 3.2, t.crate, TEX.CRATE));

  // Vehicles & street cover in Industrial Zone
  addVehicle(boxes, -130, 0, -104, 'z', 'truck', t.accent2, t.accent1);
  addVehicle(boxes, -82, 0, -140, 'x', 'truck', t.wallSec, t.accent1);
  addVehicle(boxes, -158, 0, -144, 'x', 'van', t.wallMain, t.accent3);
  boxes.push(makeBox(-142, 0, -76, 5.5, 1.35, 1.6, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-76, 0, -76, 4.2, 2.2, 4.2, t.crate, TEX.CRATE));
}

function _buildWarehouseDistrict(boxes, t) {
  // NORTHEAST SECTOR: x in [+66, +196], z in [-196, -66]
  // Iconic Giant Yellow/Accent Gantry Crane spanning the Logistics Yard (landmark!)
  boxes.push(makeBox(92, 0, -156, 3.6, 22, 3.6, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(166, 0, -156, 3.6, 22, 3.6, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(129, 19.6, -156, 78, 2.6, 3.4, t.accent1, TEX.METAL));
  boxes.push(makeBox(132, 15.6, -156, 5.4, 4.0, 4.6, t.accent2, TEX.GLASS, 0.22));

  // Warehouse Alpha at (+98, -102) — 32m x 24m, 2-level enterable warehouse with mezzanine!
  addEnterableBuilding(boxes, 98, -102, 32, 24, 3.8, 2, {
    wallCol: t.whWall,
    wallTex: TEX.METAL,
    trimCol: t.accent1,
    roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true },
    doorW: 5.0,
    doorH: 3.3,
    upperDoors: { e: true, w: true },
    windowsOnUpper: true,
    parapet: true,
    mezzanine: 's',
    interiorCover: true,
  });
  addStairs(boxes, 84.8, 0, -94.83, 3.2, 3.8, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 111.2, 0, -94.83, 3.2, 3.8, 6.2, '-x', 10, t.overpass, TEX.METAL);
  // Roof access stairs (North + West — offset cleanly from doors & aligned with roof parapet gaps!)
  addStairs(boxes, 107, 0, -127.5, 3.8, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);
  addStairs(boxes, 68.5, 0, -95.0, 3.8, 7.6, 13.5, '+x', 19, t.overpass, TEX.METAL);

  // Warehouse Beta at (+162, -102) — 26m x 24m enterable hall with skybridge to Alpha!
  addEnterableBuilding(boxes, 162, -102, 26, 24, 3.8, 2, {
    wallCol: t.whWall,
    wallTex: TEX.CONCRETE,
    trimCol: t.accent2,
    roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true },
    doorW: 4.8,
    doorH: 3.3,
    upperDoors: { w: true, s: true },
    windowsOnUpper: true,
    parapet: true,
    mezzanine: 'n',
    interiorCover: true,
  });
  // Elevated skybridge linking Warehouse Alpha & Beta (y = 7.6m roof level!)
  boxes.push(makeBox(131.5, 7.1, -95.0, 35, 0.55, 4.4, t.overpass, TEX.METAL));
  boxes.push(makeBox(131.5, 7.65, -97.1, 35, 1.0, 0.3, t.accent1, TEX.METAL));
  boxes.push(makeBox(131.5, 7.65, -92.9, 35, 1.0, 0.3, t.accent1, TEX.METAL));
  addStairs(boxes, 169.5, 0, -76.5, 3.8, 7.6, 13.5, '-z', 19, t.overpass, TEX.METAL);

  // Shipping Container Yard (NE) — tight tactical lanes + walkable container tops via 2 stairs!
  const cCols = [t.accent2, t.accent3, t.accent1, t.whWall];
  addContainer(boxes, 94, 0, -150, 'x', cCols[0]);
  addContainer(boxes, 112, 0, -150, 'x', cCols[1]);
  addContainer(boxes, 112, 3.2, -150, 'x', cCols[2]);
  addContainer(boxes, 144, 0, -150, 'x', cCols[3]);
  addContainer(boxes, 164, 0, -150, 'x', cCols[0]);
  addContainer(boxes, 164, 3.2, -150, 'x', cCols[1]);
  addContainer(boxes, 102, 0, -172, 'x', cCols[2]);
  addContainer(boxes, 128, 0, -172, 'z', cCols[3]);
  addContainer(boxes, 154, 0, -172, 'x', cCols[1]);
  addContainer(boxes, 178, 0, -166, 'z', cCols[0]);
  // Two stairs onto the 1-high containers so players can climb & fight over the container stacks
  addStairs(boxes, 83.2, 0, -150, 3.2, 3.2, 6.0, '+x', 8, t.overpass, TEX.METAL);
  addStairs(boxes, 144, 0, -142.3, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);

  // Loading dock trucks & supply crates
  addVehicle(boxes, 131, 0, -82, 'z', 'truck', t.crate, t.accent2);
  addVehicle(boxes, 76, 0, -142, 'z', 'van', t.wallMain, t.accent1);
  boxes.push(makeBox(128, 0, -124, 3.8, 2.3, 3.8, t.crate, TEX.CRATE));
  boxes.push(makeBox(80, 0, -76, 4.8, 1.35, 1.8, t.overpass, TEX.CONCRETE));
}

function _buildResidentialDistrict(boxes, t) {
  // SOUTHWEST SECTOR: x in [-196, -66], z in [+66, +196]
  // Landmark: Tall Residential Water Tower / Watchtower at (-166, +166)
  [[-170, 162], [-162, 162], [-170, 170], [-162, 170]].forEach(([lx, lz]) => {
    boxes.push(makeBox(lx, 0, lz, 1.4, 15.0, 1.4, t.overpass, TEX.METAL));
  });
  boxes.push(makeBox(-166, 15.0, 166, 11.0, 7.5, 11.0, t.resWall, TEX.CONCRETE));
  boxes.push(makeBox(-166, 22.5, 166, 11.6, 1.2, 11.6, t.accent2, TEX.SOLID, 0.25));
  boxes.push(makeBox(-166, 23.7, 166, 2.2, 4.0, 2.2, t.accent1, TEX.SOLID, 0.85));

  // 3 Enterable 2-Story Residential Apartment Blocks (real doors, windows, 2nd floor + bridges!)
  const aptBlocks = [
    { cx: -96, cz: 96, w: 22, d: 16, doors: { n: true, s: true, e: true, w: true }, up: { n: true, s: true, e: true, w: true } },
    { cx: -158, cz: 96, w: 22, d: 16, doors: { n: true, s: true, e: true, w: true }, up: { n: true, s: true, e: true, w: true } },
    { cx: -96, cz: 158, w: 22, d: 16, doors: { n: true, s: true, e: true, w: true }, up: { n: true, s: true, e: true, w: true } },
  ];
  aptBlocks.forEach((ab) => {
    addEnterableBuilding(boxes, ab.cx, ab.cz, ab.w, ab.d, 3.6, 2, {
      wallCol: t.resWall,
      wallTex: t.wallTex,
      trimCol: t.accent2,
      roofCol: t.roof,
      doors: ab.doors,
      doorW: 3.6,
      doorH: 3.0,
      upperDoors: ab.up,
      windowsOnUpper: true,
      parapet: true,
      interiorCover: true,
    });
  });

  // 2nd-floor balcony bridges & exterior stair landings connecting the 3 apartment blocks (y = 3.6m)
  boxes.push(makeBox(-127, 3.25, 96, 40, 0.4, 3.8, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-96, 3.25, 127, 3.8, 0.4, 46, t.overpass, TEX.CONCRETE));
  // Exterior 2nd-floor balcony walkways wrapping stair landings cleanly into upper doors (never blocking ground doors!)
  boxes.push(makeBox(-99, 3.25, 86.2, 14, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-155, 3.25, 86.2, 14, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-83.2, 3.25, 160, 3.6, 0.4, 12, t.overpass, TEX.CONCRETE));

  // Multiple exterior staircases ascending to 2nd floor balconies (y = 3.6m) and rooftops (y = 7.2m), offset from ground doors!
  addStairs(boxes, -103.5, 0, 77.9, 3.2, 3.6, 6.5, '+z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, -150.5, 0, 77.9, 3.2, 3.6, 6.5, '+z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, -74.9, 0, 163.5, 3.2, 3.6, 6.5, '-x', 9, t.overpass, TEX.CONCRETE);
  // Roof stairs up to Apartment rooftops (y = 0 -> 7.2m, aligned with open ±0.28*span roof parapet gaps!)
  addStairs(boxes, -120.0, 0, 100.5, 3.2, 7.2, 13.0, '+x', 18, t.overpass, TEX.METAL);
  addStairs(boxes, -102.2, 0, 179.0, 3.4, 7.2, 13.0, '-z', 18, t.overpass, TEX.METAL);

  // Neighborhood Park Courtyard at (-154, +148) with gazebo, low walls & trees
  boxes.push(makeBox(-142, 0, 146, 8.0, 0.4, 8.0, t.sidewalk, TEX.TILE));
  [[-145.4, 142.6], [-138.6, 142.6], [-145.4, 149.4], [-138.6, 149.4]].forEach(([px, pz]) => {
    boxes.push(makeBox(px, 0.4, pz, 0.7, 3.4, 0.7, t.wallSec, t.wallTex));
  });
  boxes.push(makeBox(-142, 3.8, 146, 8.8, 0.5, 8.8, t.accent1, t.wallTex));
  addTree(boxes, -124, 152, t.trunk, t.foliage);
  addTree(boxes, -142, 124, t.trunk, t.foliage);
  addTree(boxes, -178, 132, t.trunk, t.foliage);
  addTree(boxes, -74, 126, t.trunk, t.foliage);

  // Parked civilian cars & low neighborhood garden walls
  addVehicle(boxes, -126, 0, 74, 'x', 'car', t.accent3, t.wallMain);
  addVehicle(boxes, -128, 0, 118, 'z', 'van', t.wallMain, t.accent2);
  addVehicle(boxes, -76, 0, 128, 'z', 'car', t.accent1, t.wallSec);
  addVehicle(boxes, -176, 0, 114, 'z', 'car', t.accent2, t.wallMain);
  boxes.push(makeBox(-134, 0, 146, 1.0, 1.25, 10.0, t.wallSec, t.wallTex));
  boxes.push(makeBox(-142, 0, 160, 10.0, 1.25, 1.0, t.wallSec, t.wallTex));
}

function _buildOldTownAlleys(boxes, t) {
  // SOUTHEAST SECTOR: x in [+66, +196], z in [+66, +196]
  // Landmark: Tall Bazaar Gate / Lantern Tower at (+166, +166)
  boxes.push(makeBox(158, 0, 166, 3.6, 14.0, 3.6, t.alleyWall, t.wallTex));
  boxes.push(makeBox(174, 0, 166, 3.6, 14.0, 3.6, t.alleyWall, t.wallTex));
  boxes.push(makeBox(166, 11.5, 166, 20.0, 2.8, 4.4, t.accent1, t.wallTex, 0.15));
  boxes.push(makeBox(166, 14.3, 166, 6.0, 9.5, 6.0, t.wallSec, t.wallTex));
  boxes.push(makeBox(166, 23.8, 166, 3.2, 2.4, 3.2, t.accent2, TEX.SOLID, 0.90));

  // 6 Staggered Enterable CQB Shopfronts & Townhouses forming weaving 5-7m alleyways!
  const shops = [
    { cx: 88, cz: 88, w: 16, d: 14, st: 1 },
    { cx: 118, cz: 92, w: 16, d: 14, st: 2 },
    { cx: 164, cz: 90, w: 18, d: 14, st: 1 },
    { cx: 92, cz: 124, w: 16, d: 14, st: 2 },
    { cx: 148, cz: 132, w: 18, d: 14, st: 2 },
    { cx: 96, cz: 164, w: 18, d: 14, st: 1 },
  ];
  shops.forEach((s, idx) => {
    addEnterableBuilding(boxes, s.cx, s.cz, s.w, s.d, 3.6, s.st, {
      wallCol: idx % 2 === 0 ? t.alleyWall : t.wallMain,
      wallTex: t.wallTex,
      trimCol: idx % 2 === 0 ? t.accent1 : t.accent3,
      roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true },
      doorW: 3.5,
      doorH: 3.0,
      upperDoors: s.st >= 2 ? { n: true, s: true, e: true, w: true } : null,
      windowsOnUpper: true,
      parapet: true,
      interiorCover: false,
    });
  });

  // 3 Overhead Alley Bridges (y = 3.6m) linking roofs & 2nd stories across narrow lanes!
  boxes.push(makeBox(103, 3.25, 92, 16, 0.4, 3.4, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(141, 3.25, 91, 30, 0.4, 3.4, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(120, 3.25, 128, 40, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  // Small balcony landings for 2-story alley stairs
  boxes.push(makeBox(95, 3.25, 132.8, 10, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(158.8, 3.25, 134, 3.6, 0.4, 10, t.overpass, TEX.CONCRETE));

  // 4 Separate Street Staircases up to Old Town roof/bridge network (all offset cleanly from ground doors!)
  addStairs(boxes, 73.5, 0, 92.0, 3.0, 3.6, 6.5, '+x', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, 169.0, 0, 76.5, 3.0, 3.6, 6.5, '+z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, 97.0, 0, 141.1, 3.0, 3.6, 6.5, '-z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, 167.1, 0, 136.5, 3.0, 3.6, 6.5, '-x', 9, t.overpass, TEX.CONCRETE);

  // Market stalls, crate clusters & alley vehicles for CQB cover
  [
    [104, 108, t.accent1], [132, 110, t.accent3], [166, 114, t.accent2],
    [122, 152, t.accent1], [142, 168, t.accent3],
  ].forEach(([mx, mz, col]) => {
    boxes.push(makeBox(mx, 0, mz, 3.6, 1.15, 2.2, t.crate, TEX.CRATE));
    boxes.push(makeBox(mx, 2.75, mz, 4.2, 0.28, 2.8, col, TEX.SOLID, 0.12));
  });
  addVehicle(boxes, 128, 0, 74, 'x', 'van', t.wallMain, t.accent3);
  addVehicle(boxes, 128, 0, 174, 'x', 'car', t.accent2, t.wallSec);
  addTree(boxes, 76, 148, t.trunk, t.foliage);
  addTree(boxes, 182, 110, t.trunk, t.foliage);
}

function _buildElevatedOverpassZones(boxes, t) {
  // WEST & EAST ELEVATED OVERPASS DISTRICTS
  // Elevated concrete/steel road decks at y = 5.4m (4.6m clearance underneath — completely playable underpass!)
  const deckY = 5.4;
  const deckH = 0.75;

  [-1, 1].forEach((side) => {
    const ox = side * 128; // Aligned above the Ring Road outer corridor!
    // Main North-South Overpass Span: z in [-52, +52], width 11m
    boxes.push(makeBox(ox, deckY - deckH, 0, 11.0, deckH, 104, t.overpass, TEX.CONCRETE));
    // Parapet barriers along East/West edges of deck (with tactical gaps for jumping down / flanking!)
    [-34, 0, 34].forEach((pz) => {
      boxes.push(makeBox(ox - 5.2, deckY, pz, 0.55, 1.05, 22, t.wallMain, TEX.CONCRETE));
      boxes.push(makeBox(ox + 5.2, deckY, pz, 0.55, 1.05, 22, t.wallMain, TEX.CONCRETE));
    });
    // Support Piers underneath (clearance > 4.6m, spaced wide so vehicles & players pass easily!)
    [-42, -16, 16, 42].forEach((pz) => {
      boxes.push(makeBox(ox - 3.8, 0, pz, 1.8, deckY - deckH, 1.8, t.wallSec, TEX.CONCRETE));
      boxes.push(makeBox(ox + 3.8, 0, pz, 1.8, deckY - deckH, 1.8, t.wallSec, TEX.CONCRETE));
    });

    // 2 Wide Vehicular Ramps ascending North & South ends of the Overpass (z = -66 -> -52 and +66 -> +52)
    addStairs(boxes, ox, 0, -66.0, 8.6, deckY, 14.0, '+z', 14, t.overpass, TEX.CONCRETE);
    addStairs(boxes, ox, 0, 66.0, 8.6, deckY, 14.0, '-z', 14, t.overpass, TEX.CONCRETE);

    // Cross-Spur Pedestrian Skyway at z = 0 linking Overpass toward Central Plaza & Outer Flank
    const innerX = side * 98;
    boxes.push(makeBox(innerX, deckY - deckH, 0, 50, deckH, 7.0, t.overpass, TEX.METAL));
    boxes.push(makeBox(innerX, deckY, -3.3, 38, 1.0, 0.45, t.accent1, TEX.METAL, t.emissiveAccent * 0.5));
    boxes.push(makeBox(innerX, deckY, 3.3, 38, 1.0, 0.45, t.accent1, TEX.METAL, t.emissiveAccent * 0.5));
    // 2 additional staircases onto the Cross-Spur (total 4 independent access routes per Overpass!)
    const plazaStairX = side * 62;
    addStairs(boxes, plazaStairX, 0, 0, 4.4, deckY, 11.5, side > 0 ? '+x' : '-x', 13, t.overpass, TEX.METAL);
    const outerStairX = side * 145;
    addStairs(boxes, outerStairX, 0, 0, 4.4, deckY, 11.5, side > 0 ? '-x' : '+x', 13, t.overpass, TEX.METAL);

    // Wrecked vehicles & concrete cover ON TOP of the Overpass deck (prevents uncontested sniping!)
    addVehicle(boxes, ox - 1.4, deckY, -22, 'z', 'car', t.accent3, t.wallMain);
    addVehicle(boxes, ox + 1.5, deckY, 20, 'z', 'van', t.wallMain, t.accent2);
    boxes.push(makeBox(innerX, deckY, 0, 3.4, 1.4, 2.2, t.crate, TEX.CRATE));

    // Playable Underpass & Side Plaza Cover below the Overpass (Bomb Sites A & B sit at (-92,-28) & (+92,-28)!)
    addVehicle(boxes, ox, 0, 0, 'z', 'truck', t.wallSec, t.accent1);
    boxes.push(makeBox(side * 96, 0, -40, 6.2, 2.2, 2.2, t.wallMain, TEX.CONCRETE));
    boxes.push(makeBox(side * 86, 0, -18, 3.2, 2.0, 3.2, t.crate, TEX.CRATE));
    boxes.push(makeBox(side * 96, 0, 28, 14, 3.6, 10, t.wallSec, t.wallTex)); // Underpass security booth
    addVehicle(boxes, side * 164, 0, -24, 'z', 'bus', t.accent2, t.wallMain);
    addVehicle(boxes, side * 166, 0, 26, 'z', 'truck', t.crate, t.accent1);
    boxes.push(makeBox(side * 176, 0, 0, 6.0, 3.2, 16.0, t.indWall, TEX.CONCRETE)); // Outer flank cover building
  });
}

function _buildNorthSouthTransitHubs(boxes, t) {
  // NORTH & SOUTH TRANSIT GATEWAYS: x in [-56, +56], z in [-196, -68] & [+68, +196]
  // Provides protected team spawn compounds with 4+ exit streets and ZERO spawn-kill sightlines!
  [-1, 1].forEach((side) => {
    const zBase = side * 162; // Spawn plaza center at z = -162 (Blue) / +162 (Red)
    const zFront = side * 136;

    // Enterable Transit Terminal Pavilion right in front of spawn (forces clean multi-lane exits)
    addEnterableBuilding(boxes, 0, zFront, 28, 14, 4.0, 1, {
      wallCol: t.wallMain,
      wallTex: t.wallTex,
      trimCol: side < 0 ? t.accent2 : t.accent3,
      roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true },
      doorW: 5.2,
      doorH: 3.3,
      parapet: true,
      interiorCover: true,
    });
    // Dual roof stairs on spawn-facing flanks (x = ±8.0, cleanly away from all 4 ground doors & aligned with parapet gaps!)
    const stairStartZ = zFront + side * 14.0;
    const stairDir = side < 0 ? '+z' : '-z';
    addStairs(boxes, -8.0, 0, stairStartZ, 3.2, 4.0, 7.0, stairDir, 10, t.overpass, TEX.METAL);
    addStairs(boxes, 8.0, 0, stairStartZ, 3.2, 4.0, 7.0, stairDir, 10, t.overpass, TEX.METAL);

    // Side Checkpoint Buildings framing the North/South Gateway Avenue
    [-38, 38].forEach((bx) => {
      addEnterableBuilding(boxes, bx, side * 102, 18, 16, 3.8, 1, {
        wallCol: t.wallSec,
        wallTex: t.wallTex,
        trimCol: t.accent1,
        roofCol: t.roof,
        doors: { n: true, s: true, e: true, w: true },
        doorW: 4.0,
        doorH: 3.1,
        parapet: true,
        interiorCover: false,
      });
    });

    // Armored Transit Buses & Concrete Chicanes along the North/South Avenue
    addVehicle(boxes, -22, 0, zBase, 'x', 'bus', side < 0 ? t.accent2 : t.accent3, t.wallMain);
    addVehicle(boxes, 22, 0, zBase, 'x', 'bus', side < 0 ? t.accent2 : t.accent3, t.wallMain);
    addVehicle(boxes, -6, 0, side * 96, 'z', 'truck', t.wallSec, t.accent1);
    addVehicle(boxes, 8, 0, side * 76, 'x', 'car', t.accent1, t.wallMain);
    boxes.push(makeBox(0, 0, side * 184, 34, 2.8, 2.2, t.wallSec, TEX.CONCRETE)); // Back spawn wall cover
    boxes.push(makeBox(-38, 0, side * 150, 2.4, 2.4, 8.0, t.crate, TEX.CRATE));
    boxes.push(makeBox(38, 0, side * 150, 2.4, 2.4, 8.0, t.crate, TEX.CRATE));
  });
}

function _buildRoadsAndPerimeter(boxes, t, halfSize, playHalf) {
  // Ground plane spanning slightly past perimeter so horizon never shows void gaps
  boxes.push(makeBox(0, -2.0, 0, (halfSize + 18) * 2, 2.0, (halfSize + 18) * 2, t.ground, t.groundTex));

  // Road Asphalt Strips (non-collidable flat strips at y = 0.02 so streets & ring road read clearly!)
  const roadLen = playHalf * 2 - 4;
  // Main Cardinal Boulevards (N-S at x=0, E-W at z=0)
  boxes.push(makeBox(0, 0.02, 0, 14, 0.06, roadLen, t.road, TEX.TILE, 0, false));
  boxes.push(makeBox(0, 0.02, 0, roadLen, 0.06, 14, t.road, TEX.TILE, 0, false));
  // Outer Ring Road (at x = ±128, z = ±128)
  boxes.push(makeBox(-128, 0.02, 0, 12, 0.06, 268, t.road, TEX.TILE, 0, false));
  boxes.push(makeBox(128, 0.02, 0, 12, 0.06, 268, t.road, TEX.TILE, 0, false));
  boxes.push(makeBox(0, 0.02, -128, 268, 0.06, 12, t.road, TEX.TILE, 0, false));
  boxes.push(makeBox(0, 0.02, 128, 268, 0.06, 12, t.road, TEX.TILE, 0, false));
  // Inner District Connector Streets (at x = ±64, z = ±64)
  boxes.push(makeBox(-64, 0.02, 0, 9, 0.06, roadLen - 24, t.sidewalk, TEX.TILE, 0, false));
  boxes.push(makeBox(64, 0.02, 0, 9, 0.06, roadLen - 24, t.sidewalk, TEX.TILE, 0, false));
  boxes.push(makeBox(0, 0.02, -64, roadLen - 24, 0.06, 9, t.sidewalk, TEX.TILE, 0, false));
  boxes.push(makeBox(0, 0.02, 64, roadLen - 24, 0.06, 9, t.sidewalk, TEX.TILE, 0, false));

  // Subtle glowing / painted center lane stripes along main avenues
  const em = t.id === 'cyber' ? 0.65 : 0.12;
  for (let d = -180; d <= 180; d += 24) {
    if (Math.abs(d) < 32) continue;
    boxes.push(makeBox(0, 0.08, d, 0.5, 0.04, 8.0, t.accent1, TEX.SOLID, em, false));
    boxes.push(makeBox(d, 0.08, 0, 8.0, 0.04, 0.5, t.accent1, TEX.SOLID, em, false));
  }

  // Natural Physical Map Boundary at ±playHalf (±200m):
  // Layered retaining walls + concrete sound barriers + outer urban/cliff skyline blocks (NO invisible air walls!)
  const span = playHalf * 2 + 4;
  const wallH = 7.5;
  boxes.push(makeBox(0, 0, -playHalf - 1.5, span, wallH, 3.0, t.perimeter, t.wallTex));
  boxes.push(makeBox(0, 0, playHalf + 1.5, span, wallH, 3.0, t.perimeter, t.wallTex));
  boxes.push(makeBox(-playHalf - 1.5, 0, 0, 3.0, wallH, span, t.perimeter, t.wallTex));
  boxes.push(makeBox(playHalf + 1.5, 0, 0, 3.0, wallH, span, t.perimeter, t.wallTex));

  // Staggered architectural skyline / cliff buttresses just outside the retaining wall (visual depth & natural enclosure!)
  for (let pos = -180; pos <= 180; pos += 45) {
    const h1 = 15 + ((Math.abs(pos) * 7) % 14);
    const h2 = 13 + ((Math.abs(pos) * 11) % 16);
    boxes.push(makeBox(pos, 0, -playHalf - 8, 22, h1, 10, t.wallSec, t.wallTex, 0, false));
    boxes.push(makeBox(pos, 0, playHalf + 8, 22, h2, 10, t.wallSec, t.wallTex, 0, false));
    boxes.push(makeBox(-playHalf - 8, 0, pos, 10, h2, 22, t.wallSec, t.wallTex, 0, false));
    boxes.push(makeBox(playHalf + 8, 0, pos, 10, h1, 22, t.wallSec, t.wallTex, 0, false));
  }

  // Staggered street barriers along Outer Ring Road so long roads always have tactical cover
  [
    [-128, -128], [128, -128], [-128, 128], [128, 128],
    [-64, -128], [64, -128], [-64, 128], [64, 128],
    [-64, -64], [64, -64], [-64, 64], [64, 64],
  ].forEach(([ix, iz], idx) => {
    const offX = idx % 2 === 0 ? 4.2 : -4.2;
    const offZ = idx % 2 === 0 ? -4.2 : 4.2;
    boxes.push(makeBox(ix + offX, 0, iz + offZ, 3.6, 1.3, 1.4, t.overpass, TEX.CONCRETE));
  });
}

function _buildNavGraph() {
  // Interconnected road & district waypoint graph across the entire 400m x 400m playable map
  const nodes = [
    // Central Plaza ring (0..7)
    { id: 0, x: 0, z: -32 }, { id: 1, x: 32, z: 0 }, { id: 2, x: 0, z: 32 }, { id: 3, x: -32, z: 0 },
    { id: 4, x: -56, z: -56 }, { id: 5, x: 56, z: -56 }, { id: 6, x: 56, z: 56 }, { id: 7, x: -56, z: 56 },
    // North & South Gateway avenues (8..15)
    { id: 8, x: 0, z: -64 }, { id: 9, x: 0, z: -116 }, { id: 10, x: -24, z: -158 }, { id: 11, x: 24, z: -158 },
    { id: 12, x: 0, z: 64 }, { id: 13, x: 0, z: 116 }, { id: 14, x: -24, z: 158 }, { id: 15, x: 24, z: 158 },
    // West Overpass / Bomb Site A approaches (16..20)
    { id: 16, x: -64, z: 0 }, { id: 17, x: -92, z: -28 }, { id: 18, x: -128, z: -74 },
    { id: 19, x: -128, z: 74 }, { id: 20, x: -156, z: 0 },
    // East Overpass / Bomb Site B approaches (21..25)
    { id: 21, x: 64, z: 0 }, { id: 22, x: 92, z: -28 }, { id: 23, x: 128, z: -74 },
    { id: 24, x: 128, z: 74 }, { id: 25, x: 156, z: 0 },
    // Industrial District NW (26..30)
    { id: 26, x: -64, z: -128 }, { id: 27, x: -128, z: -128 }, { id: 28, x: -184, z: -128 },
    { id: 29, x: -128, z: -182 }, { id: 30, x: -64, z: -176 },
    // Warehouse Logistics NE (31..35)
    { id: 31, x: 64, z: -128 }, { id: 32, x: 128, z: -128 }, { id: 33, x: 184, z: -128 },
    { id: 34, x: 128, z: -184 }, { id: 35, x: 64, z: -176 },
    // Residential District SW (36..40)
    { id: 36, x: -64, z: 128 }, { id: 37, x: -128, z: 128 }, { id: 38, x: -184, z: 128 },
    { id: 39, x: -128, z: 182 }, { id: 40, x: -64, z: 176 },
    // Old Town Alleyways SE (41..45)
    { id: 41, x: 64, z: 128 }, { id: 42, x: 128, z: 128 }, { id: 43, x: 184, z: 128 },
    { id: 44, x: 128, z: 184 }, { id: 45, x: 64, z: 176 },
  ];

  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [0, 8], [1, 21], [2, 12], [3, 16],
    [4, 8], [4, 16], [4, 17], [4, 26],
    [5, 8], [5, 21], [5, 22], [5, 31],
    [6, 12], [6, 21], [6, 24], [6, 41],
    [7, 12], [7, 16], [7, 19], [7, 36],
    [8, 9], [9, 10], [9, 11], [10, 30], [11, 35], [10, 11],
    [12, 13], [13, 14], [13, 15], [14, 40], [15, 45], [14, 15],
    [16, 17], [17, 18], [18, 27], [18, 20], [20, 19], [19, 37], [16, 19],
    [21, 22], [22, 23], [23, 32], [23, 25], [25, 24], [24, 42], [21, 24],
    [26, 9], [26, 27], [26, 30], [27, 28], [27, 29], [28, 20], [29, 30],
    [31, 9], [31, 32], [31, 35], [32, 33], [32, 34], [33, 25], [34, 35],
    [36, 13], [36, 37], [36, 40], [37, 38], [37, 39], [38, 20], [39, 40],
    [41, 13], [41, 42], [41, 45], [42, 43], [42, 44], [43, 25], [44, 45],
  ];

  nodes.forEach((n) => { n.neighbors = []; });
  edges.forEach(([a, b]) => {
    nodes[a].neighbors.push(b);
    nodes[b].neighbors.push(a);
  });
  return nodes;
}

export function buildMap(mapId, _options = {}) {
  const t = MAP_THEMES[mapId] || MAP_THEMES.sandstorm;
  const boxes = [];
  const jumpPads = [];
  const boostRings = [];
  const playHalf = 200; // True 400m x 400m walkable interior (-200..+200)
  const halfSize = 206; // Includes physical retaining walls & perimeter boundary

  // 1. Ground, Roads, Ring Road & Layered Physical Perimeter Boundary
  _buildRoadsAndPerimeter(boxes, t, halfSize, playHalf);

  // 2. Central Plaza & Theme Landmark
  _buildCentralLandmark(boxes, t);

  // 3. Six+ Distinct Enterable Districts
  _buildIndustrialDistrict(boxes, t);
  _buildWarehouseDistrict(boxes, t);
  _buildResidentialDistrict(boxes, t);
  _buildOldTownAlleys(boxes, t);
  _buildElevatedOverpassZones(boxes, t);
  _buildNorthSouthTransitHubs(boxes, t);

  // 4. Tactical Jump Pads (vertical mobility across districts & roofs)
  [
    { x: -48, y: 0, z: -48, power: 18.5 }, { x: 48, y: 0, z: -48, power: 18.5 },
    { x: -48, y: 0, z: 48, power: 18.5 }, { x: 48, y: 0, z: 48, power: 18.5 },
    { x: -128, y: 0, z: -128, power: 18.0 }, { x: 128, y: 0, z: -128, power: 18.0 },
    { x: -128, y: 0, z: 128, power: 18.0 }, { x: 128, y: 0, z: 128, power: 18.0 },
  ].forEach((p) => {
    jumpPads.push(p);
    boxes.push(makeBox(p.x, 0, p.z, 3.6, 0.28, 3.6, t.accent1, TEX.HAZARD, 0.55, false));
  });

  // 5. FPV Drone Boost Rings distributed across landmarks, overpasses, and districts
  boostRings.push(
    { x: 0, y: 20, z: -36, radius: 5.0, cooldown: 0 },
    { x: 0, y: 20, z: 36, radius: 5.0, cooldown: 0 },
    { x: -36, y: 20, z: 0, radius: 5.0, cooldown: 0 },
    { x: 36, y: 20, z: 0, radius: 5.0, cooldown: 0 },
    { x: -128, y: 15, z: 0, radius: 5.2, cooldown: 0 },
    { x: 128, y: 15, z: 0, radius: 5.2, cooldown: 0 },
    { x: -100, y: 18, z: -104, radius: 5.0, cooldown: 0 },
    { x: 129, y: 14, z: -156, radius: 5.4, cooldown: 0 },
    { x: -128, y: 16, z: 128, radius: 5.0, cooldown: 0 },
    { x: 128, y: 16, z: 128, radius: 5.0, cooldown: 0 },
    { x: 0, y: 18, z: -136, radius: 5.0, cooldown: 0 },
    { x: 0, y: 18, z: 136, radius: 5.0, cooldown: 0 }
  );

  // 6. Named Districts (for HUD zone readout, minimap, and tactical callouts)
  const districts = [
    { id: 'plaza', name: '中央广场', sub: 'Central Plaza', minX: -58, maxX: 58, minZ: -58, maxZ: 58, color: '#fbbf24' },
    { id: 'industrial', name: '工业区', sub: 'Industrial Zone', minX: -200, maxX: -58, minZ: -200, maxZ: -58, color: '#f97316' },
    { id: 'warehouse', name: '仓库物流区', sub: 'Warehouse Yard', minX: 58, maxX: 200, minZ: -200, maxZ: -58, color: '#38bdf8' },
    { id: 'residential', name: '住宅区', sub: 'Residential', minX: -200, maxX: -58, minZ: 58, maxZ: 200, color: '#34d399' },
    { id: 'oldtown', name: '街巷旧城区', sub: 'Old Town Alleys', minX: 58, maxX: 200, minZ: 58, maxZ: 200, color: '#f472b6' },
    { id: 'west_overpass', name: '西高架立交', sub: 'West Overpass', minX: -200, maxX: -58, minZ: -58, maxZ: 58, color: '#a78bfa' },
    { id: 'east_overpass', name: '东高架立交', sub: 'East Overpass', minX: 58, maxX: 200, minZ: -58, maxZ: 58, color: '#a78bfa' },
    { id: 'north_hub', name: '北交通枢纽', sub: 'North Gateway', minX: -58, maxX: 58, minZ: -200, maxZ: -58, color: '#60a5fa' },
    { id: 'south_hub', name: '南交通枢纽', sub: 'South Gateway', minX: -58, maxX: 58, minZ: 58, maxZ: 200, color: '#f87171' },
  ];

  // 7. Distributed, Cover-Protected Spawn Points across all districts (zero exposed spawn lines!)
  const infantrySpawns = [
    // North & South Hubs
    { x: -14, y: 0.2, z: -172, yaw: 3.14 }, { x: 14, y: 0.2, z: -172, yaw: 3.14 },
    { x: -14, y: 0.2, z: 172, yaw: 0 }, { x: 14, y: 0.2, z: 172, yaw: 0 },
    // Industrial NW
    { x: -182, y: 0.2, z: -152, yaw: 2.35 }, { x: -74, y: 0.2, z: -178, yaw: 2.8 },
    { x: -136, y: 0.2, z: -84, yaw: 2.1 },
    // Warehouse NE
    { x: 182, y: 0.2, z: -134, yaw: -2.35 }, { x: 74, y: 0.2, z: -178, yaw: -2.8 },
    { x: 134, y: 0.2, z: -84, yaw: -2.1 },
    // Residential SW
    { x: -182, y: 0.2, z: 152, yaw: 0.78 }, { x: -74, y: 0.2, z: 178, yaw: 0.4 },
    { x: -136, y: 0.2, z: 82, yaw: 1.0 },
    // Old Town SE
    { x: 182, y: 0.2, z: 146, yaw: -0.78 }, { x: 74, y: 0.2, z: 178, yaw: -0.4 },
    // West & East Overpass Flanks
    { x: -158, y: 0.2, z: -10, yaw: 1.57 }, { x: 158, y: 0.2, z: 10, yaw: -1.57 },
  ];

  const teamSpawns = {
    // Blue Team (Defenders in Bomb / North Base in TDM) — shielded by Terminal & Buses with 4 exits
    blue: [
      { x: -32, y: 0.2, z: -174, yaw: 3.14 }, { x: -18, y: 0.2, z: -174, yaw: 3.14 },
      { x: -6, y: 0.2, z: -174, yaw: 3.14 }, { x: 6, y: 0.2, z: -174, yaw: 3.14 },
      { x: 18, y: 0.2, z: -174, yaw: 3.14 }, { x: 32, y: 0.2, z: -174, yaw: 3.14 },
      { x: -50, y: 0.2, z: -162, yaw: 2.8 }, { x: 50, y: 0.2, z: -162, yaw: -2.8 },
      { x: -14, y: 0.2, z: -152, yaw: 3.14 }, { x: 14, y: 0.2, z: -152, yaw: 3.14 },
    ],
    // Red Team (Attackers in Bomb / South Base in TDM) — shielded by Terminal & Buses with 4 exits
    red: [
      { x: -32, y: 0.2, z: 174, yaw: 0 }, { x: -18, y: 0.2, z: 174, yaw: 0 },
      { x: -6, y: 0.2, z: 174, yaw: 0 }, { x: 6, y: 0.2, z: 174, yaw: 0 },
      { x: 18, y: 0.2, z: 174, yaw: 0 }, { x: 32, y: 0.2, z: 174, yaw: 0 },
      { x: -50, y: 0.2, z: 162, yaw: 0.35 }, { x: 50, y: 0.2, z: 162, yaw: -0.35 },
      { x: -14, y: 0.2, z: 152, yaw: 0 }, { x: 14, y: 0.2, z: 152, yaw: 0 },
    ],
  };

  // Bomb Sites A (West Overpass / Industrial Plaza) & B (East Logistics / Warehouse Plaza)
  const bombSites = [
    { id: 'A', x: -92, y: 0, z: -28, radius: 8.0 },
    { id: 'B', x: 92, y: 0, z: -28, radius: 8.0 },
  ];

  const droneSpawns = [
    { x: -128, y: 24, z: -128, yaw: 2.35 }, { x: 128, y: 24, z: 128, yaw: -0.78 },
    { x: 128, y: 24, z: -128, yaw: -2.35 }, { x: -128, y: 24, z: 128, yaw: 0.78 },
    { x: 0, y: 26, z: -150, yaw: 3.14 }, { x: 0, y: 26, z: 150, yaw: 0 },
    { x: -150, y: 22, z: 0, yaw: 1.57 }, { x: 150, y: 22, z: 0, yaw: -1.57 },
  ];

  const grid = buildSpatialGrid(boxes, halfSize, 16);
  const navNodes = _buildNavGraph();

  return {
    id: t.id,
    name: t.name,
    halfSize,
    playHalf,
    ceiling: 76,
    skyTop: t.skyTop,
    skyHorizon: t.skyHorizon,
    fogColor: t.fogColor,
    fogNear: t.fogNear,
    fogFar: t.fogFar,
    sunDir: t.sunDir,
    boxes,
    grid,
    navNodes,
    districts,
    jumpPads,
    boostRings,
    infantrySpawns,
    teamSpawns,
    bombSites,
    droneSpawns,
  };
}
