// 4 Bespoke 400m x 400m Sightline-Broken Tactical Layouts across 8 Themes:
//   1. Abandoned Industrial Zone  -> sandstorm (废弃工业区), arctic (极地重工基地)
//   2. Urban City Blocks          -> skyline (城市街区),     cyber (赛博霓虹街区)
//   3. Mountain Village           -> canyon (山地村庄),      temple (翠谷古村)
//   4. Large Harbor & Cargo Ship  -> cargo (大型港口与货船), carrier (远洋军港与战舰)
//
// Core Design Rules:
// - True 400m x 400m playable area (-200..+200), character height 1.85m, traversal 40-60s.
// - Anti-sightline ("防一眼看到头"): NO straight edge-to-edge avenues; T-junctions, dog-legs,
//   staggered buildings, terrain ridges, freight trains, and S-curve containers break every long line.
// - Natural perimeter enclosure (factories, skyline blocks, mountain cliffs, ocean + ships).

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

export function makeBox(cx, bottomY, cz, w, h, d, color, tex = TEX.CONCRETE, emissive = 0, collidable = true) {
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

// Smooth human-scale stairs/ramps: stepH guaranteed <= 0.42m (well under 0.62m auto-step)
export function addStairs(boxes, x0, y0, z0, width, totalH, totalLen, dir, steps, color, tex) {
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

export function addWallWithOpening(boxes, cx, bottomY, cz, length, height, thick, axis, opening, color, tex) {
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

  const leftLen = oMin - (-half);
  const rightLen = half - oMax;
  if (leftLen > 0.12) pushSeg(-half + leftLen * 0.5, leftLen, bottomY, height);
  if (rightLen > 0.12) pushSeg(oMax + rightLen * 0.5, rightLen, bottomY, height);

  if (sillH > 0.08) pushSeg(openOff, openW, bottomY, sillH);
  const topY = bottomY + sillH + openH;
  const lintelH = (bottomY + height) - topY;
  if (lintelH > 0.08) pushSeg(openOff, openW, topY, lintelH);
}

// Real hollow enterable human-scale building (supports elevated baseY for mountain terraces & ship decks!)
export function addEnterableBuilding(boxes, cx, cz, w, d, floorH = 3.8, stories = 1, opts = {}) {
  const {
    baseY = 0,
    wallThick = 0.75,
    wallCol,
    wallTex = TEX.CONCRETE,
    trimCol,
    roofCol,
    roofTex = TEX.CONCRETE,
    doors = { n: true, s: true, e: false, w: false },
    doorW = 3.8,
    doorH = 3.1,
    upperDoors = null,
    windowsOnUpper = true,
    parapet = true,
    mezzanine = null,
    interiorCover = true,
  } = opts;

  const halfW = w * 0.5;
  const halfD = d * 0.5;
  const totalH = floorH * stories;
  const roofTopY = baseY + totalH;
  const slabH = 0.42;

  for (let fl = 0; fl < stories; fl++) {
    const by = baseY + fl * floorH;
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

    addWallWithOpening(boxes, cx, by, cz - halfD + wallThick * 0.5, w, floorH, wallThick, 'x', mkOpen('n', w), wallCol, wallTex);
    addWallWithOpening(boxes, cx, by, cz + halfD - wallThick * 0.5, w, floorH, wallThick, 'x', mkOpen('s', w), wallCol, wallTex);
    addWallWithOpening(boxes, cx - halfW + wallThick * 0.5, by, cz, d - wallThick * 2, floorH, wallThick, 'z', mkOpen('w', d - wallThick * 2), wallCol, wallTex);
    addWallWithOpening(boxes, cx + halfW - wallThick * 0.5, by, cz, d - wallThick * 2, floorH, wallThick, 'z', mkOpen('e', d - wallThick * 2), wallCol, wallTex);

    if (fl > 0 && !mezzanine) {
      boxes.push(makeBox(cx, by - slabH, cz, w - wallThick * 1.6, slabH, d - wallThick * 1.6, roofCol || wallCol, roofTex));
    }
  }

  // Interior mezzanine catwalk with 8.25m clear side bays for dual wall-hugging side stairs
  if (mezzanine && stories >= 2) {
    const mzY = baseY + floorH;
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

  // Walkable roof slab
  boxes.push(makeBox(cx, roofTopY - slabH, cz, w, slabH, d, roofCol || wallCol, roofTex));

  if (trimCol) {
    boxes.push(makeBox(cx, roofTopY - 0.55, cz - halfD - 0.08, w + 0.3, 0.45, 0.18, trimCol, TEX.SOLID, 0.14, false));
    boxes.push(makeBox(cx, roofTopY - 0.55, cz + halfD + 0.08, w + 0.3, 0.45, 0.18, trimCol, TEX.SOLID, 0.14, false));
  }

  // Broken parapet leaving wide stair-entry gaps at ±0.28*span
  if (parapet) {
    const pH = 1.05;
    const pT = 0.55;
    const addBroken = (px, pz, len, axis) => {
      const isX = axis === 'x';
      const seg = (off, segL) => {
        if (segL < 0.8) return;
        boxes.push(makeBox(isX ? px + off : px, roofTopY, isX ? pz : pz + off, isX ? segL : pT, pH, isX ? pT : segL, wallCol, wallTex));
      };
      if (len < 13) {
        seg(-len * 0.36, len * 0.28);
        seg(len * 0.36, len * 0.28);
      } else {
        seg(-len * 0.45, len * 0.10);
        seg(0, len * 0.28);
        seg(len * 0.45, len * 0.10);
      }
    };
    addBroken(cx, cz - halfD + pT * 0.5, w, 'x');
    addBroken(cx, cz + halfD - pT * 0.5, w, 'x');
    addBroken(cx - halfW + pT * 0.5, cz, d - pT * 2, 'z');
    addBroken(cx + halfW - pT * 0.5, cz, d - pT * 2, 'z');
  }

  // Interior cover safely offset away from center doorway axes
  if (interiorCover && w >= 14 && d >= 12) {
    const ox = Math.min(w * 0.24, 5.2);
    const oz = Math.min(d * 0.22, 4.2);
    boxes.push(makeBox(cx - ox, baseY, cz - oz, 2.2, 1.45, 2.2, trimCol || [0.74, 0.56, 0.34], TEX.CRATE));
    boxes.push(makeBox(cx + ox, baseY, cz + oz, 2.2, 1.45, 2.2, trimCol || [0.74, 0.56, 0.34], TEX.CRATE));
  }
}

export function addVehicle(boxes, cx, bottomY, cz, orient, kind, bodyCol, accentCol) {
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
    const [lw, ld] = dim(11.0, 2.9);
    boxes.push(makeBox(cx, bottomY + 0.35, cz, lw, 1.25, ld, bodyCol, TEX.METAL));
    boxes.push(makeBox(cx, bottomY + 1.60, cz, lw - 0.3, 1.35, ld - 0.15, accentCol || [0.24, 0.48, 0.68], TEX.GLASS, 0.10));
  }
}

// Enterable abandoned railway freight boxcar (with open side doors on both sides!)
function addTrainCar(boxes, cx, bottomY, cz, orient, col, accent) {
  const isX = orient === 'x';
  const len = 18.0, wid = 3.8, h = 3.4;
  // Undercarriage platform
  boxes.push(makeBox(cx, bottomY, cz, isX ? len : wid, 0.45, isX ? wid : len, [0.20, 0.22, 0.25], TEX.METAL));
  // Hollow boxcar body with wide 4.4m walk-through side doors
  const wallT = 0.35;
  const floorY = bottomY + 0.45;
  if (isX) {
    boxes.push(makeBox(cx - len * 0.5 + wallT * 0.5, floorY, cz, wallT, h, wid, col, TEX.METAL));
    boxes.push(makeBox(cx + len * 0.5 - wallT * 0.5, floorY, cz, wallT, h, wid, col, TEX.METAL));
    addWallWithOpening(boxes, cx, floorY, cz - wid * 0.5 + wallT * 0.5, len, h, wallT, 'x', { width: 4.4, height: 2.9, sill: 0 }, col, TEX.METAL);
    addWallWithOpening(boxes, cx, floorY, cz + wid * 0.5 - wallT * 0.5, len, h, wallT, 'x', { width: 4.4, height: 2.9, sill: 0 }, col, TEX.METAL);
    boxes.push(makeBox(cx, floorY + h, cz, len + 0.2, 0.35, wid + 0.2, accent, TEX.METAL));
  } else {
    boxes.push(makeBox(cx, floorY, cz - len * 0.5 + wallT * 0.5, wid, h, wallT, col, TEX.METAL));
    boxes.push(makeBox(cx, floorY, cz + len * 0.5 - wallT * 0.5, wid, h, wallT, col, TEX.METAL));
    addWallWithOpening(boxes, cx - wid * 0.5 + wallT * 0.5, floorY, cz, len, h, wallT, 'z', { width: 4.4, height: 2.9, sill: 0 }, col, TEX.METAL);
    addWallWithOpening(boxes, cx + wid * 0.5 - wallT * 0.5, floorY, cz, len, h, wallT, 'z', { width: 4.4, height: 2.9, sill: 0 }, col, TEX.METAL);
    boxes.push(makeBox(cx, floorY + h, cz, wid + 0.2, 0.35, len + 0.2, accent, TEX.METAL));
  }
}

export function addContainer(boxes, cx, bottomY, cz, orient, color) {
  const w = orient === 'x' ? 10.0 : 3.4;
  const d = orient === 'x' ? 3.4 : 10.0;
  boxes.push(makeBox(cx, bottomY, cz, w, 3.2, d, color, TEX.METAL));
}

export function addTree(boxes, cx, baseY, cz, trunkCol, leafCol, scale = 1.0) {
  boxes.push(makeBox(cx, baseY, cz, 1.1 * scale, 4.6 * scale, 1.1 * scale, trunkCol, TEX.CRATE));
  boxes.push(makeBox(cx, baseY + 3.9 * scale, cz, 5.2 * scale, 2.8 * scale, 5.2 * scale, leafCol, TEX.CONCRETE));
  boxes.push(makeBox(cx, baseY + 6.7 * scale, cz, 3.3 * scale, 2.0 * scale, 3.3 * scale, leafCol, TEX.CONCRETE));
}

export function addBoulder(boxes, cx, baseY, cz, w, h, d, col, tex = TEX.SANDSTONE) {
  boxes.push(makeBox(cx, baseY, cz, w, h, d, col, tex));
  if (h >= 3.2) {
    boxes.push(makeBox(cx + w * 0.12, baseY + h * 0.72, cz - d * 0.1, w * 0.62, h * 0.45, d * 0.62, col, tex));
  }
}

// Natural layered perimeter boundary (no bare flat wall or invisible air wall)
function addNaturalPerimeter(boxes, t, playHalf, style = 'urban') {
  const span = playHalf * 2 + 4;
  const wallH = style === 'mountain' ? 14.0 : (style === 'harbor' ? 6.5 : 8.5);
  const wCol = style === 'mountain' ? t.wallSec : t.perimeter;

  // Physical containment walls at ±playHalf (±200m)
  boxes.push(makeBox(0, 0, -playHalf - 1.5, span, wallH, 3.0, wCol, t.wallTex));
  boxes.push(makeBox(0, 0, playHalf + 1.5, span, wallH, 3.0, wCol, t.wallTex));
  boxes.push(makeBox(-playHalf - 1.5, 0, 0, 3.0, wallH, span, wCol, t.wallTex));
  if (style !== 'harbor') {
    boxes.push(makeBox(playHalf + 1.5, 0, 0, 3.0, wallH, span, wCol, t.wallTex));
  } else {
    // Harbor East edge: low concrete seawall + docked hull barrier so player sees open ocean & horizon!
    boxes.push(makeBox(playHalf + 1.5, 0, 0, 3.0, 2.4, span, t.overpass, TEX.CONCRETE));
  }

  // Dense outer architectural / cliff / industrial backdrop outside playable bounds (±206..±226m)
  for (let pos = -188; pos <= 188; pos += 34) {
    const h1 = (style === 'urban' ? 24 : 16) + ((Math.abs(pos) * 7) % 18);
    const h2 = (style === 'urban' ? 20 : 14) + ((Math.abs(pos) * 11) % 20);
    const w1 = 26 + ((Math.abs(pos) * 3) % 8);
    boxes.push(makeBox(pos, 0, -playHalf - 10, w1, h1, 14, t.wallSec, t.wallTex, 0, false));
    boxes.push(makeBox(pos, 0, playHalf + 10, w1, h2, 14, t.wallSec, t.wallTex, 0, false));
    boxes.push(makeBox(-playHalf - 10, 0, pos, 14, h2, w1, t.wallSec, t.wallTex, 0, false));
    if (style !== 'harbor') {
      boxes.push(makeBox(playHalf + 10, 0, pos, 14, h1, w1, t.wallSec, t.wallTex, 0, false));
    }
    if (style === 'urban' && Math.abs(pos) % 68 < 34) {
      // Glowing skyline windows / neon trim on outer metropolis towers
      boxes.push(makeBox(pos, h1 - 1.2, -playHalf - 3.2, w1 * 0.7, 0.9, 0.4, t.accent1, TEX.SOLID, Math.max(0.35, t.emissiveAccent), false));
      boxes.push(makeBox(pos, h2 - 1.2, playHalf + 3.2, w1 * 0.7, 0.9, 0.4, t.accent2, TEX.SOLID, Math.max(0.35, t.emissiveAccent), false));
    }
  }
}

export function buildSpatialGrid(boxes, halfSize, cellSize = 16) {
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
      for (let c = c0; c <= c1; c++) cells[rowOff + c].push(b);
    }
  }
  return { minBound, cellSize, cols, rows, cells, collidables };
}

export function wireNavGraph(nodeCoords, edges) {
  const nodes = nodeCoords.map(([x, z, y = 0], id) => ({ id, x, y, z, neighbors: [] }));
  for (const [a, b] of edges) {
    if (nodes[a] && nodes[b]) {
      nodes[a].neighbors.push(b);
      nodes[b].neighbors.push(a);
    }
  }
  return nodes;
}

// =========================================================================
// LAYOUT 1: 废弃工业区 (ABANDONED INDUSTRIAL ZONE) — sandstorm & arctic
// =========================================================================
function _buildIndustrialLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize) {
  // Ground + natural industrial perimeter
  boxes.push(makeBox(0, -2.0, 0, (halfSize + 24) * 2, 2.0, (halfSize + 24) * 2, t.ground, t.groundTex));
  addNaturalPerimeter(boxes, t, playHalf, 'industrial');

  // Dog-leg asphalt roads (deliberately broken into staggered segments — ZERO straight 400m lines!)
  [
    [-128, -148, 12, 92], [-72, -62, 124, 12], [-22, 6, 12, 128], [44, 64, 132, 12], [116, 134, 12, 118],
    [122, -144, 12, 96], [62, -96, 124, 12], [58, -18, 12, 148], [-42, 128, 172, 12], [-134, 62, 12, 144],
  ].forEach(([rx, rz, rw, rd]) => {
    boxes.push(makeBox(rx, 0.02, rz, rw, 0.06, rd, t.road, TEX.TILE, 0, false));
  });

  // 1. CENTRAL BOILER HOUSE & ELEVATED PIPE SPINE (straddles center so nobody can snipe across map!)
  addEnterableBuilding(boxes, -10, -8, 36, 26, 4.0, 2, {
    wallCol: t.indWall, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof, roofTex: TEX.METAL,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.0, doorH: 3.3,
    upperDoors: { e: true, w: true }, mezzanine: 'n', parapet: true, interiorCover: true,
  });
  // Dual interior mezzanine stairs (2m wall landing, clear of all 4 doorway aisles)
  addStairs(boxes, -25.2, 0, -15.83, 3.2, 4.0, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 5.2, 0, -15.83, 3.2, 4.0, 6.2, '-x', 10, t.overpass, TEX.METAL);
  // Dual exterior roof stairs (aligned to ±0.28*span parapet openings)
  addStairs(boxes, -20.0, 0, -34.5, 3.6, 8.0, 13.5, '+z', 20, t.overpass, TEX.METAL);
  addStairs(boxes, 21.5, 0, -0.5, 3.6, 8.0, 13.5, '-x', 20, t.overpass, TEX.METAL);
  // Twin towering Boiler Smokestacks (central landmark visible from every district!)
  [[-22, -16], [4, -16]].forEach(([sx, sz]) => {
    boxes.push(makeBox(sx, 8.0, sz, 4.6, 24.0, 4.6, t.wallSec, TEX.METAL));
    boxes.push(makeBox(sx, 24.0, sz, 5.0, 2.4, 5.0, t.accent1, TEX.HAZARD, 0.25, false));
    boxes.push(makeBox(sx, 32.0, sz, 2.6, 1.8, 2.6, t.accent3, TEX.SOLID, 0.90));
  });

  // Elevated Industrial Pipe Bridge & Catwalk zig-zagging NW <-> Center <-> SE (y = 4.6m)
  boxes.push(makeBox(-54, 4.2, -32, 54, 0.6, 5.4, t.overpass, TEX.METAL));
  boxes.push(makeBox(-54, 4.8, -34.4, 54, 1.0, 0.4, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(-78, 0, -32, 3.2, 4.2, 5.4, t.wallSec, TEX.CONCRETE)); // Pipe support baffle blocking sightline!
  addStairs(boxes, -74, 0, -45.5, 3.6, 4.8, 10.8, '+z', 12, t.overpass, TEX.METAL);
  boxes.push(makeBox(44, 4.2, 24, 62, 0.6, 5.4, t.overpass, TEX.METAL));
  boxes.push(makeBox(44, 4.8, 26.4, 62, 1.0, 0.4, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(68, 0, 24, 3.2, 4.2, 5.4, t.wallSec, TEX.CONCRETE));
  addStairs(boxes, 72, 0, 10.5, 3.6, 4.8, 10.8, '+z', 12, t.overpass, TEX.METAL);

  // Substation Switchyard at (+34, +46) breaking center-south sightlines
  boxes.push(makeBox(34, 0, 46, 16, 4.2, 12, t.wallSec, TEX.METAL));
  boxes.push(makeBox(16, 0, 38, 10, 3.0, 2.0, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(52, 0, 48, 2.2, 3.2, 14, t.overpass, TEX.CONCRETE));

  // 2. MAIN FACTORY WORKSHOP (NW: x in [-194..-64], z in [-194..-56])
  addEnterableBuilding(boxes, -124, -112, 42, 28, 4.0, 2, {
    wallCol: t.indWall, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof, roofTex: TEX.METAL,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.4, doorH: 3.4,
    upperDoors: { e: true, w: true }, mezzanine: 's', parapet: true, interiorCover: true,
  });
  addStairs(boxes, -142.2, 0, -103.5, 3.2, 4.0, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -105.8, 0, -103.5, 3.2, 4.0, 6.2, '-x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -135.5, 0, -139.5, 3.8, 8.0, 13.5, '+z', 20, t.overpass, TEX.METAL);
  addStairs(boxes, -89.5, 0, -120.0, 3.8, 8.0, 13.5, '-x', 20, t.overpass, TEX.METAL);

  // Staggered Machine Shop & Cooling Silos blocking NW road straightaways
  addEnterableBuilding(boxes, -162, -62, 26, 22, 3.8, 1, {
    wallCol: t.wallSec, wallTex: TEX.METAL, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.4, doorH: 3.1, parapet: true,
  });
  addStairs(boxes, -169.0, 0, -44.5, 3.2, 3.8, 6.5, '-z', 10, t.overpass, TEX.METAL);
  [[-174, -164], [-152, -170], [-128, -168]].forEach(([tx, tz], i) => {
    boxes.push(makeBox(tx, 0, tz, 9.5, 14 + i * 3, 9.5, i === 1 ? t.accent1 : t.indWall, TEX.METAL));
  });
  boxes.push(makeBox(-76, 0, -158, 28, 7.2, 16, t.wallSec, TEX.CONCRETE)); // North-West sightline-blocker bunker!

  // 3. STAGGERED WAREHOUSES (NE: x in [+56..+194], z in [-194..-48])
  addEnterableBuilding(boxes, 92, -112, 32, 24, 3.8, 2, {
    wallCol: t.whWall, wallTex: TEX.METAL, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.0, doorH: 3.3,
    upperDoors: { e: true, w: true }, mezzanine: 'n', parapet: true, interiorCover: true,
  });
  addStairs(boxes, 78.8, 0, -119.2, 3.2, 3.8, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 105.2, 0, -119.2, 3.2, 3.8, 6.2, '-x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 101.0, 0, -137.5, 3.8, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);

  // Offset Warehouse 2 & 3 creating an S-curve corridor (blocks NE straightaway!)
  addEnterableBuilding(boxes, 158, -154, 30, 24, 3.8, 1, {
    wallCol: t.whWall, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  addEnterableBuilding(boxes, 156, -78, 28, 24, 3.8, 2, {
    wallCol: t.indWall, wallTex: TEX.METAL, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2,
    upperDoors: { w: true, s: true }, parapet: true,
  });
  // Overhead conveyor bridge linking Warehouse 1 & Warehouse 3
  boxes.push(makeBox(125, 7.1, -95, 36, 0.6, 4.4, t.overpass, TEX.METAL));
  addStairs(boxes, 164.0, 0, -52.5, 3.6, 7.6, 13.5, '-z', 19, t.overpass, TEX.METAL);
  // Mid-east baffle wall & truck breaking the east alley
  boxes.push(makeBox(126, 0, -142, 6.5, 5.2, 18, t.wallSec, TEX.CONCRETE));
  addVehicle(boxes, 118, 0, -68, 'x', 'truck', t.crate, t.accent1);

  // 4. ABANDONED RAILWAY & FREIGHT LOADING DOCK (SW & West: x in [-194..-46], z in [+38..+194])
  // Steel rail bed + sleepers running zig-zag through SW yard
  boxes.push(makeBox(-124, 0.03, 96, 14, 0.08, 140, [0.24, 0.22, 0.20], TEX.TILE, 0, false));
  boxes.push(makeBox(-76, 0.03, 146, 110, 0.08, 12, [0.24, 0.22, 0.20], TEX.TILE, 0, false));
  // 4 Enterable Abandoned Freight Train Cars breaking long sightlines along the tracks!
  addTrainCar(boxes, -124, 0, 56, 'z', t.accent3, t.overpass);
  addTrainCar(boxes, -124, 0, 108, 'z', t.accent2, t.overpass);
  addTrainCar(boxes, -152, 0, 154, 'x', t.whWall, t.accent1);
  addTrainCar(boxes, -66, 0, 146, 'x', t.accent3, t.overpass);
  // Raised concrete Loading Dock (y = 1.4m) with ramps + enterable Rail Depot Control House
  boxes.push(makeBox(-154, 0, 88, 22, 1.4, 46, t.overpass, TEX.CONCRETE));
  addStairs(boxes, -154, 0, 59.0, 6.0, 1.4, 6.0, '+z', 4, t.overpass, TEX.CONCRETE);
  addStairs(boxes, -154, 0, 117.0, 6.0, 1.4, 6.0, '-z', 4, t.overpass, TEX.CONCRETE);
  addEnterableBuilding(boxes, -160, 88, 16, 28, 3.8, 1, {
    baseY: 1.4, wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: false }, doorW: 4.4, doorH: 3.1, parapet: true, interiorCover: false,
  });
  addEnterableBuilding(boxes, -76, 98, 24, 20, 3.8, 2, {
    wallCol: t.indWall, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.2, doorH: 3.1, parapet: true,
  });
  addStairs(boxes, -82.5, 0, 74.5, 3.4, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);

  // 5. TWISTING CONTAINER LABYRINTH (SE: x in [+52..+194], z in [+48..+194])
  // Tall Yard Crane Landmark at (+146, +146)
  boxes.push(makeBox(134, 0, 146, 3.2, 22, 3.2, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(164, 0, 146, 3.2, 22, 3.2, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(149, 19.6, 146, 36, 2.4, 3.2, t.accent1, TEX.METAL));
  const cCols = [t.accent2, t.accent3, t.accent1, t.whWall];
  const seContainers = [
    [82, 0, 74, 'x', 0], [82, 3.2, 74, 'x', 1], [108, 0, 86, 'z', 2], [134, 0, 74, 'x', 3],
    [134, 3.2, 74, 'x', 0], [166, 0, 88, 'z', 1], [94, 0, 114, 'x', 2], [94, 3.2, 114, 'x', 3],
    [126, 0, 112, 'z', 0], [156, 0, 116, 'x', 1], [156, 3.2, 116, 'x', 2], [78, 0, 146, 'z', 3],
    [106, 0, 150, 'x', 0], [106, 3.2, 150, 'x', 1], [176, 0, 148, 'z', 2], [132, 0, 174, 'x', 3],
    [94, 0, 178, 'x', 1], [162, 0, 176, 'x', 0],
  ];
  seContainers.forEach(([cx, cy, cz, o, ci]) => addContainer(boxes, cx, cy, cz, o, cCols[ci]));
  // 3 Stairs onto walkable container tops + overhead container bridge
  addStairs(boxes, 108, 0, 74.5, 3.2, 3.2, 6.0, '+z', 8, t.overpass, TEX.METAL);
  addStairs(boxes, 126, 0, 123.0, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  addStairs(boxes, 166, 0, 99.0, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  boxes.push(makeBox(117, 3.0, 98, 22, 0.35, 3.2, t.overpass, TEX.METAL));

  // 6. NORTH & SOUTH FORTIFIED GATE YARDS (sightline-shielded team spawn compounds with 4+ exits!)
  // North Gatehouse & Baffle Walls (shielding Blue spawns around z = -172)
  addEnterableBuilding(boxes, 12, -142, 28, 16, 4.0, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  boxes.push(makeBox(-30, 0, -146, 22, 6.0, 6.0, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(52, 0, -146, 22, 6.0, 6.0, t.wallSec, TEX.CONCRETE));
  addVehicle(boxes, -18, 0, -112, 'x', 'truck', t.accent2, t.wallMain);
  addVehicle(boxes, 32, 0, -82, 'z', 'truck', t.crate, t.accent1);

  // South Gatehouse & Baffle Walls (shielding Red spawns around z = +172)
  addEnterableBuilding(boxes, -14, 146, 28, 16, 4.0, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  boxes.push(makeBox(30, 0, 146, 22, 6.0, 6.0, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(-54, 0, 174, 22, 6.0, 6.0, t.wallSec, TEX.CONCRETE));
  addVehicle(boxes, 18, 0, 108, 'x', 'truck', t.accent3, t.wallMain);
  addVehicle(boxes, -34, 0, 74, 'z', 'van', t.wallMain, t.accent1);

  // Mid-flank sightline-breaker walls, steel silos & industrial baffles (eliminates cross-spawn & 200m+ straight corridors!)
  [
    [-10, 0, -8, 5.6, 3.8, 4.4],   // Central Boiler Furnace Baffle (breaks N-S door keyhole!)
    [-148, 0, -12, 24, 6.2, 8.0], [-92, 0, -52, 20, 5.4, 8.0], [142, 0, 14, 20, 6.2, 8.0],
    [82, 0, -44, 18, 5.2, 7.0], [-56, 0, 40, 18, 5.2, 7.0], [28, 0, -64, 22, 5.4, 7.0],
    [-26, 0, 62, 22, 5.4, 7.0], [180, 0, -24, 14, 6.0, 20.0], [-180, 0, 26, 14, 6.0, 20.0],
    [-46, 0, -32, 14, 8.0, 10.0], [-78, 0, 12, 16, 6.2, 12.0], [56, 0, -12, 18, 6.4, 12.0],
    [12, 0, -90, 22, 5.8, 10.0], [10, 0, 128, 18, 5.6, 10.0], [44, 0, -118, 18, 6.0, 12.0],
    [50, 0, 148, 18, 6.2, 10.0], [86, 0, 16, 16, 5.8, 12.0], [-44, 0, -104, 16, 5.8, 10.0],
    [-132, 0, 174, 20, 5.8, 8.0], [-90, 0, 158, 14, 6.2, 8.0], [142, 0, -24, 14, 6.2, 10.0],
    [-86, 0, -12, 14, 6.0, 14.0], [-36, 0, -162, 10, 6.0, 10.0],
    [-10, 0, 50, 18, 5.8, 8.0], [116, 0, 28, 18, 5.8, 8.0], [-146, 0, 134, 14, 5.8, 10.0],
  ].forEach(([bx, by, bz, bw, bh, bd]) => boxes.push(makeBox(bx, by, bz, bw, bh, bd, t.wallSec, TEX.CONCRETE)));

  // Tactical jump pads & drone rings
  [[-66, -12], [66, -8], [-120, -64], [120, 48]].forEach(([x, z]) => {
    jumpPads.push({ x, y: 0, z, power: 18.0 });
    boxes.push(makeBox(x, 0, z, 3.6, 0.28, 3.6, t.accent1, TEX.HAZARD, 0.55, false));
  });
  [
    [0, 22, -48], [0, 22, 48], [-86, 18, -86], [96, 18, -96],
    [-116, 18, 86], [126, 18, 126], [-134, 18, 0], [134, 18, 0],
  ].forEach(([x, y, z]) => boostRings.push({ x, y, z, radius: 5.0, cooldown: 0 }));

  const districts = [
    { id: 'boiler', name: '中央锅炉房', sub: 'Boiler House', minX: -62, maxX: 62, minZ: -62, maxZ: 62, color: '#fbbf24' },
    { id: 'factory', name: '重型厂房车间', sub: 'Factory Hall', minX: -200, maxX: -62, minZ: -200, maxZ: -44, color: '#f97316' },
    { id: 'warehouse', name: '错位仓库区', sub: 'Warehouses', minX: 62, maxX: 200, minZ: -200, maxZ: -44, color: '#38bdf8' },
    { id: 'railway', name: '废弃铁路装卸站', sub: 'Rail Depot', minX: -200, maxX: -48, minZ: 44, maxZ: 200, color: '#34d399' },
    { id: 'containers', name: '集装箱迷宫区', sub: 'Container Yard', minX: 48, maxX: 200, minZ: 44, maxZ: 200, color: '#f472b6' },
    { id: 'west_pipe', name: '西管廊装卸区', sub: 'West Pipe Yard', minX: -200, maxX: -62, minZ: -44, maxZ: 44, color: '#a78bfa' },
    { id: 'east_pipe', name: '东管廊通道', sub: 'East Pipe Lane', minX: 62, maxX: 200, minZ: -44, maxZ: 44, color: '#a78bfa' },
    { id: 'north_gate', name: '北厂区大门', sub: 'North Gate', minX: -62, maxX: 62, minZ: -200, maxZ: -62, color: '#60a5fa' },
    { id: 'south_gate', name: '南厂区检修院', sub: 'South Yard', minX: -62, maxX: 62, minZ: 62, maxZ: 200, color: '#f87171' },
  ];

  const navNodes = wireNavGraph([
    [-12, -48], [32, -16], [12, 34], [-48, 8], [-64, -64], [58, -64], [64, 58], [-58, 64],
    [12, -112], [-18, -168], [38, -168], [-14, 112], [18, 168], [-38, 168],
    [-116, 18], [-164, 18], [-124, -76], [-124, -148], [-178, -112], [-72, -112],
    [112, -24], [164, -16], [92, -74], [92, -156], [124, -112], [184, -112],
    [-104, 62], [-144, 128], [-98, 178], [-178, 124], [-48, 126],
    [82, 54], [140, 56], [116, 128], [178, 118], [114, 184], [64, 128],
  ], [
    [0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [0, 5], [1, 5], [1, 20], [2, 6], [2, 7], [3, 4], [3, 14],
    [0, 8], [8, 9], [8, 10], [9, 10], [4, 8], [5, 8], [9, 17], [10, 23],
    [2, 11], [11, 12], [11, 13], [12, 13], [6, 11], [7, 11], [13, 28], [12, 35],
    [14, 15], [14, 16], [14, 26], [15, 18], [15, 29], [16, 17], [16, 19], [17, 18], [17, 19], [19, 4],
    [20, 21], [20, 22], [20, 32], [21, 25], [21, 34], [22, 23], [22, 24], [23, 24], [24, 25], [22, 5],
    [26, 27], [26, 7], [27, 28], [27, 29], [28, 30], [30, 7], [30, 11],
    [31, 32], [31, 6], [31, 36], [32, 33], [32, 34], [33, 34], [33, 35], [33, 36], [35, 36], [36, 12],
  ]);

  const infantrySpawns = [
    { x: -12, y: 0.2, z: -174, yaw: 3.14 }, { x: 38, y: 0.2, z: -174, yaw: 3.14 },
    { x: -38, y: 0.2, z: 174, yaw: 0 }, { x: 14, y: 0.2, z: 174, yaw: 0 },
    { x: -182, y: 0.2, z: -136, yaw: 2.2 }, { x: -102, y: 0.2, z: -178, yaw: 3.0 },
    { x: 184, y: 0.2, z: -116, yaw: -2.2 }, { x: 96, y: 0.2, z: -178, yaw: -3.0 },
    { x: -182, y: 0.2, z: 132, yaw: 0.9 }, { x: -106, y: 0.2, z: 182, yaw: 0.2 },
    { x: 184, y: 0.2, z: 120, yaw: -0.9 }, { x: 72, y: 0.2, z: 182, yaw: -0.2 },
    { x: -168, y: 0.2, z: 18, yaw: 1.57 }, { x: 166, y: 0.2, z: -18, yaw: -1.57 },
    { x: -64, y: 0.2, z: -76, yaw: 2.3 }, { x: 64, y: 0.2, z: 54, yaw: -0.7 },
  ];

  const teamSpawns = {
    blue: [
      { x: -24, y: 0.2, z: -176, yaw: 3.14 }, { x: -8, y: 0.2, z: -176, yaw: 3.14 },
      { x: 8, y: 0.2, z: -176, yaw: 3.14 }, { x: 24, y: 0.2, z: -176, yaw: 3.14 },
      { x: 40, y: 0.2, z: -176, yaw: 3.14 }, { x: -46, y: 0.2, z: -168, yaw: 2.8 },
      { x: 62, y: 0.2, z: -168, yaw: -2.8 }, { x: -16, y: 0.2, z: -162, yaw: 3.14 },
      { x: 26, y: 0.2, z: -162, yaw: 3.14 }, { x: 4, y: 0.2, z: -184, yaw: 3.14 },
    ],
    red: [
      { x: -26, y: 0.2, z: 176, yaw: 0 }, { x: -10, y: 0.2, z: 176, yaw: 0 },
      { x: 6, y: 0.2, z: 176, yaw: 0 }, { x: 22, y: 0.2, z: 176, yaw: 0 },
      { x: 38, y: 0.2, z: 176, yaw: 0 }, { x: -40, y: 0.2, z: 164, yaw: 0.35 },
      { x: 54, y: 0.2, z: 164, yaw: -0.35 }, { x: -14, y: 0.2, z: 184, yaw: 0 },
      { x: 16, y: 0.2, z: 184, yaw: 0 }, { x: 30, y: 0.2, z: 166, yaw: 0 },
    ],
  };

  const bombSites = [
    { id: 'A', x: -116, y: 0, z: 18, radius: 8.0 },
    { id: 'B', x: 112, y: 0, z: -24, radius: 8.0 },
  ];

  return { districts, navNodes, infantrySpawns, teamSpawns, bombSites };
}

// =========================================================================
// LAYOUT 2: 城市街区 (URBAN CITY BLOCKS) — skyline & cyber
// =========================================================================
function _buildUrbanLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize) {
  boxes.push(makeBox(0, -2.0, 0, (halfSize + 24) * 2, 2.0, (halfSize + 24) * 2, t.ground, t.groundTex));
  addNaturalPerimeter(boxes, t, playHalf, 'urban');

  // Irregular T-Junction Street Network (every road terminates at a city block or T-junction!)
  [
    [-34, -142, 13, 98], [42, -138, 13, 102], [-2, -74, 152, 13],
    [-72, -18, 13, 128], [68, -14, 13, 132], [4, 58, 168, 13],
    [-128, 124, 13, 130], [126, 122, 13, 130], [-14, 132, 154, 13],
    [-136, -124, 104, 12], [134, -124, 104, 12], [0, -172, 136, 12], [0, 174, 136, 12],
  ].forEach(([rx, rz, rw, rd]) => {
    boxes.push(makeBox(rx, 0.02, rz, rw, 0.06, rd, t.road, TEX.TILE, 0, false));
  });

  // 1. TOWN SQUARE PLAZA (Center: [-52..+52, -52..+52]) — offset monument + 4 staggered kiosks/shops
  boxes.push(makeBox(4, 0, -4, 34, 0.45, 34, t.sidewalk, TEX.TILE));
  // Towering Clock / Neon Metro Spire Landmark at (+8, -8) breaking cross-plaza line of sight!
  boxes.push(makeBox(8, 0.45, -8, 11, 10, 11, t.wallMain, TEX.CONCRETE));
  boxes.push(makeBox(8, 10.45, -8, 8.2, 16, 8.2, t.wallSec, TEX.GLASS, Math.max(0.28, t.emissiveAccent * 0.7)));
  boxes.push(makeBox(8, 26.45, -8, 9.2, 1.8, 9.2, t.accent1, TEX.SOLID, 0.85));
  boxes.push(makeBox(8, 28.25, -8, 3.0, 8.5, 3.0, t.accent2, TEX.SOLID, 0.90));
  // 4 Staggered Plaza Corner Buildings & Cafe Kiosks (chopping plaza exits into T-junction turns)
  addEnterableBuilding(boxes, -34, -34, 18, 16, 3.8, 2, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 3.8, doorH: 3.1, upperDoors: { e: true, s: true }, parapet: true,
  });
  addEnterableBuilding(boxes, 36, -32, 18, 16, 3.8, 1, {
    wallCol: t.wallSec, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 3.8, doorH: 3.1, parapet: true, interiorCover: false,
  });
  addEnterableBuilding(boxes, -32, 34, 18, 16, 3.8, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 3.8, doorH: 3.1, parapet: true, interiorCover: false,
  });
  addEnterableBuilding(boxes, 34, 34, 20, 16, 3.8, 2, {
    wallCol: t.wallSec, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 3.8, doorH: 3.1, upperDoors: { w: true, n: true }, parapet: true,
  });
  addStairs(boxes, 51.2, 0, -27.5, 3.2, 3.8, 6.2, '-x', 9, t.overpass, TEX.METAL);
  addStairs(boxes, -47.2, 0, 29.5, 3.2, 3.8, 6.2, '+x', 9, t.overpass, TEX.METAL);
  // Plaza planters, monument baffle & transit bus breaking mid-plaza diagonal lines
  addVehicle(boxes, -10, 0.45, 16, 'x', 'bus', t.accent2, t.wallMain);
  boxes.push(makeBox(-12, 0.45, -10, 12.0, 4.4, 8.0, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(24, 0.45, 8, 6.0, 1.35, 3.2, t.wallSec, TEX.CONCRETE));

  // 2. COMMERCIAL HIGH STREET & CORNER CONVENIENCE STORES (North: [-96..+96, -188..-72])
  // Enterable Corner Convenience Store at (-14, -104) right on the T-junction (blocks N-S sightline!)
  addEnterableBuilding(boxes, -14, -104, 24, 18, 3.8, 2, {
    wallCol: t.resWall, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.2, doorH: 3.1, upperDoors: { e: true, w: true }, parapet: true,
  });
  // Glowing rooftop billboard sign over the convenience store
  boxes.push(makeBox(-14, 7.6, -95.2, 16, 3.8, 0.6, t.accent1, TEX.GLASS, Math.max(0.55, t.emissiveAccent), false));
  addStairs(boxes, -21.0, 0, -126.5, 3.4, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);

  // Commercial Department Block at (+42, -102) & NW Arcade Block at (-118, -150) & NE Hotel at (+118, -150)
  addEnterableBuilding(boxes, 62, -106, 26, 22, 3.8, 2, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.4, doorH: 3.1, parapet: true,
  });
  boxes.push(makeBox(62, 7.6, -95.2, 18, 4.2, 0.6, t.accent2, TEX.GLASS, Math.max(0.55, t.emissiveAccent), false));
  addEnterableBuilding(boxes, -120, -154, 34, 24, 3.8, 2, {
    wallCol: t.wallSec, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.6, doorH: 3.1, parapet: true,
  });
  addEnterableBuilding(boxes, 122, -154, 34, 24, 3.8, 2, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.6, doorH: 3.1, parapet: true,
  });
  // North Entrance Screen Building at (6, -148) protecting North spawn & creating a sharp street bend
  addEnterableBuilding(boxes, 6, -148, 32, 16, 3.8, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  addVehicle(boxes, -46, 0, -112, 'z', 'bus', t.accent1, t.wallMain);
  addVehicle(boxes, 22, 0, -76, 'x', 'car', t.accent3, t.wallMain);
  addVehicle(boxes, -68, 0, -154, 'x', 'van', t.wallMain, t.accent2);

  // 3. MULTI-LEVEL PARKING GARAGE (West: x in [-186..-76], z in [-72..+56])
  // Open-sided 2-Level Concrete Parking Deck at (-126, -6): ground y=0, deck2 y=3.8m, roof y=7.6m!
  const pgX = -126, pgZ = -6;
  boxes.push(makeBox(pgX, 3.35, pgZ, 44, 0.45, 36, t.overpass, TEX.CONCRETE)); // Level 2 deck
  // Roof deck split cleanly around the L2->Roof ramp shaft (x: pgX+7..pgX+13, z: pgZ-14.5..pgZ-3.5)
  boxes.push(makeBox(pgX - 7.5, 7.15, pgZ, 29, 0.45, 36, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(pgX + 17.5, 7.15, pgZ, 9, 0.45, 36, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(pgX + 10, 7.15, pgZ - 16.25, 6, 0.45, 3.5, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(pgX + 10, 7.15, pgZ + 7.25, 6, 0.45, 21.5, t.overpass, TEX.CONCRETE));
  // Parking support columns (wide open bays underneath for CQB around cars!)
  [-18, 0, 18].forEach((dx) => {
    [-15, 0, 15].forEach((dz) => {
      boxes.push(makeBox(pgX + dx, 0, pgZ + dz, 1.8, 7.2, 1.8, t.wallSec, TEX.CONCRETE));
    });
  });
  // Perimeter waist-high safety curbs on Level 2 & Roof (leaving wide ramp & stair gaps)
  boxes.push(makeBox(pgX - 21.6, 3.8, pgZ, 0.5, 1.0, 22, t.wallMain, TEX.CONCRETE));
  boxes.push(makeBox(pgX + 21.6, 3.8, pgZ, 0.5, 1.0, 22, t.wallMain, TEX.CONCRETE));
  boxes.push(makeBox(pgX - 21.6, 7.6, pgZ, 0.5, 1.0, 22, t.wallMain, TEX.CONCRETE));
  boxes.push(makeBox(pgX + 21.6, 7.6, pgZ, 0.5, 1.0, 22, t.wallMain, TEX.CONCRETE));
  // 2 Wide Vehicle Ramps (North -> Level 2, South -> Roof) + 2 Side Stairwells (4 access routes!)
  addStairs(boxes, pgX - 10, 0, pgZ - 29.0, 6.2, 3.8, 11.0, '+z', 10, t.overpass, TEX.CONCRETE);
  addStairs(boxes, pgX + 10, 0, pgZ + 29.0, 6.2, 3.8, 11.0, '-z', 10, t.overpass, TEX.CONCRETE);
  addStairs(boxes, pgX + 10, 3.8, pgZ - 14.0, 5.2, 3.8, 10.5, '+z', 10, t.overpass, TEX.CONCRETE);
  addStairs(boxes, pgX - 33.5, 0, pgZ + 12, 3.4, 7.6, 11.5, '+x', 19, t.overpass, TEX.METAL);
  // Parked cars on ground, level 2, and roof!
  addVehicle(boxes, pgX - 8, 0, pgZ + 6, 'x', 'car', t.accent3, t.wallMain);
  addVehicle(boxes, pgX + 8, 0, pgZ - 8, 'x', 'van', t.wallMain, t.accent1);
  addVehicle(boxes, pgX - 6, 3.8, pgZ - 6, 'x', 'car', t.accent2, t.wallMain);
  addVehicle(boxes, pgX + 4, 7.6, pgZ + 8, 'x', 'van', t.accent1, t.wallSec);
  // Adjacent West Strip Shops breaking outer West avenue sightline
  addEnterableBuilding(boxes, -174, -56, 22, 24, 3.8, 2, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: false }, doorW: 4.0, doorH: 3.1, parapet: true,
  });
  addEnterableBuilding(boxes, -172, 46, 24, 22, 3.8, 1, {
    wallCol: t.wallSec, wallTex: TEX.CONCRETE, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: false }, doorW: 4.0, doorH: 3.1, parapet: true,
  });

  // 4. METRO CONSTRUCTION ZONE (East: x in [+76..+188], z in [-72..+62])
  // Iconic Tower Crane Landmark (32m tall!) at (+128, +14)
  boxes.push(makeBox(128, 0, 14, 3.6, 30, 3.6, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(128, 28, 14, 46, 2.2, 2.6, t.accent1, TEX.METAL));
  boxes.push(makeBox(146, 26.5, 14, 5.5, 3.2, 3.5, t.wallSec, TEX.CONCRETE));
  // Unfinished 2-Story Concrete Frame Building at (+126, -24) with open scaffolding ramps
  boxes.push(makeBox(126, 3.4, -24, 34, 0.45, 24, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(126, 7.2, -24, 34, 0.45, 24, t.overpass, TEX.CONCRETE));
  [-15, 0, 15].forEach((dx) => {
    [-10, 10].forEach((dz) => boxes.push(makeBox(126 + dx, 0, -24 + dz, 1.8, 7.6, 1.8, t.wallSec, TEX.CONCRETE)));
  });
  boxes.push(makeBox(126, 0, -35.4, 22, 3.4, 0.8, t.wallMain, TEX.CONCRETE)); // Partial unfinished wall
  // Split L2 hazard wall cleanly around the center L2->L3 stair landing at x=126 + south scaffolding balcony!
  boxes.push(makeBox(118, 3.8, -12.6, 8, 2.0, 0.8, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(134, 3.8, -12.6, 8, 2.0, 0.8, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(126, 3.4, -8.25, 10, 0.45, 8.5, t.overpass, TEX.CONCRETE));
  addStairs(boxes, 100.5, 0, -24, 3.6, 3.8, 8.5, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 151.5, 0, -24, 3.6, 3.8, 8.5, '-x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, 126, 3.8, -4.5, 3.6, 3.8, 8.0, '-z', 10, t.overpass, TEX.METAL);
  // Construction hoardings, stacked pipes, dump truck & pit cover breaking E sightlines
  boxes.push(makeBox(98, 0, 18, 22, 3.2, 1.4, t.accent1, TEX.HAZARD));
  boxes.push(makeBox(166, 0, 16, 18, 5.2, 24, t.wallSec, TEX.CONCRETE));
  addVehicle(boxes, 148, 0, 40, 'x', 'truck', t.accent1, t.wallSec);
  boxes.push(makeBox(112, 0, 44, 6.0, 2.2, 3.2, t.crate, TEX.CRATE));

  // 5. RESIDENTIAL APARTMENTS (SW: x in [-188..-52], z in [+72..+188])
  const swApts = [
    { cx: -154, cz: 102, w: 24, d: 18 },
    { cx: -92, cz: 112, w: 24, d: 18 },
    { cx: -152, cz: 162, w: 26, d: 18 },
    { cx: -86, cz: 164, w: 24, d: 18 },
  ];
  swApts.forEach((a, idx) => {
    addEnterableBuilding(boxes, a.cx, a.cz, a.w, a.d, 3.6, 2, {
      wallCol: idx % 2 === 0 ? t.resWall : t.wallMain, wallTex: TEX.CONCRETE,
      trimCol: idx % 2 === 0 ? t.accent2 : t.accent1, roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true }, doorW: 3.6, doorH: 3.0,
      upperDoors: { n: true, s: true, e: true, w: true }, parapet: true,
    });
  });
  // Elevated 2nd-floor walkways + stair balconies
  boxes.push(makeBox(-123, 3.25, 108, 38, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-90, 3.25, 138, 3.6, 0.4, 38, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(-154, 3.25, 91.2, 14, 0.4, 3.6, t.overpass, TEX.CONCRETE));
  addStairs(boxes, -160.5, 0, 82.9, 3.2, 3.6, 6.5, '+z', 9, t.overpass, TEX.CONCRETE);
  addStairs(boxes, -74.0, 0, 118.0, 3.2, 7.2, 13.0, '-x', 18, t.overpass, TEX.METAL);
  addTree(boxes, -132, 0, 136, t.trunk, t.foliage);
  addTree(boxes, -176, 0, 132, t.trunk, t.foliage);
  addVehicle(boxes, -122, 0, 162, 'z', 'car', t.accent3, t.wallMain);

  // 6. BACKSTREET ALLEYWAYS (SE: x in [+52..+188], z in [+72..+188])
  const seShops = [
    { cx: 82, cz: 94, w: 18, d: 14, st: 2 },
    { cx: 118, cz: 88, w: 18, d: 14, st: 1 },
    { cx: 162, cz: 98, w: 20, d: 16, st: 2 },
    { cx: 86, cz: 132, w: 18, d: 14, st: 1 },
    { cx: 142, cz: 138, w: 20, d: 16, st: 2 },
    { cx: 92, cz: 168, w: 20, d: 14, st: 2 },
    { cx: 166, cz: 168, w: 20, d: 16, st: 1 },
  ];
  seShops.forEach((s, idx) => {
    addEnterableBuilding(boxes, s.cx, s.cz, s.w, s.d, 3.6, s.st, {
      wallCol: idx % 2 === 0 ? t.alleyWall : t.wallSec, wallTex: TEX.CONCRETE,
      trimCol: idx % 2 === 0 ? t.accent1 : t.accent3, roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true }, doorW: 3.5, doorH: 3.0,
      upperDoors: s.st >= 2 ? { n: true, s: true, e: true, w: true } : null, parapet: true, interiorCover: false,
    });
  });
  // Fire-escape alley bridges & street stairs (aligned to 0.28*span parapet openings!)
  boxes.push(makeBox(100, 3.25, 92, 18, 0.4, 3.4, t.overpass, TEX.METAL));
  boxes.push(makeBox(140, 3.25, 94, 28, 0.4, 3.4, t.overpass, TEX.METAL));
  boxes.push(makeBox(114, 3.25, 134, 38, 0.4, 3.4, t.overpass, TEX.METAL));
  addStairs(boxes, 113.0, 0, 74.5, 3.0, 3.6, 6.5, '+z', 9, t.overpass, TEX.METAL);
  addStairs(boxes, 70.5, 0, 136.0, 3.0, 3.6, 6.5, '+x', 9, t.overpass, TEX.METAL);
  addStairs(boxes, 166, 0, 153.5, 3.0, 3.6, 6.5, '+z', 9, t.overpass, TEX.METAL);

  // South Spawn Screen Building at (-10, +148) + staggered urban corner kiosks & metro entrances breaking long avenues!
  addEnterableBuilding(boxes, -10, 148, 32, 16, 3.8, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  [
    [-38, 0, 114, 18, 6.0, 12], [36, 0, 110, 18, 6.0, 12],
    [-162, 0, -106, 22, 6.5, 14], [166, 0, -106, 22, 6.5, 14],
    [-76, 0, -138, 16, 5.8, 10], [74, 0, -140, 16, 5.8, 10],   // Break North z=-136 straight E-W avenue!
    [-68, 0, -24, 16, 5.6, 12], [72, 0, -22, 16, 5.6, 12],     // Break Central z=-22 straight E-W avenue!
    [-82, 0, 34, 16, 5.6, 12], [76, 0, 44, 16, 5.6, 12],       // Break NW<->SE & NE<->SW diagonals!
    [-82, 0, -56, 14, 5.8, 12], [86, 0, -56, 16, 5.8, 12],
    [-46, 0, 150, 16, 5.4, 10], [48, 0, 150, 16, 5.4, 10],     // Break South avenue (clear of red[5]/red[6] at z=166!)
    [22, 0, -130, 14, 5.6, 10], [-48, 0, -148, 14, 5.6, 10],   // Shield North spawns from diagonal sniper leaks!
    [32, 0, 72, 14, 5.4, 10], [-36, 0, 72, 14, 5.4, 10],
    [16, 0.45, 22, 12, 4.4, 8], [18, 0, -82, 14, 5.6, 10],     // Seal last (6,-186)<->(22,166) spawn keyhole & mid diagonals!
    [-106, 0, -86, 16, 5.8, 10], [108, 0, -88, 16, 5.8, 10],
  ].forEach(([bx, by, bz, bw, bh, bd], idx) => {
    boxes.push(makeBox(bx, by, bz, bw, bh, bd, idx % 2 === 0 ? t.wallSec : t.wallMain, TEX.CONCRETE));
  });
  addVehicle(boxes, 6, 0, 96, 'x', 'bus', t.accent3, t.wallMain);

  [[-56, -56], [56, -56], [-56, 56], [56, 56]].forEach(([x, z]) => {
    jumpPads.push({ x, y: 0, z, power: 18.0 });
    boxes.push(makeBox(x, 0, z, 3.6, 0.28, 3.6, t.accent1, TEX.HAZARD, 0.55, false));
  });
  [
    [8, 22, -46], [8, 22, 46], [-126, 18, -6], [126, 18, -14],
    [-116, 18, 132], [124, 18, 132], [-66, 18, -124], [66, 18, -124],
  ].forEach(([x, y, z]) => boostRings.push({ x, y, z, radius: 5.0, cooldown: 0 }));

  const districts = [
    { id: 'square', name: '街心广场', sub: 'Town Square', minX: -56, maxX: 56, minZ: -56, maxZ: 56, color: '#fbbf24' },
    { id: 'commercial', name: '商业主街·便利店', sub: 'Commercial St', minX: -84, maxX: 96, minZ: -200, maxZ: -56, color: '#38bdf8' },
    { id: 'parking', name: '多层停车场', sub: 'Parking Deck', minX: -200, maxX: -56, minZ: -74, maxZ: 68, color: '#a78bfa' },
    { id: 'construction', name: '地铁施工区', sub: 'Construction', minX: 56, maxX: 200, minZ: -74, maxZ: 68, color: '#f97316' },
    { id: 'residential', name: '住宅小区', sub: 'Residential', minX: -200, maxX: -52, minZ: 68, maxZ: 200, color: '#34d399' },
    { id: 'alleys', name: '后街小巷', sub: 'Back Alleys', minX: 52, maxX: 200, minZ: 68, maxZ: 200, color: '#f472b6' },
    { id: 'nw_block', name: '西北商贸区', sub: 'NW Quarter', minX: -200, maxX: -84, minZ: -200, maxZ: -74, color: '#60a5fa' },
    { id: 'ne_block', name: '东北酒店区', sub: 'NE Quarter', minX: 96, maxX: 200, minZ: -200, maxZ: -74, color: '#60a5fa' },
    { id: 'south_ave', name: '南城枢纽街', sub: 'South Avenue', minX: -52, maxX: 52, minZ: 56, maxZ: 200, color: '#f87171' },
  ];

  const navNodes = wireNavGraph([
    [0, -48], [46, 0], [0, 52], [-50, 0], [-68, -68], [66, -68], [68, 66], [-64, 66],
    [-34, -124], [38, -124], [-18, -172], [32, -172], [-86, -126], [96, -126], [-164, -134], [164, -134],
    [-118, -48], [-126, 26], [-168, -8], [-82, -26],
    [116, 30], [126, -54], [176, -24], [84, 24],
    [-124, 86], [-124, 138], [-178, 134], [-64, 134], [-118, 182],
    [104, 72], [142, 74], [116, 114], [116, 158], [184, 132], [62, 134],
    [0, 122], [-22, 174], [24, 174],
  ], [
    [0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [0, 5], [1, 5], [1, 23], [2, 6], [2, 7], [3, 4], [3, 19],
    [4, 8], [5, 9], [8, 9], [8, 10], [9, 11], [10, 11], [8, 12], [9, 13], [12, 14], [13, 15],
    [12, 16], [14, 18], [16, 19], [16, 18], [18, 17], [17, 19], [17, 24],
    [13, 21], [15, 22], [21, 22], [21, 23], [22, 20], [23, 20], [20, 30], [23, 6],
    [7, 24], [24, 25], [25, 26], [25, 27], [25, 28], [26, 18], [27, 35], [28, 36],
    [6, 29], [29, 30], [29, 31], [30, 33], [31, 32], [31, 34], [32, 33], [32, 34], [34, 35], [32, 37],
    [2, 35], [35, 36], [35, 37], [36, 37],
  ]);

  const infantrySpawns = [
    { x: -24, y: 0.2, z: -176, yaw: 3.14 }, { x: 34, y: 0.2, z: -176, yaw: 3.14 },
    { x: -26, y: 0.2, z: 176, yaw: 0 }, { x: 26, y: 0.2, z: 176, yaw: 0 },
    { x: -168, y: 0.2, z: -136, yaw: 2.3 }, { x: -78, y: 0.2, z: -176, yaw: 2.8 },
    { x: 168, y: 0.2, z: -136, yaw: -2.3 }, { x: 82, y: 0.2, z: -176, yaw: -2.8 },
    { x: -182, y: 0.2, z: -12, yaw: 1.57 }, { x: 182, y: 0.2, z: -22, yaw: -1.57 },
    { x: -180, y: 0.2, z: 134, yaw: 0.8 }, { x: -118, y: 0.2, z: 184, yaw: 0.2 },
    { x: 184, y: 0.2, z: 132, yaw: -0.8 }, { x: 122, y: 0.2, z: 184, yaw: -0.2 },
    { x: -74, y: 0.2, z: 68, yaw: 0.8 }, { x: 74, y: 0.2, z: -68, yaw: -2.3 },
  ];

  const teamSpawns = {
    blue: [
      { x: -30, y: 0.2, z: -178, yaw: 3.14 }, { x: -14, y: 0.2, z: -178, yaw: 3.14 },
      { x: 2, y: 0.2, z: -178, yaw: 3.14 }, { x: 18, y: 0.2, z: -178, yaw: 3.14 },
      { x: 34, y: 0.2, z: -178, yaw: 3.14 }, { x: -46, y: 0.2, z: -166, yaw: 2.8 },
      { x: 52, y: 0.2, z: -166, yaw: -2.8 }, { x: -20, y: 0.2, z: -166, yaw: 3.14 },
      { x: 22, y: 0.2, z: -166, yaw: 3.14 }, { x: 6, y: 0.2, z: -186, yaw: 3.14 },
    ],
    red: [
      { x: -30, y: 0.2, z: 178, yaw: 0 }, { x: -14, y: 0.2, z: 178, yaw: 0 },
      { x: 2, y: 0.2, z: 178, yaw: 0 }, { x: 18, y: 0.2, z: 178, yaw: 0 },
      { x: 34, y: 0.2, z: 178, yaw: 0 }, { x: -46, y: 0.2, z: 166, yaw: 0.35 },
      { x: 52, y: 0.2, z: 166, yaw: -0.35 }, { x: -20, y: 0.2, z: 166, yaw: 0 },
      { x: 22, y: 0.2, z: 166, yaw: 0 }, { x: -4, y: 0.2, z: 186, yaw: 0 },
    ],
  };

  const bombSites = [
    { id: 'A', x: -118, y: 0, z: -48, radius: 8.0 },
    { id: 'B', x: 116, y: 0, z: 30, radius: 8.0 },
  ];

  return { districts, navNodes, infantrySpawns, teamSpawns, bombSites };
}

// =========================================================================
// LAYOUT 3: 山地村庄 (MOUNTAIN VILLAGE + MINE TUNNEL) — canyon & temple
// =========================================================================
function _buildMountainVillageLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize) {
  const ROCK = t.wallMain;
  const ROCK_DARK = t.wallSec;
  const GRASS_TERRACE = t.id === 'temple' ? [0.34, 0.52, 0.28] : [0.64, 0.44, 0.28];

  // Valley Floor + Natural Cliff Perimeter (14m rocky walls + cliff backdrop)
  boxes.push(makeBox(0, -2.0, 0, (halfSize + 24) * 2, 2.0, (halfSize + 24) * 2, t.ground, t.groundTex));
  addNaturalPerimeter(boxes, t, playHalf, 'mountain');

  // === MULTI-TIER MOUNTAIN TOPOGRAPHY (y = 0 -> 4.2m -> 8.4m -> 12.6m) ===
  // Tier 1 Plateau (y = 4.2m): Broad mid-slope shelf covering central belt z in [-78..+64], x in [-162..+162]
  boxes.push(makeBox(0, 0, -7, 324, 4.2, 142, GRASS_TERRACE, TEX.SANDSTONE));

  // Tier 2 Mountain Ridge (y = 8.4m): z in [-44..+32], x in [-86..+86]
  // SPLIT around x = -14 (tunnel width 6.4m: x in [-17.2..-10.8]) to create a REAL WALK-THROUGH MINE TUNNEL at y = 4.2m!
  // West Ridge Mass: x in [-86..-17.2] (w = 68.8, cx = -51.6)
  boxes.push(makeBox(-51.6, 4.2, -6, 68.8, 4.2, 76, ROCK, TEX.SANDSTONE));
  // East Ridge Mass: x in [-10.8..+86] (w = 96.8, cx = +37.6)
  boxes.push(makeBox(37.6, 4.2, -6, 96.8, 4.2, 76, ROCK, TEX.SANDSTONE));
  // Mine Tunnel Roof Slab bridging overhead (y = 7.8..8.4m -> 3.6m tunnel headroom!)
  boxes.push(makeBox(-14, 7.8, -6, 7.2, 0.6, 76, ROCK_DARK, TEX.SANDSTONE));
  // Mine Tunnel Timber Support Arches & Glowing Orange Lanterns every 16m!
  for (let tz = -38; tz <= 26; tz += 16) {
    boxes.push(makeBox(-16.9, 4.2, tz, 0.55, 3.6, 0.65, t.trunk, TEX.CRATE));
    boxes.push(makeBox(-11.1, 4.2, tz, 0.55, 3.6, 0.65, t.trunk, TEX.CRATE));
    boxes.push(makeBox(-14.0, 7.3, tz, 6.4, 0.5, 0.65, t.trunk, TEX.CRATE));
    boxes.push(makeBox(-14.0, 7.0, tz, 0.5, 0.4, 0.5, t.accent1, TEX.SOLID, 0.95, false));
  }
  // Ore cart cover inside tunnel (offset to side so players easily pass)
  boxes.push(makeBox(-15.5, 4.2, -14, 1.5, 1.3, 2.8, t.overpass, TEX.METAL));
  boxes.push(makeBox(-12.5, 4.2, 8, 1.5, 1.3, 2.8, t.overpass, TEX.METAL));

  // Tier 3 Summit Outpost Plateau (y = 12.6m): x in [-34..+38], z in [-28..+18]
  boxes.push(makeBox(2, 8.4, -5, 72, 4.2, 46, ROCK_DARK, TEX.SANDSTONE));

  // === CLIMBING RAMPS & STONE STAIRS (MULTIPLE ROUTES TO EVERY ELEVATION!) ===
  // 4 Wide Terraced Ramps climbing Valley (y = 0) -> Tier 1 Mid-Slope (y = 4.2m)
  addStairs(boxes, -108, 0, 76.0, 8.0, 4.2, 12.0, '-z', 11, ROCK_DARK, TEX.SANDSTONE); // SW Terrace Ramp
  addStairs(boxes, 108, 0, 76.0, 8.0, 4.2, 12.0, '-z', 11, ROCK_DARK, TEX.SANDSTONE);  // SE Terrace Ramp
  addStairs(boxes, -108, 0, -90.0, 8.0, 4.2, 12.0, '+z', 11, ROCK_DARK, TEX.SANDSTONE); // NW Forest Ramp
  addStairs(boxes, 108, 0, -90.0, 8.0, 4.2, 12.0, '+z', 11, ROCK_DARK, TEX.SANDSTONE);  // NE Forest Ramp
  addStairs(boxes, -14, 0, 76.0, 7.0, 4.2, 12.0, '-z', 11, ROCK_DARK, TEX.SANDSTONE);   // South Mine Approach
  addStairs(boxes, -14, 0, -90.0, 7.0, 4.2, 12.0, '+z', 11, ROCK_DARK, TEX.SANDSTONE);  // North Mine Approach
  // 2 Outer Flank Ramps from West/East trails onto Tier 1
  addStairs(boxes, -174.0, 0, -10, 6.4, 4.2, 12.0, '+x', 11, ROCK_DARK, TEX.SANDSTONE);
  addStairs(boxes, 174.0, 0, -10, 6.4, 4.2, 12.0, '-x', 11, ROCK_DARK, TEX.SANDSTONE);

  // 4 Independent Ramps climbing Tier 1 (y = 4.2m) -> Tier 2 Ridge (y = 8.4m)
  addStairs(boxes, -98.0, 4.2, 8, 6.0, 4.2, 12.0, '+x', 11, ROCK, TEX.SANDSTONE);
  addStairs(boxes, 98.0, 4.2, -18, 6.0, 4.2, 12.0, '-x', 11, ROCK, TEX.SANDSTONE);
  addStairs(boxes, 42, 4.2, 44.0, 6.0, 4.2, 12.0, '-z', 11, ROCK, TEX.SANDSTONE);
  addStairs(boxes, -54, 4.2, -56.0, 6.0, 4.2, 12.0, '+z', 11, ROCK, TEX.SANDSTONE);

  // 3 Independent Approaches climbing Tier 2 (y = 8.4m) -> Tier 3 Summit Outpost (y = 12.6m)
  addStairs(boxes, -46.0, 8.4, -4, 5.2, 4.2, 12.0, '+x', 11, t.overpass, TEX.SANDSTONE); // West Stone Steps
  addStairs(boxes, 50.0, 8.4, -4, 5.2, 4.2, 12.0, '-x', 11, t.overpass, TEX.SANDSTONE);  // East Switchback Steps
  addStairs(boxes, 10, 8.4, -40.0, 5.2, 4.2, 12.0, '+z', 11, t.overpass, TEX.SANDSTONE); // North Ridge Steps

  // 1. SUMMIT OUTPOST FORT (y = 12.6m) — Watchtower Landmark + sightline-limiting rocks & fort walls!
  addEnterableBuilding(boxes, 4, -6, 22, 18, 3.8, 1, {
    baseY: 12.6, wallCol: t.wallMain, wallTex: TEX.SANDSTONE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.0, doorH: 3.0, parapet: true,
  });
  // Summit Watchtower Landmark (reaches y = 32m, visible over trees & ridges for orientation)
  boxes.push(makeBox(10, 16.4, -10, 6.5, 11.5, 6.5, t.wallSec, TEX.SANDSTONE));
  boxes.push(makeBox(10, 27.9, -10, 8.2, 1.4, 8.2, t.accent1, TEX.SANDSTONE, 0.25));
  boxes.push(makeBox(10, 29.3, -10, 2.4, 3.2, 2.4, t.accent2, TEX.SOLID, 0.90));
  // Sightline-limiting summit boulders & trees (prevents summit snipers from shooting valley spawns!)
  addBoulder(boxes, -24, 12.6, 12, 9.0, 5.2, 7.0, ROCK);
  addBoulder(boxes, 28, 12.6, 12, 9.0, 5.0, 7.0, ROCK);
  addBoulder(boxes, -22, 12.6, -22, 8.5, 4.8, 7.0, ROCK);
  addBoulder(boxes, 28, 12.6, -20, 8.5, 5.2, 7.0, ROCK);
  addTree(boxes, -10, 12.6, 14, t.trunk, t.foliage, 0.9);
  addTree(boxes, 24, 12.6, -4, t.trunk, t.foliage, 0.9);

  // 2. MID-SLOPE HILLSIDE HOUSES (Tier 1 y = 4.2m & Tier 2 y = 8.4m)
  [
    [-126, 4.2, -38, 18, 14], [-134, 4.2, 22, 20, 16],
    [126, 4.2, -38, 18, 14], [134, 4.2, 22, 20, 16],
    [-64, 8.4, 12, 16, 14], [64, 8.4, 8, 16, 14],
  ].forEach(([hx, hy, hz, hw, hd], idx) => {
    addEnterableBuilding(boxes, hx, hz, hw, hd, 3.6, 1, {
      baseY: hy, wallCol: idx % 2 === 0 ? t.resWall : t.wallMain, wallTex: TEX.SANDSTONE,
      trimCol: t.accent1, roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true }, doorW: 3.6, doorH: 3.0, parapet: true, interiorCover: false,
    });
  });
  // Huge mid-slope rock formations & trees chopping lateral sightlines across Tier 1
  addBoulder(boxes, -78, 4.2, -52, 14, 7.2, 12, ROCK);
  addBoulder(boxes, 78, 4.2, -52, 14, 7.2, 12, ROCK);
  addBoulder(boxes, -72, 4.2, 44, 14, 6.8, 12, ROCK);
  addBoulder(boxes, 76, 4.2, 44, 14, 6.8, 12, ROCK);
  addBoulder(boxes, -148, 4.2, -6, 12, 6.0, 16, ROCK_DARK);
  addBoulder(boxes, 148, 4.2, -6, 12, 6.0, 16, ROCK_DARK);

  // 3. SOUTH FOOTHILL VILLAGE (y = 0, z in [+92..+190]) — staggered stone cottages, fences, carts & trees!
  [
    [-142, 128, 18, 14], [-82, 142, 20, 16], [-22, 126, 22, 16],
    [42, 134, 20, 16], [108, 142, 20, 16], [156, 126, 18, 14],
    [-124, 170, 20, 14], [128, 172, 20, 14],
  ].forEach(([vx, vz, vw, vd], idx) => {
    addEnterableBuilding(boxes, vx, vz, vw, vd, 3.6, idx % 3 === 0 ? 2 : 1, {
      wallCol: idx % 2 === 0 ? t.resWall : t.alleyWall, wallTex: TEX.SANDSTONE,
      trimCol: idx % 2 === 0 ? t.accent1 : t.accent2, roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true }, doorW: 3.6, doorH: 3.0, parapet: true, interiorCover: false,
    });
  });
  // Village courtyard stone walls, well & market carts breaking foothill sightlines
  boxes.push(makeBox(12, 0, 108, 20, 3.2, 4.0, ROCK_DARK, TEX.SANDSTONE));
  boxes.push(makeBox(-52, 0, 106, 18, 3.0, 4.0, ROCK_DARK, TEX.SANDSTONE));
  boxes.push(makeBox(74, 0, 108, 18, 3.0, 4.0, ROCK_DARK, TEX.SANDSTONE));
  boxes.push(makeBox(8, 0, 152, 6.0, 1.4, 6.0, ROCK, TEX.SANDSTONE)); // Village stone well

  // 4. NORTH FOREST VALLEY & LOGGING CAMP (y = 0, z in [-190..-102])
  [
    [-144, -134, 18, 14], [-80, -142, 20, 16], [14, -134, 22, 16],
    [82, -142, 20, 16], [148, -134, 18, 14], [-42, -166, 20, 14], [48, -166, 20, 14],
  ].forEach(([vx, vz, vw, vd], idx) => {
    addEnterableBuilding(boxes, vx, vz, vw, vd, 3.6, 1, {
      wallCol: idx % 2 === 0 ? t.wallMain : t.alleyWall, wallTex: TEX.SANDSTONE,
      trimCol: t.accent2, roofCol: t.roof,
      doors: { n: true, s: true, e: true, w: true }, doorW: 3.6, doorH: 3.0, parapet: true, interiorCover: false,
    });
  });

  // Dense Mountain Forest Groves & Giant Cliff Boulders dividing North/South/Flank trails!
  const boulders = [
    [-46, 0, -118, 14, 6.5, 10], [46, 0, -118, 14, 6.5, 10], [-116, 0, -164, 16, 8.0, 14],
    [118, 0, -164, 16, 8.0, 14], [-182, 0, -64, 14, 9.0, 22], [182, 0, -64, 14, 9.0, 22],
    [-182, 0, 66, 14, 9.0, 22], [182, 0, 66, 14, 9.0, 22], [-54, 0, 164, 14, 6.5, 10],
    [68, 0, 164, 14, 6.5, 10],
    // Break straight far-west & far-east flank trails (x = ±174) into winding mountain paths!
    [-174, 0, -44, 11, 7.5, 12], [-174, 0, 44, 11, 7.5, 12],
    [174, 0, -44, 11, 7.5, 12], [174, 0, 44, 11, 7.5, 12],
    // Break straight N/S valley rim avenues (z = ±176) & mid-slope diagonals!
    [-54, 0, -178, 14, 6.8, 10], [54, 0, -178, 14, 6.8, 10],
    [-54, 0, 180, 14, 6.8, 10], [54, 0, 180, 14, 6.8, 10],
    [-42, 4.2, 54, 12, 6.2, 10], [44, 4.2, -56, 12, 6.2, 10],
    [42, 0, 96, 16, 6.2, 10], [-42, 0, -96, 16, 6.2, 10],
  ];
  boulders.forEach(([x, y, z, w, h, d]) => addBoulder(boxes, x, y, z, w, h, d, ROCK));

  const trees = [
    [-164, 0, -112], [-112, 0, -118], [-24, 0, -114], [52, 0, -144], [116, 0, -118], [168, 0, -114],
    [-162, 0, -162], [-14, 0, -162], [164, 0, -162], [-164, 0, 104], [-108, 0, 114], [18, 0, 128],
    [82, 0, 124], [166, 0, 152], [-162, 0, 166], [-116, 4.2, -10], [116, 4.2, -10],
    [-112, 4.2, 42], [112, 4.2, 42], [-46, 4.2, 46], [56, 4.2, -52],
  ];
  trees.forEach(([tx, ty, tz]) => addTree(boxes, tx, ty, tz, t.trunk, t.foliage, 1.15));

  [[-108, 4.2, 10], [108, 4.2, 10], [-14, 4.2, 54], [-14, 4.2, -62]].forEach(([x, y, z]) => {
    jumpPads.push({ x, y, z, power: 18.0 });
    boxes.push(makeBox(x, y, z, 3.6, 0.28, 3.6, t.accent1, TEX.HAZARD, 0.55, false));
  });
  [
    [4, 24, -6], [-64, 18, -6], [64, 18, -6], [0, 16, -104], [0, 16, 104],
    [-124, 16, -104], [124, 16, -104], [-124, 16, 104], [124, 16, 104],
  ].forEach(([x, y, z]) => boostRings.push({ x, y, z, radius: 5.2, cooldown: 0 }));

  const districts = [
    { id: 'summit', name: '山顶据点', sub: 'Summit Outpost', minX: -54, maxX: 54, minZ: -44, maxZ: 32, color: '#fbbf24' },
    { id: 'mine', name: '废弃矿洞隧道', sub: 'Mine Tunnel', minX: -24, maxX: -4, minZ: -64, maxZ: 54, color: '#f97316' },
    { id: 'west_slope', name: '西山腰村落', sub: 'West Hillside', minX: -200, maxX: -54, minZ: -78, maxZ: 64, color: '#a78bfa' },
    { id: 'east_slope', name: '东山腰梯田', sub: 'East Terraces', minX: 54, maxX: 200, minZ: -78, maxZ: 64, color: '#a78bfa' },
    { id: 'south_village', name: '山脚南村', sub: 'Foothill Village', minX: -200, maxX: 200, minZ: 64, maxZ: 200, color: '#34d399' },
    { id: 'north_forest', name: '北谷林间营地', sub: 'Forest Trails', minX: -200, maxX: 200, minZ: -200, maxZ: -78, color: '#38bdf8' },
  ];

  const navNodes = wireNavGraph([
    // South Valley (0..6, y = 0)
    [-14, 92, 0], [-108, 92, 0], [108, 92, 0], [-164, 146, 0], [-54, 148, 0], [64, 148, 0], [166, 148, 0],
    // North Valley (7..13, y = 0)
    [-14, -104, 0], [-108, -104, 0], [108, -104, 0], [-164, -154, 0], [-16, -154, 0], [64, -154, 0], [166, -154, 0],
    // Tier 1 Mid-Slope & Mine Entries (14..21, y = 4.2m)
    [-14, 48, 4.2], [-14, -54, 4.2], [-108, 48, 4.2], [-108, -16, 4.2], [-108, -54, 4.2], [108, 48, 4.2], [108, -16, 4.2], [108, -54, 4.2],
    // Tier 2 Ridge & Outer Flank Trails (22..27)
    [-54, 0, 8.4], [54, 0, 8.4], [4, -36, 8.4], [4, 24, 8.4], [-182, 0, 0], [182, 0, 0],
  ], [
    [0, 1], [0, 2], [0, 4], [0, 5], [1, 3], [1, 4], [2, 5], [2, 6], [3, 4], [4, 5], [5, 6],
    [7, 8], [7, 9], [7, 11], [7, 12], [8, 10], [8, 11], [9, 12], [9, 13], [10, 11], [11, 12], [12, 13],
    [0, 14], [7, 15], [14, 15], // Straight through the Mine Tunnel!
    [1, 16], [16, 17], [17, 18], [18, 8], [16, 14], [18, 15],
    [2, 19], [19, 20], [20, 21], [21, 9], [19, 14], [21, 15],
    [17, 22], [18, 22], [20, 23], [21, 23], [22, 24], [22, 25], [23, 24], [23, 25], [24, 15], [25, 19],
    [3, 26], [26, 17], [26, 10], [6, 27], [27, 20], [27, 13],
  ]);

  const infantrySpawns = [
    { x: -16, y: 0.2, z: -178, yaw: 3.14 }, { x: 24, y: 0.2, z: -178, yaw: 3.14 },
    { x: -18, y: 0.2, z: 178, yaw: 0 }, { x: 24, y: 0.2, z: 178, yaw: 0 },
    { x: -174, y: 0.2, z: -146, yaw: 2.3 }, { x: -84, y: 0.2, z: -176, yaw: 2.9 },
    { x: 174, y: 0.2, z: -146, yaw: -2.3 }, { x: 86, y: 0.2, z: -176, yaw: -2.9 },
    { x: -174, y: 0.2, z: 146, yaw: 0.8 }, { x: -86, y: 0.2, z: 176, yaw: 0.2 },
    { x: 174, y: 0.2, z: 146, yaw: -0.8 }, { x: 86, y: 0.2, z: 176, yaw: -0.2 },
    { x: -108, y: 4.4, z: 46, yaw: 0.5 }, { x: 108, y: 4.4, z: -52, yaw: -2.6 },
    { x: -182, y: 0.2, z: -10, yaw: 1.57 }, { x: 182, y: 0.2, z: -10, yaw: -1.57 },
  ];

  const teamSpawns = {
    blue: [
      { x: -26, y: 0.2, z: -180, yaw: 3.14 }, { x: -12, y: 0.2, z: -180, yaw: 3.14 },
      { x: 4, y: 0.2, z: -180, yaw: 3.14 }, { x: 20, y: 0.2, z: -180, yaw: 3.14 },
      { x: 34, y: 0.2, z: -180, yaw: 3.14 }, { x: -64, y: 0.2, z: -176, yaw: 2.9 },
      { x: 68, y: 0.2, z: -176, yaw: -2.9 }, { x: -10, y: 0.2, z: -158, yaw: 3.14 },
      { x: 14, y: 0.2, z: -158, yaw: 3.14 }, { x: -86, y: 0.2, z: -168, yaw: 2.6 },
    ],
    red: [
      { x: -26, y: 0.2, z: 180, yaw: 0 }, { x: -12, y: 0.2, z: 180, yaw: 0 },
      { x: 4, y: 0.2, z: 180, yaw: 0 }, { x: 20, y: 0.2, z: 180, yaw: 0 },
      { x: 34, y: 0.2, z: 180, yaw: 0 }, { x: -66, y: 0.2, z: 178, yaw: 0.3 },
      { x: 84, y: 0.2, z: 178, yaw: -0.3 }, { x: -14, y: 0.2, z: 162, yaw: 0 },
      { x: 26, y: 0.2, z: 162, yaw: 0 }, { x: -84, y: 0.2, z: 168, yaw: 0.5 },
    ],
  };

  const bombSites = [
    { id: 'A', x: -108, y: 4.2, z: -16, radius: 8.0 },
    { id: 'B', x: 108, y: 4.2, z: -16, radius: 8.0 },
  ];

  return { districts, navNodes, infantrySpawns, teamSpawns, bombSites };
}

// =========================================================================
// LAYOUT 4: 大型港口与货船 (LARGE HARBOR & BOARDABLE CARGO SHIP) — cargo & carrier
// =========================================================================
function _buildHarborLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize) {
  // Dockyard Concrete Floor (x in [-224..+116]) + Deep Ocean Surface (x in [+116..+244])!
  boxes.push(makeBox(-54, -2.0, 0, 340, 2.0, (halfSize + 24) * 2, t.ground, t.groundTex));
  // Vivid Ocean Water Basin around the Cargo Ship (playable deck sits above water at y = 3.6m; quay wall prevents falling in!)
  boxes.push(makeBox(180, -2.2, 0, 140, 0.8, (halfSize + 24) * 2, [0.10, 0.34, 0.56], TEX.TILE, 0.08, false));
  // Waterline collision floor right below ship hull so nothing ever falls into the abyss
  boxes.push(makeBox(158, -2.0, 0, 88, 2.0, (halfSize + 24) * 2, [0.14, 0.28, 0.42], TEX.METAL));
  addNaturalPerimeter(boxes, t, playHalf, 'harbor');

  // Quay edge seawall safety rail along x = 115 (with 3 wide boarding gaps at the 3 Ship Gangways!)
  boxes.push(makeBox(115, 0, -148, 1.4, 1.35, 98, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(115, 0, -45, 1.4, 1.35, 48, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(115, 0, 20, 1.4, 1.35, 48, t.overpass, TEX.CONCRETE));
  boxes.push(makeBox(115, 0, 134, 1.4, 1.35, 130, t.overpass, TEX.CONCRETE));

  // === 1. BOARDABLE 156m GIANT CARGO FREIGHTER SHIP (x in [126..168], z in [-96..+72]) ===
  const shipX = 148;
  // Steel Ship Hull & Walkable Main Cargo Deck (y = 3.6m, 40m wide x 162m long!)
  boxes.push(makeBox(shipX, 0, -12, 40, 3.6, 162, [0.22, 0.26, 0.32], TEX.METAL));
  // Red waterline hull stripe + pointed bow block
  boxes.push(makeBox(shipX - 20.1, 0.6, -12, 0.3, 1.8, 162, [0.76, 0.20, 0.16], TEX.SOLID, 0, false));
  boxes.push(makeBox(shipX, 0, -101, 26, 4.4, 16, [0.24, 0.28, 0.34], TEX.METAL)); // Raised forecastle bow!
  // Ship outer gunwale bulwark walls (keeps players safely on ship deck!)
  boxes.push(makeBox(shipX + 19.6, 3.6, -12, 0.8, 1.3, 162, t.wallMain, TEX.METAL));
  boxes.push(makeBox(shipX, 3.6, 68.6, 40, 1.3, 0.8, t.wallMain, TEX.METAL));
  // 3 Wide Boarding Gangways / Ramps from Quay Pier (x = 114, y = 0) -> Ship Main Deck (x = 128, y = 3.6m)!
  addStairs(boxes, 114.5, 0, -78, 5.4, 3.6, 13.5, '+x', 10, t.overpass, TEX.METAL); // Bow Gangway
  addStairs(boxes, 114.5, 0, -12, 5.4, 3.6, 13.5, '+x', 10, t.overpass, TEX.METAL); // Midship Gangway
  addStairs(boxes, 114.5, 0, 52, 5.4, 3.6, 13.5, '+x', 10, t.overpass, TEX.METAL);  // Stern Gangway

  // Ship Deck Containers (creating CQB cover aboard the freighter, leaving clear Bomb Site B deck at (146, 3.6, -16)!)
  const cCols = [t.accent2, t.accent3, t.accent1, t.whWall];
  addContainer(boxes, 138, 3.6, -64, 'z', cCols[0]);
  addContainer(boxes, 158, 3.6, -64, 'z', cCols[1]);
  addContainer(boxes, 158, 6.8, -64, 'z', cCols[2]);
  addContainer(boxes, 158, 3.6, -34, 'x', cCols[3]);
  addContainer(boxes, 136, 3.6, -38, 'x', cCols[1]);
  addContainer(boxes, 138, 3.6, 14, 'z', cCols[2]);
  addContainer(boxes, 158, 3.6, 16, 'z', cCols[0]);
  addContainer(boxes, 158, 6.8, 16, 'z', cCols[3]);

  // Aft Ship Superstructure & Command Bridge Tower (at shipX=148, z=+48, y=3.6 -> 11.6m + 28m radar mast!)
  addEnterableBuilding(boxes, shipX, 46, 30, 20, 3.8, 2, {
    baseY: 3.6, wallCol: [0.84, 0.87, 0.90], wallTex: TEX.METAL, trimCol: t.accent1, roofCol: t.overpass,
    doors: { n: true, s: true, e: false, w: true }, doorW: 4.2, doorH: 3.0, upperDoors: { n: true, w: true }, parapet: true,
  });
  // Navigation Bridge Windows & Funnel Smokestack Landmark
  boxes.push(makeBox(shipX, 8.6, 35.8, 24, 2.2, 0.4, [0.20, 0.82, 0.96], TEX.GLASS, 0.45, false));
  boxes.push(makeBox(shipX + 4, 11.2, 50, 7.0, 12.5, 9.0, t.accent2, TEX.METAL));
  boxes.push(makeBox(shipX - 5, 11.2, 42, 2.2, 16.0, 2.2, t.overpass, TEX.METAL));
  boxes.push(makeBox(shipX - 5, 23.0, 42, 10.0, 1.4, 1.4, [0.94, 0.96, 0.98], TEX.SOLID, 0.35));
  // Dual stairs climbing onto the Ship Bridge Roof (y = 3.6 -> 11.2m)
  addStairs(boxes, shipX - 8.5, 3.6, 22.5, 3.4, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);
  addStairs(boxes, shipX + 8.5, 3.6, 22.5, 3.4, 7.6, 13.5, '+z', 19, t.overpass, TEX.METAL);

  // Secondary Moored Barge / Tugboat in the South Harbor Basin (natural waterfront framing!)
  boxes.push(makeBox(154, 0, 138, 28, 3.2, 68, [0.30, 0.35, 0.42], TEX.METAL));
  boxes.push(makeBox(154, 3.2, 152, 14, 7.0, 16, t.wallMain, TEX.METAL));

  // === 2. QUAY PIER & 3 TOWERING GANTRY CRANES (x in [52..114]) ===
  [-104, -16, 72].forEach((cz, idx) => {
    boxes.push(makeBox(66, 0, cz, 4.4, 24, 4.4, t.accent1, TEX.HAZARD));
    boxes.push(makeBox(110, 0, cz, 4.4, 24, 4.4, t.accent1, TEX.HAZARD));
    boxes.push(makeBox(104, 21.5, cz, 96, 2.8, 3.6, t.accent1, TEX.METAL)); // Boom reaching right over the Cargo Ship!
    boxes.push(makeBox(92, 17.5, cz, 5.6, 4.0, 4.8, t.accent2, TEX.GLASS, 0.25));
    // Heavy crane control shacks & trucks breaking pier sightlines!
    boxes.push(makeBox(86, 0, cz + (idx % 2 === 0 ? 18 : -18), 16, 4.8, 8.0, t.wallSec, TEX.METAL));
  });
  addVehicle(boxes, 88, 0, -56, 'z', 'truck', t.crate, t.accent1);
  addVehicle(boxes, 88, 0, 28, 'z', 'truck', t.accent2, t.wallMain);
  addVehicle(boxes, 86, 0, 124, 'x', 'truck', t.wallSec, t.accent1);

  // === 3. TWISTING S-CURVE CONTAINER YARD (Center & South-Center: x in [-66..+54], z in [-72..+184]) ===
  const yardContainers = [
    [-34, 0, -56, 'x', 0], [-34, 3.2, -56, 'x', 1], [6, 0, -58, 'z', 2], [38, 0, -54, 'x', 3], [38, 3.2, -54, 'x', 0],
    [-44, 0, -24, 'z', 1], [-12, 0, -22, 'x', 2], [-12, 3.2, -22, 'x', 3], [-12, 6.4, -22, 'x', 0],
    [24, 0, -18, 'z', 1], [24, 3.2, -18, 'z', 2], [-34, 0, 14, 'x', 3], [-34, 3.2, 14, 'x', 0],
    [2, 0, 16, 'x', 1], [36, 0, 18, 'z', 2], [36, 3.2, 18, 'z', 3],
    [-46, 0, 52, 'z', 0], [-14, 0, 54, 'x', 1], [-14, 3.2, 54, 'x', 2], [22, 0, 56, 'x', 3],
    [-32, 0, 92, 'x', 2], [-32, 3.2, 92, 'x', 0], [8, 0, 96, 'z', 1], [42, 0, 94, 'x', 3], [42, 3.2, 94, 'x', 2],
    [-44, 0, 132, 'z', 1], [-8, 0, 134, 'x', 0], [-8, 3.2, 134, 'x', 3], [28, 0, 130, 'z', 2],
    [-26, 0, 166, 'x', 3], [16, 0, 168, 'x', 1], [56, 0, 164, 'x', 0],
    // Extra sightline-breaking staggered stacks sealing N-S yard & pier straightaways (x ≈ -50, +12, +30, +62, +96)!
    [-52, 0, -40, 'x', 2], [-52, 3.2, -40, 'x', 0],
    [-52, 0, 28, 'x', 1], [-52, 3.2, 28, 'x', 3],
    [16, 0, -40, 'x', 0], [16, 3.2, -40, 'x', 2],
    [32, 0, -34, 'x', 3], [32, 3.2, -34, 'x', 1],
    [34, 0, 42, 'x', 0], [34, 3.2, 42, 'x', 2],
    [60, 0, -68, 'x', 1], [60, 3.2, -68, 'x', 3],
    [58, 0, 14, 'x', 2], [58, 3.2, 14, 'x', 0],
    [58, 0, 126, 'x', 3], [58, 3.2, 126, 'x', 1],
    [94, 0, -124, 'x', 0], [94, 3.2, -124, 'x', 2],   // Breaks straight x=96 pier corridor!
    [94, 0, -34, 'x', 1], [94, 3.2, -34, 'x', 3],     // Between Bow & Midship gangways
    [94, 0, 96, 'x', 2], [94, 3.2, 96, 'x', 0],       // Between Stern gangway & South Quay
    [96, 0, 150, 'x', 3], [96, 3.2, 150, 'x', 1],
    [-12, 0, -104, 'x', 1], [-12, 3.2, -104, 'x', 0], // Breaks North Customs E-W lane (z=-121)
    [48, 0, -102, 'x', 2], [48, 3.2, -102, 'x', 3],
    [22, 0, 150, 'x', 0], [22, 3.2, 150, 'x', 2],
    [-12, 0, 164, 'x', 2], [-12, 3.2, 164, 'x', 1],
    [10, 0, -4, 'x', 1], [10, 3.2, -4, 'x', 3],       // Seals last (-66,-176)<->(86,176) spawn LOS!
    [-16, 0, -86, 'x', 0], [-16, 3.2, -86, 'x', 2],   // Breaks NW<->SE diagonal through container yard
    [66, 0, -110, 'x', 3], [66, 3.2, -110, 'x', 1],   // Breaks NE crane pier diagonal
    [68, 0, 92, 'x', 0], [68, 3.2, 92, 'x', 2],       // Breaks SE pier<->yard diagonal
    [-68, 0, -106, 'x', 2], [-68, 3.2, -106, 'x', 0], // Breaks NW office<->yard diagonal
  ];
  yardContainers.forEach(([cx, cy, cz, o, ci]) => addContainer(boxes, cx, cy, cz, o, cCols[ci]));
  // 4 Stairs & 2 Elevated Catwalks over the Container Yard
  addStairs(boxes, 6, 0, -46.8, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  addStairs(boxes, 2, 0, 23.7, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  addStairs(boxes, 8, 0, 107.0, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  addStairs(boxes, -46, 0, 63.0, 3.2, 3.2, 6.0, '-z', 8, t.overpass, TEX.METAL);
  boxes.push(makeBox(-16, 3.0, 15, 32, 0.35, 3.2, t.overpass, TEX.METAL));
  boxes.push(makeBox(16, 3.0, 55, 32, 0.35, 3.2, t.overpass, TEX.METAL));

  // === 4. PORT TRANSIT WAREHOUSES (West: x in [-188..-72], z in [-96..+82]) ===
  addEnterableBuilding(boxes, -126, -62, 42, 26, 4.0, 2, {
    wallCol: t.whWall, wallTex: TEX.METAL, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.2, doorH: 3.3,
    upperDoors: { e: true, s: true }, mezzanine: 'n', parapet: true, interiorCover: true,
  });
  addStairs(boxes, -144.2, 0, -69.8, 3.2, 4.0, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -107.8, 0, -69.8, 3.2, 4.0, 6.2, '-x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -137.5, 0, -88.5, 3.8, 8.0, 13.5, '+z', 20, t.overpass, TEX.METAL);

  addEnterableBuilding(boxes, -124, 34, 38, 26, 4.0, 2, {
    wallCol: t.indWall, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.0, doorH: 3.3,
    upperDoors: { n: true, e: true }, mezzanine: 's', parapet: true, interiorCover: true,
  });
  addStairs(boxes, -140.2, 0, 41.8, 3.2, 4.0, 6.2, '+x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -107.8, 0, 41.8, 3.2, 4.0, 6.2, '-x', 10, t.overpass, TEX.METAL);
  addStairs(boxes, -134.5, 0, 60.5, 3.8, 8.0, 13.5, '-z', 20, t.overpass, TEX.METAL);
  // Overhead cargo bridge connecting North & South Port Warehouses
  boxes.push(makeBox(-114, 7.5, -14, 4.6, 0.55, 70, t.overpass, TEX.METAL));
  // Sightline-blocking warehouse dock walls & trucks
  boxes.push(makeBox(-174, 0, -14, 18, 6.2, 26, t.wallSec, TEX.METAL));
  boxes.push(makeBox(-70, 0, -96, 16, 5.8, 12, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(-72, 0, 74, 16, 5.8, 12, t.wallSec, TEX.CONCRETE));
  addVehicle(boxes, -82, 0, -44, 'z', 'truck', t.accent3, t.wallMain);
  addVehicle(boxes, -82, 0, 14, 'z', 'truck', t.crate, t.accent2);

  // === 5. PORT AUTHORITY OFFICE & CUSTOMS YARD (North & NW: z in [-188..-108]) ===
  addEnterableBuilding(boxes, -112, -148, 34, 22, 3.8, 2, {
    wallCol: t.resWall, wallTex: TEX.CONCRETE, trimCol: t.accent2, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.4, doorH: 3.1, parapet: true,
  });
  // Harbor Control Tower atop Port Office
  boxes.push(makeBox(-112, 7.6, -148, 10, 14, 10, t.wallMain, TEX.CONCRETE));
  boxes.push(makeBox(-112, 16.5, -148, 10.6, 3.2, 10.6, [0.22, 0.84, 0.96], TEX.GLASS, 0.45, false));
  boxes.push(makeBox(-112, 21.6, -148, 3.0, 6.0, 3.0, t.accent1, TEX.SOLID, 0.85));
  addStairs(boxes, -121.5, 0, -123.5, 3.6, 7.6, 13.5, '-z', 19, t.overpass, TEX.METAL);

  // Customs Inspection Hall & North Gate Screen (hides North spawns from Container Yard!)
  addEnterableBuilding(boxes, -16, -138, 32, 18, 3.8, 1, {
    wallCol: t.wallMain, wallTex: TEX.CONCRETE, trimCol: t.accent1, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 4.8, doorH: 3.2, parapet: true,
  });
  boxes.push(makeBox(46, 0, -142, 26, 6.0, 14, t.wallSec, TEX.METAL));
  boxes.push(makeBox(-64, 0, -126, 16, 5.2, 12, t.wallSec, TEX.CONCRETE));
  boxes.push(makeBox(16, 0, -142, 12, 5.4, 12, t.wallSec, TEX.METAL));

  // === 6. SOUTH SHIPYARD & REPAIR HALL (SW: x in [-188..-68], z in [+96..+188]) ===
  addEnterableBuilding(boxes, -124, 134, 36, 24, 4.0, 1, {
    wallCol: t.indWall, wallTex: TEX.METAL, trimCol: t.accent3, roofCol: t.roof,
    doors: { n: true, s: true, e: true, w: true }, doorW: 5.0, doorH: 3.3, parapet: true,
  });
  boxes.push(makeBox(-172, 0, 152, 20, 7.5, 24, t.wallSec, TEX.METAL));
  boxes.push(makeBox(-72, 0, 154, 18, 6.0, 16, t.wallMain, TEX.CONCRETE));
  addVehicle(boxes, -96, 0, 96, 'x', 'truck', t.accent1, t.wallSec);

  [[-78, -14], [64, -22], [136, 3.6, -50], [-82, 92]].forEach((p) => {
    const x = p[0], y = p.length === 3 ? p[1] : 0, z = p.length === 3 ? p[2] : p[1];
    jumpPads.push({ x, y, z, power: 18.0 });
    boxes.push(makeBox(x, y, z, 3.6, 0.28, 3.6, t.accent1, TEX.HAZARD, 0.55, false));
  });
  [
    [148, 18, -12], [148, 22, 46], [88, 18, -16], [88, 18, 72],
    [-12, 16, 16], [-126, 18, -14], [-112, 20, -148], [-124, 16, 134],
  ].forEach(([x, y, z]) => boostRings.push({ x, y, z, radius: 5.2, cooldown: 0 }));

  const districts = [
    { id: 'ship', name: '巨型停靠货船', sub: 'Cargo Freighter', minX: 118, maxX: 200, minZ: -116, maxZ: 88, color: '#fbbf24' },
    { id: 'cranes', name: '码头龙门吊区', sub: 'Gantry Pier', minX: 54, maxX: 118, minZ: -200, maxZ: 200, color: '#f97316' },
    { id: 'yard', name: '转折集装箱堆场', sub: 'Container Yard', minX: -66, maxX: 54, minZ: -84, maxZ: 200, color: '#a78bfa' },
    { id: 'warehouses', name: '临港大仓库群', sub: 'Port Warehouses', minX: -200, maxX: -66, minZ: -104, maxZ: 86, color: '#38bdf8' },
    { id: 'office', name: '港务办公与海关', sub: 'Port Office', minX: -200, maxX: 54, minZ: -200, maxZ: -84, color: '#60a5fa' },
    { id: 'shipyard', name: '南修船坞区', sub: 'South Shipyard', minX: -200, maxX: -66, minZ: 86, maxZ: 200, color: '#34d399' },
  ];

  const navNodes = wireNavGraph([
    // Quay & Ship Boarding (0..8 — ship deck nodes at y = 3.6m!)
    [98, -78, 0], [98, -12, 0], [98, 52, 0], [146, -78, 3.6], [146, -16, 3.6], [146, 26, 3.6], [96, -146, 0], [96, 124, 0], [82, 174, 0],
    // Container Yard S-Routes (9..17)
    [-22, -74, 0], [34, -74, 0], [-26, -4, 0], [24, 0, 0], [-22, 34, 0], [26, 36, 0], [-24, 72, 0], [28, 76, 0], [8, 152, 0],
    // West Warehouses & Site A (18..25)
    [-66, -14, 0], [-68, -66, 0], [-68, 44, 0], [-126, -14, 0], [-164, -62, 0], [-164, 34, 0], [-112, -104, 0], [-124, 88, 0],
    // North Customs & South Shipyard (26..33)
    [-16, -172, 0], [32, -172, 0], [-72, -172, 0], [-164, -148, 0],
    [-124, 172, 0], [-44, 182, 0], [24, 184, 0], [-174, 108, 0],
  ], [
    [0, 1], [1, 2], [0, 3], [1, 4], [2, 5], [3, 4], [4, 5], [0, 6], [2, 7], [7, 8],
    [6, 10], [6, 27], [0, 10], [1, 12], [2, 16], [7, 17],
    [9, 10], [9, 11], [10, 12], [11, 12], [11, 13], [12, 14], [13, 14], [13, 15], [14, 16], [15, 16], [15, 17], [16, 17], [17, 32], [8, 32],
    [18, 11], [18, 19], [18, 20], [18, 21], [19, 9], [19, 24], [20, 15], [20, 25], [21, 22], [21, 23],
    [22, 24], [22, 29], [23, 25], [23, 33], [24, 28], [24, 26], [25, 30], [25, 31],
    [26, 27], [26, 28], [28, 29], [26, 9], [27, 10], [30, 31], [30, 33], [31, 32], [31, 17],
  ]);

  const infantrySpawns = [
    { x: -24, y: 0.2, z: -174, yaw: 3.14 }, { x: 26, y: 0.2, z: -174, yaw: 3.14 },
    { x: -44, y: 0.2, z: 182, yaw: 0 }, { x: 26, y: 0.2, z: 184, yaw: 0 },
    { x: -174, y: 0.2, z: -152, yaw: 2.3 }, { x: -72, y: 0.2, z: -176, yaw: 2.9 },
    { x: 96, y: 0.2, z: -168, yaw: -2.6 }, { x: 82, y: 0.2, z: 176, yaw: -0.4 },
    { x: -178, y: 0.2, z: -88, yaw: 1.8 }, { x: -178, y: 0.2, z: 86, yaw: 1.2 },
    { x: -124, y: 0.2, z: 176, yaw: 0.3 }, { x: 146, y: 3.8, z: -82, yaw: 3.14 },
    { x: 146, y: 3.8, z: 24, yaw: 0 }, { x: -66, y: 0.2, z: -74, yaw: 2.2 },
    { x: 64, y: 0.2, z: 46, yaw: -0.8 }, { x: -18, y: 0.2, z: 74, yaw: 0.2 },
  ];

  const teamSpawns = {
    blue: [
      { x: -34, y: 0.2, z: -176, yaw: 3.14 }, { x: -18, y: 0.2, z: -176, yaw: 3.14 },
      { x: -2, y: 0.2, z: -176, yaw: 3.14 }, { x: 14, y: 0.2, z: -176, yaw: 3.14 },
      { x: 30, y: 0.2, z: -176, yaw: 3.14 }, { x: -66, y: 0.2, z: -176, yaw: 2.8 },
      { x: 86, y: 0.2, z: -174, yaw: -2.8 }, { x: -16, y: 0.2, z: -162, yaw: 3.14 },
      { x: 18, y: 0.2, z: -162, yaw: 3.14 }, { x: -50, y: 0.2, z: -166, yaw: 3.0 },
    ],
    red: [
      { x: -46, y: 0.2, z: 182, yaw: 0 }, { x: -26, y: 0.2, z: 182, yaw: 0 },
      { x: -6, y: 0.2, z: 182, yaw: 0 }, { x: 14, y: 0.2, z: 182, yaw: 0 },
      { x: 34, y: 0.2, z: 182, yaw: 0 }, { x: 66, y: 0.2, z: 182, yaw: -0.2 },
      { x: 86, y: 0.2, z: 176, yaw: -0.4 }, { x: -116, y: 0.2, z: 174, yaw: 0.3 },
      { x: -136, y: 0.2, z: 174, yaw: 0.4 }, { x: 8, y: 0.2, z: 152, yaw: 0 },
    ],
  };

  const bombSites = [
    { id: 'A', x: -66, y: 0, z: -14, radius: 8.0 },
    { id: 'B', x: 146, y: 3.6, z: -16, radius: 8.0 },
  ];

  return { districts, navNodes, infantrySpawns, teamSpawns, bombSites };
}

// ===== 8 VISUAL THEMES MAPPED ACROSS THE 4 BESPOKE LAYOUTS =====
export const MAP_THEMES = {
  sandstorm: {
    id: 'sandstorm', layout: 'industrial', name: '废弃工业区 Abandoned Industrial',
    skyTop: [0.26, 0.52, 0.80], skyHorizon: [0.90, 0.82, 0.70], fogColor: [0.84, 0.77, 0.66], fogNear: 95, fogFar: 245, sunDir: [0.60, 0.76, 0.35],
    ground: [0.58, 0.54, 0.48], groundTex: TEX.CONCRETE, road: [0.28, 0.29, 0.32], sidewalk: [0.64, 0.60, 0.54],
    wallMain: [0.76, 0.68, 0.56], wallSec: [0.54, 0.50, 0.46], wallTex: TEX.CONCRETE,
    indWall: [0.56, 0.54, 0.50], whWall: [0.64, 0.54, 0.44], resWall: [0.80, 0.72, 0.58], alleyWall: [0.70, 0.60, 0.48],
    overpass: [0.46, 0.48, 0.50], roof: [0.48, 0.46, 0.44],
    accent1: [0.92, 0.62, 0.16], accent2: [0.22, 0.54, 0.70], accent3: [0.78, 0.30, 0.22],
    crate: [0.74, 0.54, 0.32], foliage: [0.34, 0.48, 0.26], trunk: [0.44, 0.30, 0.18], perimeter: [0.52, 0.48, 0.44], emissiveAccent: 0.18,
  },
  skyline: {
    id: 'skyline', layout: 'urban', name: '城市街区 Urban Metro Blocks',
    skyTop: [0.20, 0.48, 0.84], skyHorizon: [0.74, 0.86, 0.96], fogColor: [0.70, 0.80, 0.90], fogNear: 95, fogFar: 250, sunDir: [0.52, 0.78, 0.34],
    ground: [0.42, 0.45, 0.50], groundTex: TEX.TILE, road: [0.22, 0.24, 0.29], sidewalk: [0.62, 0.66, 0.70],
    wallMain: [0.72, 0.76, 0.82], wallSec: [0.52, 0.58, 0.66], wallTex: TEX.CONCRETE,
    indWall: [0.46, 0.50, 0.56], whWall: [0.50, 0.56, 0.64], resWall: [0.80, 0.78, 0.74], alleyWall: [0.62, 0.60, 0.58],
    overpass: [0.48, 0.52, 0.58], roof: [0.38, 0.42, 0.48],
    accent1: [0.18, 0.78, 0.96], accent2: [0.96, 0.72, 0.16], accent3: [0.90, 0.32, 0.26],
    crate: [0.74, 0.56, 0.34], foliage: [0.22, 0.54, 0.30], trunk: [0.40, 0.28, 0.20], perimeter: [0.48, 0.54, 0.62], emissiveAccent: 0.32,
  },
  canyon: {
    id: 'canyon', layout: 'mountain', name: '山地村庄 Highland Village',
    skyTop: [0.28, 0.44, 0.72], skyHorizon: [0.94, 0.74, 0.54], fogColor: [0.86, 0.70, 0.56], fogNear: 92, fogFar: 245, sunDir: [0.70, 0.54, 0.46],
    ground: [0.66, 0.50, 0.34], groundTex: TEX.SANDSTONE, road: [0.44, 0.36, 0.28], sidewalk: [0.62, 0.48, 0.34],
    wallMain: [0.72, 0.48, 0.34], wallSec: [0.54, 0.36, 0.26], wallTex: TEX.SANDSTONE,
    indWall: [0.56, 0.46, 0.38], whWall: [0.60, 0.48, 0.36], resWall: [0.82, 0.72, 0.58], alleyWall: [0.74, 0.58, 0.44],
    overpass: [0.50, 0.44, 0.38], roof: [0.54, 0.36, 0.26],
    accent1: [0.96, 0.58, 0.18], accent2: [0.22, 0.72, 0.84], accent3: [0.84, 0.32, 0.22],
    crate: [0.74, 0.54, 0.32], foliage: [0.26, 0.48, 0.24], trunk: [0.44, 0.28, 0.16], perimeter: [0.58, 0.38, 0.26], emissiveAccent: 0.22,
  },
  cargo: {
    id: 'cargo', layout: 'harbor', name: '大型港口与货船 Harbor & Freighter',
    skyTop: [0.18, 0.44, 0.74], skyHorizon: [0.74, 0.85, 0.94], fogColor: [0.70, 0.80, 0.88], fogNear: 100, fogFar: 260, sunDir: [0.48, 0.80, -0.36],
    ground: [0.38, 0.42, 0.46], groundTex: TEX.TILE, road: [0.24, 0.27, 0.32], sidewalk: [0.52, 0.56, 0.60],
    wallMain: [0.52, 0.58, 0.64], wallSec: [0.38, 0.44, 0.50], wallTex: TEX.METAL,
    indWall: [0.44, 0.50, 0.56], whWall: [0.24, 0.46, 0.68], resWall: [0.76, 0.80, 0.84], alleyWall: [0.56, 0.50, 0.44],
    overpass: [0.44, 0.48, 0.54], roof: [0.34, 0.38, 0.44],
    accent1: [0.94, 0.72, 0.16], accent2: [0.78, 0.24, 0.20], accent3: [0.16, 0.58, 0.54],
    crate: [0.80, 0.58, 0.32], foliage: [0.28, 0.48, 0.30], trunk: [0.40, 0.28, 0.18], perimeter: [0.40, 0.46, 0.52], emissiveAccent: 0.22,
  },
  arctic: {
    id: 'arctic', layout: 'industrial', name: '极地重工基地 Arctic Refinery',
    skyTop: [0.32, 0.60, 0.88], skyHorizon: [0.88, 0.94, 0.99], fogColor: [0.84, 0.91, 0.97], fogNear: 92, fogFar: 240, sunDir: [0.48, 0.72, 0.50],
    ground: [0.86, 0.92, 0.97], groundTex: TEX.TILE, road: [0.36, 0.44, 0.52], sidewalk: [0.72, 0.82, 0.90],
    wallMain: [0.84, 0.88, 0.93], wallSec: [0.56, 0.74, 0.88], wallTex: TEX.CONCRETE,
    indWall: [0.48, 0.56, 0.66], whWall: [0.76, 0.82, 0.88], resWall: [0.84, 0.88, 0.92], alleyWall: [0.68, 0.80, 0.90],
    overpass: [0.38, 0.46, 0.56], roof: [0.62, 0.76, 0.88],
    accent1: [0.95, 0.42, 0.14], accent2: [0.22, 0.84, 0.96], accent3: [0.96, 0.76, 0.18],
    crate: [0.92, 0.46, 0.18], foliage: [0.22, 0.44, 0.38], trunk: [0.36, 0.28, 0.24], perimeter: [0.62, 0.80, 0.94], emissiveAccent: 0.26,
  },
  cyber: {
    id: 'cyber', layout: 'urban', name: '赛博霓虹街区 Cyber Blocks',
    skyTop: [0.05, 0.10, 0.20], skyHorizon: [0.12, 0.22, 0.36], fogColor: [0.10, 0.18, 0.30], fogNear: 88, fogFar: 235, sunDir: [0.35, 0.85, 0.40],
    ground: [0.15, 0.18, 0.24], groundTex: TEX.TILE, road: [0.11, 0.13, 0.18], sidewalk: [0.22, 0.26, 0.34],
    wallMain: [0.22, 0.26, 0.35], wallSec: [0.18, 0.22, 0.30], wallTex: TEX.CONCRETE,
    indWall: [0.20, 0.24, 0.32], whWall: [0.24, 0.28, 0.38], resWall: [0.26, 0.30, 0.40], alleyWall: [0.20, 0.24, 0.34],
    overpass: [0.26, 0.32, 0.42], roof: [0.18, 0.22, 0.30],
    accent1: [0.14, 0.92, 0.98], accent2: [0.98, 0.28, 0.42], accent3: [1.0, 0.68, 0.16],
    crate: [0.24, 0.66, 0.78], foliage: [0.16, 0.56, 0.52], trunk: [0.26, 0.22, 0.28], perimeter: [0.16, 0.20, 0.28], emissiveAccent: 0.82,
  },
  temple: {
    id: 'temple', layout: 'mountain', name: '翠谷古村 Forest Highlands',
    skyTop: [0.22, 0.56, 0.64], skyHorizon: [0.76, 0.88, 0.78], fogColor: [0.68, 0.82, 0.72], fogNear: 90, fogFar: 240, sunDir: [0.55, 0.78, 0.30],
    ground: [0.30, 0.48, 0.28], groundTex: TEX.TILE, road: [0.44, 0.46, 0.38], sidewalk: [0.54, 0.56, 0.46],
    wallMain: [0.54, 0.58, 0.46], wallSec: [0.42, 0.46, 0.36], wallTex: TEX.SANDSTONE,
    indWall: [0.48, 0.50, 0.42], whWall: [0.52, 0.54, 0.44], resWall: [0.62, 0.60, 0.48], alleyWall: [0.52, 0.54, 0.42],
    overpass: [0.46, 0.48, 0.40], roof: [0.40, 0.48, 0.34],
    accent1: [0.94, 0.76, 0.22], accent2: [0.18, 0.80, 0.58], accent3: [0.84, 0.42, 0.20],
    crate: [0.68, 0.52, 0.30], foliage: [0.16, 0.52, 0.22], trunk: [0.42, 0.28, 0.16], perimeter: [0.38, 0.44, 0.34], emissiveAccent: 0.28,
  },
  carrier: {
    id: 'carrier', layout: 'harbor', name: '远洋军港与战舰 Naval Port & Ship',
    skyTop: [0.16, 0.46, 0.84], skyHorizon: [0.68, 0.86, 0.96], fogColor: [0.64, 0.82, 0.94], fogNear: 105, fogFar: 265, sunDir: [0.50, 0.82, -0.28],
    ground: [0.30, 0.34, 0.40], groundTex: TEX.TILE, road: [0.20, 0.24, 0.30], sidewalk: [0.44, 0.48, 0.56],
    wallMain: [0.48, 0.54, 0.62], wallSec: [0.36, 0.42, 0.50], wallTex: TEX.METAL,
    indWall: [0.40, 0.46, 0.54], whWall: [0.38, 0.46, 0.56], resWall: [0.66, 0.72, 0.78], alleyWall: [0.44, 0.50, 0.56],
    overpass: [0.38, 0.44, 0.52], roof: [0.32, 0.36, 0.44],
    accent1: [0.96, 0.82, 0.22], accent2: [0.22, 0.84, 0.98], accent3: [0.92, 0.34, 0.22],
    crate: [0.76, 0.58, 0.34], foliage: [0.28, 0.50, 0.36], trunk: [0.38, 0.30, 0.22], perimeter: [0.34, 0.40, 0.48], emissiveAccent: 0.28,
  },
};

export function buildMap(mapId, _options = {}) {
  const t = MAP_THEMES[mapId] || MAP_THEMES.sandstorm;
  const boxes = [];
  const jumpPads = [];
  const boostRings = [];
  const playHalf = 200;
  const halfSize = 206;

  let data;
  if (t.layout === 'urban') data = _buildUrbanLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize);
  else if (t.layout === 'mountain') data = _buildMountainVillageLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize);
  else if (t.layout === 'harbor') data = _buildHarborLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize);
  else data = _buildIndustrialLayout(boxes, t, jumpPads, boostRings, playHalf, halfSize);

  const droneSpawns = [
    { x: -124, y: 26, z: -124, yaw: 2.35 }, { x: 124, y: 26, z: 124, yaw: -0.78 },
    { x: 124, y: 26, z: -124, yaw: -2.35 }, { x: -124, y: 26, z: 124, yaw: 0.78 },
    { x: 0, y: 28, z: -148, yaw: 3.14 }, { x: 0, y: 28, z: 148, yaw: 0 },
    { x: -148, y: 24, z: 0, yaw: 1.57 }, { x: 148, y: 24, z: 0, yaw: -1.57 },
  ];

  const grid = buildSpatialGrid(boxes, halfSize, 16);

  return {
    id: t.id,
    layout: t.layout,
    name: t.name,
    halfSize,
    playHalf,
    ceiling: 78,
    skyTop: t.skyTop,
    skyHorizon: t.skyHorizon,
    fogColor: t.fogColor,
    fogNear: t.fogNear,
    fogFar: t.fogFar,
    sunDir: t.sunDir,
    boxes,
    grid,
    navNodes: data.navNodes,
    districts: data.districts,
    jumpPads,
    boostRings,
    infantrySpawns: data.infantrySpawns,
    teamSpawns: data.teamSpawns,
    bombSites: data.bombSites,
    droneSpawns,
  };
}
