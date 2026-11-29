// Tactical 3D Voxel Maps inspired by Krunker.io + Vertical FPV Drone Arenas
// 8 Maps: sandstorm, skyline, cargo, canyon, arctic, cyber, temple, carrier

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
  };
}

// x0,z0 = ground entry edge; dir = ascending direction toward platform
function addStairs(boxes, x0, y0, z0, width, totalH, totalLen, dir, steps, color, tex) {
  const stepH = totalH / steps;
  const stepL = totalLen / steps;
  for (let i = 0; i < steps; i++) {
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

const BOMB_COVER_THEMES = {
  sandstorm: { primary: [0.80, 0.72, 0.56], crate: [0.76, 0.56, 0.34], tex: TEX.SANDSTONE },
  skyline: { primary: [0.54, 0.60, 0.68], crate: [0.76, 0.58, 0.36], tex: TEX.CONCRETE },
  cargo: { primary: [0.22, 0.48, 0.68], crate: [0.84, 0.58, 0.16], tex: TEX.METAL },
  canyon: { primary: [0.64, 0.38, 0.26], crate: [0.52, 0.54, 0.58], tex: TEX.SANDSTONE },
  arctic: { primary: [0.76, 0.88, 0.96], crate: [0.94, 0.42, 0.14], tex: TEX.CONCRETE },
  cyber: { primary: [0.24, 0.30, 0.40], crate: [0.16, 0.78, 0.90], tex: TEX.METAL },
  temple: { primary: [0.50, 0.54, 0.44], crate: [0.78, 0.64, 0.24], tex: TEX.SANDSTONE },
  carrier: { primary: [0.42, 0.47, 0.54], crate: [0.78, 0.58, 0.34], tex: TEX.METAL },
};

function _expandMapForBomb(map, scale = 1.65) {
  const newHalf = Math.round(map.halfSize * scale);
  const scaleBox = (b) => {
    const x = b.x * scale;
    const z = b.z * scale;
    const w = b.w * scale;
    const d = b.d * scale;
    return {
      ...b,
      x, z, w, d,
      minX: x - w * 0.5,
      maxX: x + w * 0.5,
      minZ: z - d * 0.5,
      maxZ: z + d * 0.5,
    };
  };
  const scalePt = (p) => ({ ...p, x: p.x * scale, z: p.z * scale });

  const boxes = map.boxes.map(scaleBox);
  const jumpPads = map.jumpPads.map(scalePt);
  const boostRings = map.boostRings.map(scalePt);
  const infantrySpawns = map.infantrySpawns.map(scalePt);
  const droneSpawns = map.droneSpawns.map(scalePt);
  const teamSpawns = map.teamSpawns ? {
    blue: map.teamSpawns.blue.map(scalePt),
    red: map.teamSpawns.red.map(scalePt),
  } : undefined;
  const bombSites = (map.bombSites || []).map((s) => ({
    ...s,
    x: s.x * scale,
    z: s.z * scale,
    radius: 7.5,
  }));

  const allSpawns = [
    ...infantrySpawns,
    ...(teamSpawns ? [...teamSpawns.blue, ...teamSpawns.red] : []),
  ];

  // Safely add extra Bomb-Mode tactical cover without blocking spawns, stairs, or bomb-site centers
  const tryAddCover = (cx, cz, w, h, d, color, tex) => {
    const lim = newHalf - 4.5;
    if (Math.abs(cx) + w * 0.5 > lim || Math.abs(cz) + d * 0.5 > lim) return;
    const pad = 1.9;
    const nMinX = cx - w * 0.5 - pad, nMaxX = cx + w * 0.5 + pad;
    const nMinZ = cz - d * 0.5 - pad, nMaxZ = cz + d * 0.5 + pad;
    for (const b of boxes) {
      if (!b.collidable || b.maxY <= 0.1 || b.minY >= h + 0.5) continue;
      if (nMaxX > b.minX && nMinX < b.maxX && nMaxZ > b.minZ && nMinZ < b.maxZ) return;
    }
    for (const sp of allSpawns) {
      if (sp.x > nMinX - 1.2 && sp.x < nMaxX + 1.2 && sp.z > nMinZ - 1.2 && sp.z < nMaxZ + 1.2) return;
    }
    for (const s of bombSites) {
      if (Math.hypot(cx - s.x, cz - s.z) < 3.4) return;
    }
    boxes.push(makeBox(cx, 0, cz, w, h, d, color, tex));
  };

  const theme = BOMB_COVER_THEMES[map.id] || BOMB_COVER_THEMES.sandstorm;

  // Bomb-site tactical cover crates near corners of each A / B zone
  for (const site of bombSites) {
    tryAddCover(site.x + 5.2, site.z - 4.6, 3.0, 2.3, 2.6, theme.crate, TEX.CRATE);
    tryAddCover(site.x - 5.2, site.z + 4.6, 2.8, 2.1, 3.0, theme.crate, TEX.CRATE);
  }

  // Expanded lane tactical cover across the 172m x 172m battlefield
  const laneCover = [
    [-54, -46, 5.4, 2.5, 2.2], [54, 46, 5.4, 2.5, 2.2],
    [-54, 46, 5.4, 2.5, 2.2], [54, -46, 5.4, 2.5, 2.2],
    [-26, -50, 2.4, 2.4, 5.2], [26, 50, 2.4, 2.4, 5.2],
    [-26, 50, 2.4, 2.4, 5.2], [26, -50, 2.4, 2.4, 5.2],
    [0, -48, 7.0, 2.3, 2.2], [0, 48, 7.0, 2.3, 2.2],
    [-58, -22, 2.6, 2.8, 6.0], [58, 22, 2.6, 2.8, 6.0],
    [-58, 22, 2.6, 2.8, 6.0], [58, -22, 2.6, 2.8, 6.0],
  ];
  laneCover.forEach(([cx, cz, w, h, d], idx) => {
    tryAddCover(cx, cz, w, h, d, idx % 2 === 0 ? theme.primary : theme.crate, idx % 2 === 0 ? theme.tex : TEX.CRATE);
  });

  return {
    ...map,
    name: `${map.name} (大型爆破图)`,
    halfSize: newHalf,
    isLargeBomb: true,
    fogNear: Math.round(map.fogNear * 1.45),
    fogFar: Math.round(map.fogFar * 1.7),
    boxes,
    jumpPads,
    boostRings,
    infantrySpawns,
    teamSpawns,
    bombSites,
    droneSpawns,
  };
}

export function buildMap(mapId, options = {}) {
  const map = _buildBaseMap(mapId);
  if (options && options.bombLarge) {
    return _expandMapForBomb(map, 1.65);
  }
  return map;
}

function _buildBaseMap(mapId) {
  const boxes = [];
  const jumpPads = [];
  const boostRings = [];
  const halfSize = 52;

  // ===== 1. SKYLINE SPIRE =====
  if (mapId === 'skyline') {
    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, [0.36, 0.40, 0.46], TEX.TILE));
    const wallH = 12;
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, wallH, 2.5, [0.46, 0.52, 0.58], TEX.CONCRETE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, wallH, 2.5, [0.46, 0.52, 0.58], TEX.CONCRETE));
    boxes.push(makeBox(-halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.46, 0.52, 0.58], TEX.CONCRETE));
    boxes.push(makeBox(halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.46, 0.52, 0.58], TEX.CONCRETE));

    boxes.push(makeBox(0, 0, 0, 18, 3.6, 18, [0.42, 0.47, 0.54], TEX.METAL));
    boxes.push(makeBox(0, 3.6, 0, 12, 0.14, 12, [0.95, 0.78, 0.2], TEX.HAZARD, 0.08, false));
    boxes.push(makeBox(0, 3.65, 0, 10.6, 0.14, 10.6, [0.24, 0.28, 0.34], TEX.METAL, 0, false));
    [[-7, -7], [7, -7], [-7, 7], [7, 7]].forEach(([px, pz]) => {
      boxes.push(makeBox(px, 3.6, pz, 2.4, 22, 2.4, [0.78, 0.84, 0.90], TEX.CONCRETE));
    });
    boxes.push(makeBox(0, 23.6, -7, 16.4, 2.2, 2.4, [0.22, 0.76, 0.92], TEX.GLASS, 0.25));
    boxes.push(makeBox(0, 23.6, 7, 16.4, 2.2, 2.4, [0.22, 0.76, 0.92], TEX.GLASS, 0.25));
    boxes.push(makeBox(-7, 23.6, 0, 2.4, 2.2, 11.6, [0.22, 0.76, 0.92], TEX.GLASS, 0.25));
    boxes.push(makeBox(7, 23.6, 0, 2.4, 2.2, 11.6, [0.22, 0.76, 0.92], TEX.GLASS, 0.25));

    addStairs(boxes, 0, 0, 15.4, 4.4, 3.6, 6.4, '-z', 8, [0.55, 0.60, 0.66], TEX.METAL);
    addStairs(boxes, 0, 0, -15.4, 4.4, 3.6, 6.4, '+z', 8, [0.55, 0.60, 0.66], TEX.METAL);
    addStairs(boxes, 15.4, 0, 0, 4.4, 3.6, 6.4, '-x', 8, [0.55, 0.60, 0.66], TEX.METAL);
    addStairs(boxes, -15.4, 0, 0, 4.4, 3.6, 6.4, '+x', 8, [0.55, 0.60, 0.66], TEX.METAL);

    [[-28, -28], [28, -28], [-28, 28], [28, 28]].forEach(([cx, cz], idx) => {
      const h = idx % 2 === 0 ? 11 : 15;
      boxes.push(makeBox(cx, 0, cz, 16, h, 16, [0.62, 0.68, 0.74], TEX.CONCRETE));
      boxes.push(makeBox(cx, 3, cz, 16.3, h - 5, 10, [0.30, 0.66, 0.86], TEX.GLASS, 0.12, false));
      boxes.push(makeBox(cx, 3, cz, 10, h - 5, 16.3, [0.30, 0.66, 0.86], TEX.GLASS, 0.12, false));
      boxes.push(makeBox(cx, h, cz - 7.4, 16, 1.0, 1.0, [0.34, 0.39, 0.45], TEX.METAL));
      boxes.push(makeBox(cx, h, cz + 7.4, 16, 1.0, 1.0, [0.34, 0.39, 0.45], TEX.METAL));
      if (idx % 2 === 1) {
        boxes.push(makeBox(cx, h, cz, 1.2, 13, 1.2, [0.85, 0.32, 0.24], TEX.METAL));
        boxes.push(makeBox(cx, h + 13, cz, 1.6, 1.2, 1.6, [1.0, 0.28, 0.20], TEX.SOLID, 0.85));
      }
    });

    boxes.push(makeBox(0, 10.2, -28, 40, 1.0, 4.4, [0.45, 0.52, 0.60], TEX.METAL));
    boxes.push(makeBox(0, 10.2, 28, 40, 1.0, 4.4, [0.45, 0.52, 0.60], TEX.METAL));
    boxes.push(makeBox(-28, 10.2, 0, 4.4, 1.0, 40, [0.45, 0.52, 0.60], TEX.METAL));
    boxes.push(makeBox(28, 10.2, 0, 4.4, 1.0, 40, [0.45, 0.52, 0.60], TEX.METAL));

    [
      [-16, 0, -14, 3.2, 2.6, 3.2], [16, 0, 14, 3.2, 2.6, 3.2],
      [-16, 0, 14, 3.2, 2.6, 3.2], [16, 0, -14, 3.2, 2.6, 3.2],
      [-22, 0, -4, 2.4, 2.2, 5.0], [22, 0, 4, 2.4, 2.2, 5.0],
      [0, 0, -20, 6.0, 2.4, 2.2], [0, 0, 20, 6.0, 2.4, 2.2],
      [-3.5, 3.6, 3.5, 2.0, 1.6, 2.0], [3.5, 3.6, -3.5, 2.0, 1.6, 2.0],
    ].forEach(([x, y, z, w, h, d]) => boxes.push(makeBox(x, y, z, w, h, d, [0.78, 0.58, 0.36], TEX.CRATE)));

    [
      { x: -16, y: 0, z: -28, power: 19.5 }, { x: 16, y: 0, z: 28, power: 19.5 },
      { x: -28, y: 0, z: 16, power: 19.5 }, { x: 28, y: 0, z: -16, power: 19.5 },
    ].forEach((p) => {
      jumpPads.push(p);
      boxes.push(makeBox(p.x, 0, p.z, 3.6, 0.3, 3.6, [0.16, 0.86, 0.96], TEX.HAZARD, 0.55, false));
    });

    boostRings.push(
      { x: 0, y: 14, z: 0, radius: 4.5, cooldown: 0 }, { x: 0, y: 17, z: -28, radius: 4.2, cooldown: 0 },
      { x: 0, y: 17, z: 28, radius: 4.2, cooldown: 0 }, { x: -28, y: 17, z: 0, radius: 4.2, cooldown: 0 },
      { x: 28, y: 17, z: 0, radius: 4.2, cooldown: 0 }, { x: -18, y: 8.5, z: -18, radius: 3.8, cooldown: 0 },
      { x: 18, y: 8.5, z: 18, radius: 3.8, cooldown: 0 }
    );

    return {
      id: 'skyline', name: '天际枢纽 Skyline', halfSize, ceiling: 46,
      skyTop: [0.22, 0.48, 0.82], skyHorizon: [0.72, 0.85, 0.96], fogColor: [0.68, 0.80, 0.92], fogNear: 55, fogFar: 185, sunDir: [0.52, 0.78, 0.34],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -40, y: 0.2, z: -40, yaw: 2.35 }, { x: 40, y: 0.2, z: -40, yaw: -2.35 }, { x: -40, y: 0.2, z: 40, yaw: 0.78 }, { x: 40, y: 0.2, z: 40, yaw: -0.78 }, { x: 0, y: 0.2, z: -42, yaw: 3.14 }, { x: 0, y: 0.2, z: 42, yaw: 0 }, { x: -42, y: 0.2, z: 0, yaw: 1.57 }, { x: 42, y: 0.2, z: 0, yaw: -1.57 }],
      teamSpawns: {
        blue: [
          { x: -34, y: 0.2, z: -44, yaw: 3.14 }, { x: -22, y: 0.2, z: -44, yaw: 3.14 },
          { x: -10, y: 0.2, z: -44, yaw: 3.14 }, { x: 0, y: 0.2, z: -44, yaw: 3.14 },
          { x: 10, y: 0.2, z: -44, yaw: 3.14 }, { x: 22, y: 0.2, z: -44, yaw: 3.14 },
          { x: 34, y: 0.2, z: -44, yaw: 3.14 }, { x: -43, y: 0.2, z: -36, yaw: 2.5 },
        ],
        red: [
          { x: -34, y: 0.2, z: 44, yaw: 0 }, { x: -22, y: 0.2, z: 44, yaw: 0 },
          { x: -10, y: 0.2, z: 44, yaw: 0 }, { x: 0, y: 0.2, z: 44, yaw: 0 },
          { x: 10, y: 0.2, z: 44, yaw: 0 }, { x: 22, y: 0.2, z: 44, yaw: 0 },
          { x: 34, y: 0.2, z: 44, yaw: 0 }, { x: 43, y: 0.2, z: 36, yaw: -0.6 },
        ],
      },
      bombSites: [
        { id: 'A', x: -42, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 42, y: 0, z: 0, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -38, yaw: 2.35 }, { x: 38, y: 16, z: 38, yaw: -0.78 }, { x: 38, y: 14, z: -38, yaw: -2.35 }, { x: -38, y: 16, z: 38, yaw: 0.78 }, { x: 0, y: 20, z: -40, yaw: 3.14 }, { x: 0, y: 20, z: 40, yaw: 0 }],
    };
  }

  // ===== 2. CARGO DOCK =====
  if (mapId === 'cargo') {
    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, [0.34, 0.38, 0.42], TEX.TILE));
    const wallH = 9;
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, wallH, 2.5, [0.42, 0.47, 0.53], TEX.CONCRETE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, wallH, 2.5, [0.42, 0.47, 0.53], TEX.CONCRETE));
    boxes.push(makeBox(-halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.42, 0.47, 0.53], TEX.CONCRETE));
    boxes.push(makeBox(halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.42, 0.47, 0.53], TEX.CONCRETE));

    const C_RED = [0.78, 0.24, 0.20], C_BLUE = [0.18, 0.44, 0.72], C_AMBER = [0.84, 0.58, 0.16], C_TEAL = [0.16, 0.58, 0.54], C_OLIVE = [0.38, 0.48, 0.32];
    boxes.push(makeBox(0, 0, -6.5, 11, 3.6, 4.2, C_RED, TEX.METAL));
    boxes.push(makeBox(0, 0, 6.5, 11, 3.6, 4.2, C_BLUE, TEX.METAL));
    boxes.push(makeBox(-9, 0, 0, 4.2, 3.6, 11, C_AMBER, TEX.METAL));
    boxes.push(makeBox(9, 0, 0, 4.2, 3.6, 11, C_TEAL, TEX.METAL));
    boxes.push(makeBox(0, 3.6, -6.5, 11, 3.6, 4.2, C_AMBER, TEX.METAL));
    boxes.push(makeBox(9, 3.6, 0, 4.2, 3.6, 11, C_RED, TEX.METAL));

    addStairs(boxes, -15.5, 0, 0, 3.8, 3.6, 4.4, '+x', 8, [0.52, 0.56, 0.60], TEX.METAL);
    addStairs(boxes, 0, 0, 13.0, 3.8, 3.6, 4.4, '-z', 8, [0.52, 0.56, 0.60], TEX.METAL);

    [
      [-24, 0, -22, 12, 3.6, 4.4, C_BLUE], [-24, 3.6, -22, 12, 3.6, 4.4, C_OLIVE],
      [24, 0, 22, 12, 3.6, 4.4, C_RED], [24, 3.6, 22, 12, 3.6, 4.4, C_AMBER],
      [-24, 0, 22, 4.4, 3.6, 12, C_TEAL], [-24, 3.6, 22, 4.4, 3.6, 12, C_BLUE],
      [24, 0, -22, 4.4, 3.6, 12, C_OLIVE], [24, 3.6, -22, 4.4, 3.6, 12, C_RED],
      [-34, 0, 0, 4.4, 3.6, 14, C_AMBER], [34, 0, 0, 4.4, 3.6, 14, C_BLUE],
      [0, 0, -28, 14, 3.6, 4.4, C_TEAL], [0, 0, 28, 14, 3.6, 4.4, C_RED],
    ].forEach(([x, y, z, w, h, d, col]) => boxes.push(makeBox(x, y, z, w, h, d, col, TEX.METAL)));

    [-16, 16].forEach((cz) => {
      boxes.push(makeBox(-42, 0, cz, 3.2, 22, 3.2, [0.92, 0.72, 0.16], TEX.HAZARD));
      boxes.push(makeBox(42, 0, cz, 3.2, 22, 3.2, [0.92, 0.72, 0.16], TEX.HAZARD));
      boxes.push(makeBox(0, 19.5, cz, 87, 2.4, 3.0, [0.94, 0.74, 0.18], TEX.METAL));
      boxes.push(makeBox(cz * 0.6, 15.5, cz, 4.5, 4.0, 4.2, [0.24, 0.30, 0.36], TEX.GLASS, 0.15));
    });

    [[-16, 0, -10], [16, 0, 10], [-16, 0, 10], [16, 0, -10]].forEach(([x, y, z]) => boxes.push(makeBox(x, y, z, 2.8, 2.2, 2.8, [0.78, 0.57, 0.34], TEX.CRATE)));
    [{ x: 0, y: 0, z: 0, power: 16.5 }, { x: -24, y: 0, z: 0, power: 16.5 }, { x: 24, y: 0, z: 0, power: 16.5 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.4, 0.28, 3.4, [0.98, 0.76, 0.18], TEX.HAZARD, 0.45, false));
    });

    boostRings.push(
      { x: 0, y: 12.5, z: -16, radius: 4.3, cooldown: 0 }, { x: 0, y: 12.5, z: 16, radius: 4.3, cooldown: 0 },
      { x: -24, y: 13.5, z: 0, radius: 4.2, cooldown: 0 }, { x: 24, y: 13.5, z: 0, radius: 4.2, cooldown: 0 },
      { x: 0, y: 24, z: 0, radius: 4.8, cooldown: 0 }
    );

    return {
      id: 'cargo', name: '集装箱码头 Cargo Dock', halfSize, ceiling: 44,
      skyTop: [0.18, 0.42, 0.68], skyHorizon: [0.76, 0.84, 0.90], fogColor: [0.72, 0.80, 0.86], fogNear: 50, fogFar: 175, sunDir: [0.46, 0.80, -0.38],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -40, y: 0.2, z: -38, yaw: 2.35 }, { x: 40, y: 0.2, z: -38, yaw: -2.35 }, { x: -40, y: 0.2, z: 38, yaw: 0.78 }, { x: 40, y: 0.2, z: 38, yaw: -0.78 }, { x: 0, y: 0.2, z: -40, yaw: 3.14 }, { x: 0, y: 0.2, z: 40, yaw: 0 }, { x: -42, y: 0.2, z: 0, yaw: 1.57 }, { x: 42, y: 0.2, z: 0, yaw: -1.57 }],
      teamSpawns: {
        blue: [
          { x: -36, y: 0.2, z: -43, yaw: 3.14 }, { x: -24, y: 0.2, z: -43, yaw: 3.14 },
          { x: -12, y: 0.2, z: -43, yaw: 3.14 }, { x: 0, y: 0.2, z: -43, yaw: 3.14 },
          { x: 12, y: 0.2, z: -43, yaw: 3.14 }, { x: 24, y: 0.2, z: -43, yaw: 3.14 },
          { x: 36, y: 0.2, z: -43, yaw: 3.14 }, { x: -44, y: 0.2, z: -34, yaw: 2.4 },
        ],
        red: [
          { x: -36, y: 0.2, z: 43, yaw: 0 }, { x: -24, y: 0.2, z: 43, yaw: 0 },
          { x: -12, y: 0.2, z: 43, yaw: 0 }, { x: 0, y: 0.2, z: 43, yaw: 0 },
          { x: 12, y: 0.2, z: 43, yaw: 0 }, { x: 24, y: 0.2, z: 43, yaw: 0 },
          { x: 36, y: 0.2, z: 43, yaw: 0 }, { x: 44, y: 0.2, z: 34, yaw: -0.7 },
        ],
      },
      bombSites: [
        { id: 'A', x: -43, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 43, y: 0, z: 0, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -36, yaw: 2.35 }, { x: 38, y: 14, z: 36, yaw: -0.78 }, { x: 38, y: 15, z: -36, yaw: -2.35 }, { x: -38, y: 15, z: 36, yaw: 0.78 }, { x: 0, y: 18, z: -40, yaw: 3.14 }, { x: 0, y: 18, z: 40, yaw: 0 }],
    };
  }

  // ===== 3. CANYON BASE =====
  if (mapId === 'canyon') {
    const ROCK = [0.74, 0.42, 0.28], ROCK_DARK = [0.58, 0.32, 0.22], BUNKER = [0.46, 0.49, 0.52];
    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, [0.70, 0.46, 0.30], TEX.SANDSTONE));
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, 14, 3.0, ROCK, TEX.SANDSTONE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, 14, 3.0, ROCK, TEX.SANDSTONE));
    boxes.push(makeBox(-halfSize, 0, 0, 3.0, 14, halfSize * 2, ROCK, TEX.SANDSTONE));
    boxes.push(makeBox(halfSize, 0, 0, 3.0, 14, halfSize * 2, ROCK, TEX.SANDSTONE));

    boxes.push(makeBox(-30, 0, 0, 20, 7.2, 54, ROCK, TEX.SANDSTONE));
    boxes.push(makeBox(30, 0, 0, 20, 7.2, 54, ROCK, TEX.SANDSTONE));
    boxes.push(makeBox(-34, 7.2, -16, 10, 6, 10, ROCK_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(34, 7.2, 16, 10, 6, 10, ROCK_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(-30, 7.2, 18, 9, 4.2, 9, BUNKER, TEX.CONCRETE));
    boxes.push(makeBox(30, 7.2, -18, 9, 4.2, 9, BUNKER, TEX.CONCRETE));

    addStairs(boxes, -30, 0, 37, 5.0, 7.2, 10, '-z', 14, BUNKER, TEX.CONCRETE);
    addStairs(boxes, 30, 0, -37, 5.0, 7.2, 10, '+z', 14, BUNKER, TEX.CONCRETE);

    boxes.push(makeBox(0, 6.4, -18, 40, 0.9, 4.8, [0.44, 0.48, 0.54], TEX.METAL));
    boxes.push(makeBox(0, 6.4, 18, 40, 0.9, 4.8, [0.44, 0.48, 0.54], TEX.METAL));
    boxes.push(makeBox(0, 0, 0, 10, 4.2, 10, BUNKER, TEX.CONCRETE));
    boxes.push(makeBox(0, 4.2, 0, 4.2, 16, 4.2, [0.54, 0.58, 0.62], TEX.METAL));
    boxes.push(makeBox(0, 19.5, 0, 11, 5.2, 1.4, [0.92, 0.95, 0.98], TEX.GLASS, 0.35));
    boxes.push(makeBox(0, 21.8, 0, 2.2, 2.2, 2.2, [1.0, 0.45, 0.16], TEX.SOLID, 0.95));

    [[-10, 0, -10, 3.2, 2.4, 3.2], [10, 0, 10, 3.2, 2.4, 3.2], [-10, 0, 10, 3.2, 2.4, 3.2], [10, 0, -10, 3.2, 2.4, 3.2], [0, 0, -34, 9.0, 3.0, 3.0], [0, 0, 34, 9.0, 3.0, 3.0]]
      .forEach(([x, y, z, w, h, d]) => boxes.push(makeBox(x, y, z, w, h, d, [0.76, 0.56, 0.34], TEX.CRATE)));

    [{ x: -16, y: 0, z: 0, power: 18.0 }, { x: 16, y: 0, z: 0, power: 18.0 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.6, 0.28, 3.6, [1.0, 0.58, 0.18], TEX.HAZARD, 0.55, false));
    });

    boostRings.push(
      { x: 0, y: 12, z: -18, radius: 4.4, cooldown: 0 }, { x: 0, y: 12, z: 18, radius: 4.4, cooldown: 0 },
      { x: 0, y: 3.4, z: -18, radius: 3.2, cooldown: 0 }, { x: 0, y: 3.4, z: 18, radius: 3.2, cooldown: 0 },
      { x: -20, y: 15, z: 0, radius: 4.2, cooldown: 0 }, { x: 20, y: 15, z: 0, radius: 4.2, cooldown: 0 }
    );

    return {
      id: 'canyon', name: '峡谷雷达站 Canyon Base', halfSize, ceiling: 46,
      skyTop: [0.32, 0.36, 0.62], skyHorizon: [0.96, 0.66, 0.44], fogColor: [0.92, 0.66, 0.46], fogNear: 48, fogFar: 175, sunDir: [0.72, 0.46, 0.52],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: 0, y: 0.2, z: -42, yaw: 3.14 }, { x: 0, y: 0.2, z: 42, yaw: 0 }, { x: -14, y: 0.2, z: -36, yaw: 2.8 }, { x: 14, y: 0.2, z: 36, yaw: -0.3 }, { x: -30, y: 7.4, z: 0, yaw: 1.57 }, { x: 30, y: 7.4, z: 0, yaw: -1.57 }, { x: -14, y: 0.2, z: 36, yaw: 0.3 }, { x: 14, y: 0.2, z: -36, yaw: -2.8 }],
      teamSpawns: {
        blue: [
          { x: -30, y: 0.2, z: -43, yaw: 3.14 }, { x: -18, y: 0.2, z: -43, yaw: 3.14 },
          { x: -8, y: 0.2, z: -43, yaw: 3.14 }, { x: 0, y: 0.2, z: -43, yaw: 3.14 },
          { x: 8, y: 0.2, z: -43, yaw: 3.14 }, { x: 18, y: 0.2, z: -43, yaw: 3.14 },
          { x: 30, y: 0.2, z: -43, yaw: 3.14 }, { x: -44, y: 0.2, z: -34, yaw: 2.4 },
        ],
        red: [
          { x: -30, y: 0.2, z: 43, yaw: 0 }, { x: -18, y: 0.2, z: 43, yaw: 0 },
          { x: -8, y: 0.2, z: 43, yaw: 0 }, { x: 0, y: 0.2, z: 43, yaw: 0 },
          { x: 8, y: 0.2, z: 43, yaw: 0 }, { x: 18, y: 0.2, z: 43, yaw: 0 },
          { x: 30, y: 0.2, z: 43, yaw: 0 }, { x: 44, y: 0.2, z: 34, yaw: -0.7 },
        ],
      },
      bombSites: [
        { id: 'A', x: -12, y: 0, z: -20, radius: 5.5 },
        { id: 'B', x: 12, y: 0, z: 20, radius: 5.5 },
      ],
      droneSpawns: [{ x: 0, y: 14, z: -40, yaw: 3.14 }, { x: 0, y: 14, z: 40, yaw: 0 }, { x: -34, y: 16, z: -34, yaw: 2.35 }, { x: 34, y: 16, z: 34, yaw: -0.78 }, { x: 34, y: 16, z: -34, yaw: -2.35 }, { x: -34, y: 16, z: 34, yaw: 0.78 }],
    };
  }

  // ===== 4. ARCTIC OUTPOST (Polar Research Station & Glacier Ridge) =====
  if (mapId === 'arctic') {
    const SNOW = [0.88, 0.93, 0.98];
    const ICE = [0.64, 0.84, 0.96];
    const LAB_WHITE = [0.86, 0.89, 0.93];
    const RESCUE_ORANGE = [0.94, 0.42, 0.14];
    const STEEL = [0.34, 0.40, 0.48];

    // Snowfield ground
    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, SNOW, TEX.TILE));
    // Glacial ice perimeter walls
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, 13, 3.0, ICE, TEX.CONCRETE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, 13, 3.0, ICE, TEX.CONCRETE));
    boxes.push(makeBox(-halfSize, 0, 0, 3.0, 13, halfSize * 2, ICE, TEX.CONCRETE));
    boxes.push(makeBox(halfSize, 0, 0, 3.0, 13, halfSize * 2, ICE, TEX.CONCRETE));

    // Central Octagonal/Stepped Polar Research Hub (high-contrast rescue orange + white lab!)
    boxes.push(makeBox(0, 0, 0, 14, 4.4, 14, LAB_WHITE, TEX.CONCRETE));
    boxes.push(makeBox(0, 4.4, 0, 14.3, 1.0, 14.3, RESCUE_ORANGE, TEX.SOLID, 0.12, false));
    // Upper glass observation dome & communications beacon
    boxes.push(makeBox(0, 5.4, 0, 8.6, 4.0, 8.6, [0.36, 0.78, 0.96], TEX.GLASS, 0.25));
    boxes.push(makeBox(0, 9.4, 0, 9.2, 0.9, 9.2, STEEL, TEX.METAL));
    boxes.push(makeBox(0, 10.3, 0, 1.4, 11, 1.4, RESCUE_ORANGE, TEX.METAL));
    boxes.push(makeBox(0, 21.3, 0, 2.2, 1.4, 2.2, [0.22, 0.94, 1.0], TEX.SOLID, 0.95));

    // Stairs onto the central polar lab deck (East & West)
    addStairs(boxes, -14.5, 0, 0, 4.2, 4.4, 7.5, '+x', 9, STEEL, TEX.METAL);
    addStairs(boxes, 14.5, 0, 0, 4.2, 4.4, 7.5, '-x', 9, STEEL, TEX.METAL);

    // 4 Modular Polar Habitat Pods (vivid orange-accented Arctic bases!)
    [[-26, -24], [26, -24], [-26, 24], [26, 24]].forEach(([hx, hz], i) => {
      boxes.push(makeBox(hx, 0, hz, 14, 5.6, 10, LAB_WHITE, TEX.CONCRETE));
      boxes.push(makeBox(hx, 4.8, hz, 14.3, 0.9, 10.3, RESCUE_ORANGE, TEX.SOLID, 0.1, false));
      boxes.push(makeBox(hx, 2.0, hz, 14.2, 1.8, 5.5, [0.34, 0.76, 0.94], TEX.GLASS, 0.2, false));
      if (i % 2 === 0) {
        addStairs(boxes, hx, 0, hz + (hz < 0 ? 12.5 : -12.5), 3.8, 5.6, 7.5, hz < 0 ? '-z' : '+z', 11, STEEL, TEX.METAL);
      }
    });

    // Elevated Insulated Tube Walkways connecting North & South polar labs
    boxes.push(makeBox(0, 5.0, -24, 38, 1.0, 3.8, STEEL, TEX.METAL));
    boxes.push(makeBox(0, 5.0, 24, 38, 1.0, 3.8, STEEL, TEX.METAL));

    // Glacier Icebergs & Supply Crates for crisp mid-lane cover
    [
      [-16, 0, -11, 4.4, 3.2, 4.4, ICE, TEX.CONCRETE], [16, 0, 11, 4.4, 3.2, 4.4, ICE, TEX.CONCRETE],
      [-16, 0, 11, 3.2, 2.4, 3.2, RESCUE_ORANGE, TEX.CRATE], [16, 0, -11, 3.2, 2.4, 3.2, RESCUE_ORANGE, TEX.CRATE],
      [0, 0, -36, 9.0, 3.4, 4.0, ICE, TEX.CONCRETE], [0, 0, 36, 9.0, 3.4, 4.0, ICE, TEX.CONCRETE],
      [-36, 0, 0, 5.0, 7.5, 12.0, ICE, TEX.CONCRETE], [36, 0, 0, 5.0, 7.5, 12.0, ICE, TEX.CONCRETE],
    ].forEach(([x, y, z, w, h, d, col, tex]) => boxes.push(makeBox(x, y, z, w, h, d, col, tex)));

    // Heated Thermal Jump Pads
    [{ x: 0, y: 0, z: -15, power: 16.5 }, { x: 0, y: 0, z: 15, power: 16.5 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.4, 0.28, 3.4, RESCUE_ORANGE, TEX.HAZARD, 0.5, false));
    });

    boostRings.push(
      { x: 0, y: 15, z: -24, radius: 4.3, cooldown: 0 }, { x: 0, y: 15, z: 24, radius: 4.3, cooldown: 0 },
      { x: -24, y: 13, z: 0, radius: 4.2, cooldown: 0 }, { x: 24, y: 13, z: 0, radius: 4.2, cooldown: 0 },
      { x: 0, y: 24, z: 0, radius: 4.8, cooldown: 0 }
    );

    return {
      id: 'arctic', name: '极地科研站 Arctic', halfSize, ceiling: 45,
      skyTop: [0.34, 0.62, 0.90], skyHorizon: [0.88, 0.94, 0.99], fogColor: [0.86, 0.93, 0.98], fogNear: 48, fogFar: 170, sunDir: [0.48, 0.72, 0.50],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -42, y: 0.2, z: -40, yaw: 2.35 }, { x: 42, y: 0.2, z: -40, yaw: -2.35 }, { x: -42, y: 0.2, z: 40, yaw: 0.78 }, { x: 42, y: 0.2, z: 40, yaw: -0.78 }, { x: 0, y: 0.2, z: -44, yaw: 3.14 }, { x: 0, y: 0.2, z: 44, yaw: 0 }, { x: -42, y: 0.2, z: -12, yaw: 1.57 }, { x: 42, y: 0.2, z: 12, yaw: -1.57 }],
      teamSpawns: {
        blue: [
          { x: -38, y: 0.2, z: -44, yaw: 3.14 }, { x: -26, y: 0.2, z: -44, yaw: 3.14 },
          { x: -14, y: 0.2, z: -44, yaw: 3.14 }, { x: 0, y: 0.2, z: -44, yaw: 3.14 },
          { x: 14, y: 0.2, z: -44, yaw: 3.14 }, { x: 26, y: 0.2, z: -44, yaw: 3.14 },
          { x: 38, y: 0.2, z: -44, yaw: 3.14 }, { x: -44, y: 0.2, z: -34, yaw: 2.4 },
        ],
        red: [
          { x: -38, y: 0.2, z: 44, yaw: 0 }, { x: -26, y: 0.2, z: 44, yaw: 0 },
          { x: -14, y: 0.2, z: 44, yaw: 0 }, { x: 0, y: 0.2, z: 44, yaw: 0 },
          { x: 14, y: 0.2, z: 44, yaw: 0 }, { x: 26, y: 0.2, z: 44, yaw: 0 },
          { x: 38, y: 0.2, z: 44, yaw: 0 }, { x: 44, y: 0.2, z: 34, yaw: -0.7 },
        ],
      },
      bombSites: [
        { id: 'A', x: -26, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 26, y: 0, z: 0, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -38, yaw: 2.35 }, { x: 38, y: 14, z: 38, yaw: -0.78 }, { x: 38, y: 15, z: -38, yaw: -2.35 }, { x: -38, y: 15, z: 38, yaw: 0.78 }, { x: 0, y: 18, z: -40, yaw: 3.14 }, { x: 0, y: 18, z: 40, yaw: 0 }],
    };
  }

  // ===== 5. CYBER ALLEY (Midnight Neon District & Elevated Monorail!) =====
  if (mapId === 'cyber') {
    const ASPHALT = [0.16, 0.19, 0.25];
    const TOWER = [0.22, 0.26, 0.34];
    const CYAN = [0.14, 0.92, 0.98];
    const AMBER = [1.0, 0.68, 0.16];
    const CORAL = [0.98, 0.28, 0.38];

    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, ASPHALT, TEX.TILE));
    // Illuminated street lane strips
    boxes.push(makeBox(0, 0, 0, 2.2, 0.08, halfSize * 1.9, CYAN, TEX.SOLID, 0.65, false));
    boxes.push(makeBox(0, 0, 0, halfSize * 1.9, 0.08, 2.2, AMBER, TEX.SOLID, 0.55, false));

    // Perimeter dark megastructure walls with glowing trim
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, 16, 2.5, TOWER, TEX.CONCRETE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, 16, 2.5, TOWER, TEX.CONCRETE));
    boxes.push(makeBox(-halfSize, 0, 0, 2.5, 16, halfSize * 2, TOWER, TEX.CONCRETE));
    boxes.push(makeBox(halfSize, 0, 0, 2.5, 16, halfSize * 2, TOWER, TEX.CONCRETE));

    // 4 Towering Neon District Megablocks framing the central intersection
    [
      [-24, -24, 24, CYAN], [24, -24, 20, AMBER],
      [-24, 24, 20, CORAL], [24, 24, 26, CYAN],
    ].forEach(([tx, tz, h, neon]) => {
      boxes.push(makeBox(tx, 0, tz, 18, h, 18, TOWER, TEX.CONCRETE));
      // Glowing vertical neon billboards on inner faces
      boxes.push(makeBox(tx + (tx < 0 ? 9.2 : -9.2), 6, tz, 0.4, h - 9, 6.5, neon, TEX.GLASS, 0.85, false));
      boxes.push(makeBox(tx, 6, tz + (tz < 0 ? 9.2 : -9.2), 6.5, h - 9, 0.4, neon, TEX.GLASS, 0.85, false));
      // Glowing rooftop halo rim
      boxes.push(makeBox(tx, h, tz, 18.4, 0.7, 18.4, neon, TEX.SOLID, 0.9, false));
    });

    // Central Elevated Monorail Viaduct (playable mid-bridge + underpass!)
    boxes.push(makeBox(0, 5.6, 0, 8.0, 1.2, 74, [0.28, 0.34, 0.42], TEX.METAL));
    boxes.push(makeBox(-4.2, 6.8, 0, 0.5, 0.9, 74, CYAN, TEX.SOLID, 0.85));
    boxes.push(makeBox(4.2, 6.8, 0, 0.5, 0.9, 74, CYAN, TEX.SOLID, 0.85));
    // Viaduct support pylons
    [-22, 0, 22].forEach((pz) => boxes.push(makeBox(0, 0, pz, 3.6, 5.6, 3.6, TOWER, TEX.CONCRETE)));
    // Stairs up to central monorail deck (North & South)
    addStairs(boxes, 0, 0, -45.5, 4.6, 5.6, 8.5, '+z', 11, [0.36, 0.42, 0.50], TEX.METAL);
    addStairs(boxes, 0, 0, 45.5, 4.6, 5.6, 8.5, '-z', 11, [0.36, 0.42, 0.50], TEX.METAL);

    // High-altitude Neon Sky-Arches spanning East-West for drone slalom!
    boxes.push(makeBox(0, 15.5, -24, 30, 1.4, 4.2, [0.26, 0.32, 0.40], TEX.METAL));
    boxes.push(makeBox(0, 15.5, 24, 30, 1.4, 4.2, [0.26, 0.32, 0.40], TEX.METAL));

    // Street-level cyber kiosks & cover blocks
    [
      [-12, 0, -10, 3.4, 2.6, 3.4, CORAL], [12, 0, 10, 3.4, 2.6, 3.4, CYAN],
      [-12, 0, 10, 3.4, 2.6, 3.4, AMBER], [12, 0, -10, 3.4, 2.6, 3.4, CORAL],
      [-36, 0, 0, 4.2, 3.2, 8.0, TOWER], [36, 0, 0, 4.2, 3.2, 8.0, TOWER],
    ].forEach(([x, y, z, w, h, d, col]) => boxes.push(makeBox(x, y, z, w, h, d, col, TEX.GLASS, 0.28)));

    [{ x: -12, y: 0, z: 0, power: 18.5 }, { x: 12, y: 0, z: 0, power: 18.5 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.4, 0.28, 3.4, CYAN, TEX.HAZARD, 0.7, false));
    });

    boostRings.push(
      { x: 0, y: 11.5, z: -24, radius: 4.3, cooldown: 0 }, { x: 0, y: 11.5, z: 24, radius: 4.3, cooldown: 0 },
      { x: 0, y: 12.5, z: 0, radius: 4.5, cooldown: 0 }, { x: -24, y: 12, z: 0, radius: 4.0, cooldown: 0 },
      { x: 24, y: 12, z: 0, radius: 4.0, cooldown: 0 }
    );

    return {
      id: 'cyber', name: '霓虹夜市 Cyber Alley', halfSize, ceiling: 48,
      skyTop: [0.05, 0.11, 0.20], skyHorizon: [0.12, 0.24, 0.36], fogColor: [0.10, 0.20, 0.30], fogNear: 44, fogFar: 165, sunDir: [0.35, 0.85, 0.40],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -42, y: 0.2, z: -42, yaw: 2.35 }, { x: 42, y: 0.2, z: -42, yaw: -2.35 }, { x: -42, y: 0.2, z: 42, yaw: 0.78 }, { x: 42, y: 0.2, z: 42, yaw: -0.78 }, { x: -40, y: 0.2, z: 0, yaw: 1.57 }, { x: 40, y: 0.2, z: 0, yaw: -1.57 }, { x: 0, y: 7.0, z: -32, yaw: 3.14 }, { x: 0, y: 7.0, z: 32, yaw: 0 }],
      teamSpawns: {
        blue: [
          { x: -40, y: 0.2, z: -44, yaw: 3.14 }, { x: -30, y: 0.2, z: -44, yaw: 3.14 },
          { x: -20, y: 0.2, z: -44, yaw: 3.14 }, { x: -10, y: 0.2, z: -44, yaw: 3.14 },
          { x: 10, y: 0.2, z: -44, yaw: 3.14 }, { x: 20, y: 0.2, z: -44, yaw: 3.14 },
          { x: 30, y: 0.2, z: -44, yaw: 3.14 }, { x: 40, y: 0.2, z: -44, yaw: 3.14 },
        ],
        red: [
          { x: -40, y: 0.2, z: 44, yaw: 0 }, { x: -30, y: 0.2, z: 44, yaw: 0 },
          { x: -20, y: 0.2, z: 44, yaw: 0 }, { x: -10, y: 0.2, z: 44, yaw: 0 },
          { x: 10, y: 0.2, z: 44, yaw: 0 }, { x: 20, y: 0.2, z: 44, yaw: 0 },
          { x: 30, y: 0.2, z: 44, yaw: 0 }, { x: 40, y: 0.2, z: 44, yaw: 0 },
        ],
      },
      bombSites: [
        { id: 'A', x: -24, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 24, y: 0, z: 0, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -38, yaw: 2.35 }, { x: 38, y: 14, z: 38, yaw: -0.78 }, { x: 38, y: 15, z: -38, yaw: -2.35 }, { x: -38, y: 15, z: 38, yaw: 0.78 }, { x: 0, y: 18, z: -40, yaw: 3.14 }, { x: 0, y: 18, z: 40, yaw: 0 }],
    };
  }

  // ===== 6. JUNGLE TEMPLE (Stepped Ancient Ziggurat & Mossy Stone Ruins) =====
  if (mapId === 'temple') {
    const MOSS_GROUND = [0.28, 0.44, 0.26];
    const STONE = [0.56, 0.58, 0.50];
    const STONE_DARK = [0.42, 0.46, 0.38];
    const GOLD = [0.94, 0.76, 0.22];
    const JADE = [0.18, 0.78, 0.56];

    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, MOSS_GROUND, TEX.TILE));
    // Ancient stone temple enclosure walls
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, 12, 3.0, STONE_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, 12, 3.0, STONE_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(-halfSize, 0, 0, 3.0, 12, halfSize * 2, STONE_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(halfSize, 0, 0, 3.0, 12, halfSize * 2, STONE_DARK, TEX.SANDSTONE));

    // Grand Central Stepped Pyramid (Ziggurat - climbable from all 4 cardinal sides!)
    boxes.push(makeBox(0, 0, 0, 22, 2.8, 22, STONE, TEX.SANDSTONE));
    boxes.push(makeBox(0, 2.8, 0, 15, 2.8, 15, STONE_DARK, TEX.SANDSTONE));
    boxes.push(makeBox(0, 5.6, 0, 9, 2.8, 9, STONE, TEX.SANDSTONE));
    // Golden Sanctuary Altar at summit!
    boxes.push(makeBox(0, 8.4, 0, 4.6, 0.9, 4.6, GOLD, TEX.SOLID, 0.35));
    [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]].forEach(([px, pz]) => {
      boxes.push(makeBox(px, 9.3, pz, 0.9, 4.6, 0.9, STONE, TEX.SANDSTONE));
    });
    boxes.push(makeBox(0, 13.9, 0, 5.6, 1.1, 5.6, GOLD, TEX.SANDSTONE, 0.22));
    boxes.push(makeBox(0, 10.6, 0, 1.6, 1.6, 1.6, JADE, TEX.SOLID, 0.95));

    // 4 Grand Pyramid Staircases ascending all 3 tiers (0 -> 8.4m)
    addStairs(boxes, 0, 0, 18.5, 4.6, 8.4, 14.0, '-z', 16, STONE, TEX.SANDSTONE);
    addStairs(boxes, 0, 0, -18.5, 4.6, 8.4, 14.0, '+z', 16, STONE, TEX.SANDSTONE);
    addStairs(boxes, 18.5, 0, 0, 4.6, 8.4, 14.0, '-x', 16, STONE, TEX.SANDSTONE);
    addStairs(boxes, -18.5, 0, 0, 4.6, 8.4, 14.0, '+x', 16, STONE, TEX.SANDSTONE);

    // 4 Corner Ancient Ruin Archways & Monoliths
    [[-30, -30], [30, -30], [-30, 30], [30, 30]].forEach(([rx, rz]) => {
      boxes.push(makeBox(rx - 5, 0, rz, 3.2, 11, 3.2, STONE_DARK, TEX.SANDSTONE));
      boxes.push(makeBox(rx + 5, 0, rz, 3.2, 11, 3.2, STONE_DARK, TEX.SANDSTONE));
      boxes.push(makeBox(rx, 9.2, rz, 14, 2.2, 4.0, STONE, TEX.SANDSTONE));
      boxes.push(makeBox(rx, 11.4, rz, 10, 0.8, 3.0, GOLD, TEX.SOLID, 0.2, false));
    });

    // Jungle Trees (blocky trunks + vibrant canopy blocks) & Ruin Cover
    [[-28, 0, -6], [28, 0, 6], [-28, 0, 6], [28, 0, -6], [-6, 0, -34], [6, 0, 34]].forEach(([tx, ty, tz]) => {
      boxes.push(makeBox(tx, ty, tz, 1.8, 8.5, 1.8, [0.42, 0.28, 0.16], TEX.CRATE));
      boxes.push(makeBox(tx, 7.5, tz, 6.8, 3.4, 6.8, [0.18, 0.48, 0.22], TEX.CONCRETE));
      boxes.push(makeBox(tx, 10.9, tz, 4.4, 2.2, 4.4, [0.24, 0.58, 0.26], TEX.CONCRETE));
    });

    // Jade Jump Pads launching up to the pyramid summit
    [{ x: -16, y: 0, z: -16, power: 18.0 }, { x: 16, y: 0, z: 16, power: 18.0 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.4, 0.28, 3.4, JADE, TEX.HAZARD, 0.55, false));
    });

    boostRings.push(
      { x: 0, y: 19, z: 0, radius: 4.8, cooldown: 0 },
      { x: -30, y: 5.5, z: -30, radius: 3.6, cooldown: 0 }, { x: 30, y: 5.5, z: 30, radius: 3.6, cooldown: 0 },
      { x: -30, y: 5.5, z: 30, radius: 3.6, cooldown: 0 }, { x: 30, y: 5.5, z: -30, radius: 3.6, cooldown: 0 }
    );

    return {
      id: 'temple', name: '丛林神庙 Jungle Temple', halfSize, ceiling: 46,
      skyTop: [0.22, 0.56, 0.62], skyHorizon: [0.76, 0.88, 0.78], fogColor: [0.70, 0.84, 0.74], fogNear: 46, fogFar: 170, sunDir: [0.55, 0.78, 0.30],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -40, y: 0.2, z: -40, yaw: 2.35 }, { x: 40, y: 0.2, z: -40, yaw: -2.35 }, { x: -40, y: 0.2, z: 40, yaw: 0.78 }, { x: 40, y: 0.2, z: 40, yaw: -0.78 }, { x: 0, y: 0.2, z: -42, yaw: 3.14 }, { x: 0, y: 0.2, z: 42, yaw: 0 }, { x: -42, y: 0.2, z: 0, yaw: 1.57 }, { x: 42, y: 0.2, z: 0, yaw: -1.57 }],
      teamSpawns: {
        blue: [
          { x: -36, y: 0.2, z: -44, yaw: 3.14 }, { x: -24, y: 0.2, z: -44, yaw: 3.14 },
          { x: -14, y: 0.2, z: -44, yaw: 3.14 }, { x: 0, y: 0.2, z: -44, yaw: 3.14 },
          { x: 14, y: 0.2, z: -44, yaw: 3.14 }, { x: 24, y: 0.2, z: -44, yaw: 3.14 },
          { x: 36, y: 0.2, z: -44, yaw: 3.14 }, { x: -44, y: 0.2, z: -34, yaw: 2.4 },
        ],
        red: [
          { x: -36, y: 0.2, z: 44, yaw: 0 }, { x: -24, y: 0.2, z: 44, yaw: 0 },
          { x: -14, y: 0.2, z: 44, yaw: 0 }, { x: 0, y: 0.2, z: 44, yaw: 0 },
          { x: 14, y: 0.2, z: 44, yaw: 0 }, { x: 24, y: 0.2, z: 44, yaw: 0 },
          { x: 36, y: 0.2, z: 44, yaw: 0 }, { x: 44, y: 0.2, z: 34, yaw: -0.7 },
        ],
      },
      bombSites: [
        { id: 'A', x: -41, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 41, y: 0, z: 0, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -38, yaw: 2.35 }, { x: 38, y: 14, z: 38, yaw: -0.78 }, { x: 38, y: 15, z: -38, yaw: -2.35 }, { x: -38, y: 15, z: 38, yaw: 0.78 }, { x: 0, y: 18, z: -40, yaw: 3.14 }, { x: 0, y: 18, z: 40, yaw: 0 }],
    };
  }

  // ===== 7. CARRIER DECK (Naval Aircraft Carrier Flight Deck & Command Island) =====
  if (mapId === 'carrier') {
    const DECK = [0.26, 0.29, 0.34];
    const HULL = [0.42, 0.47, 0.54];
    const JET_GREY = [0.52, 0.58, 0.64];
    const STRIPE = [0.96, 0.84, 0.24];

    // Flight deck floor + runway centerline markings
    boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, DECK, TEX.TILE));
    for (let z = -42; z <= 42; z += 12) {
      boxes.push(makeBox(-8, 0, z, 1.4, 0.08, 6.2, STRIPE, TEX.SOLID, 0.25, false));
    }
    boxes.push(makeBox(-24, 0, 0, 1.0, 0.08, 96, [0.92, 0.94, 0.96], TEX.SOLID, 0.15, false));
    boxes.push(makeBox(10, 0, 0, 1.0, 0.08, 96, [0.92, 0.94, 0.96], TEX.SOLID, 0.15, false));

    // Low naval safety rails / blast deflectors on deck edges
    boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, 2.2, 2.0, HULL, TEX.METAL));
    boxes.push(makeBox(0, 0, halfSize, halfSize * 2, 2.2, 2.0, HULL, TEX.METAL));
    boxes.push(makeBox(-halfSize, 0, 0, 2.0, 2.2, halfSize * 2, HULL, TEX.METAL));
    boxes.push(makeBox(halfSize, 0, 0, 2.0, 2.2, halfSize * 2, HULL, TEX.METAL));

    // Iconic Starboard Command Island / Conning Tower (East side!)
    boxes.push(makeBox(30, 0, 0, 14, 7.0, 32, HULL, TEX.CONCRETE));
    boxes.push(makeBox(30, 7.0, -2, 11, 7.5, 20, [0.48, 0.54, 0.60], TEX.METAL));
    // Glowing Navigation Bridge Windows
    boxes.push(makeBox(24.3, 9.5, -2, 0.5, 3.0, 17, [0.22, 0.86, 0.98], TEX.GLASS, 0.55, false));
    boxes.push(makeBox(30, 9.5, -12.2, 9.5, 3.0, 0.5, [0.22, 0.86, 0.98], TEX.GLASS, 0.55, false));
    // Radar Mast & Satcom Dome atop Island
    boxes.push(makeBox(30, 14.5, -4, 3.4, 12, 3.4, [0.36, 0.42, 0.48], TEX.METAL));
    boxes.push(makeBox(30, 22, -4, 9.0, 1.6, 1.2, [0.92, 0.94, 0.96], TEX.SOLID, 0.3));
    boxes.push(makeBox(30, 26.5, -4, 1.6, 1.6, 1.6, [1.0, 0.30, 0.20], TEX.SOLID, 0.95));
    // Climbable stairs onto Carrier Island mid-deck
    addStairs(boxes, 30, 0, 24.5, 4.4, 7.0, 8.5, '-z', 14, [0.38, 0.44, 0.50], TEX.METAL);

    // 3 Parked Voxel Tactical Fighter Jets on the deck (usable as dramatic cover!)
    [
      { x: -28, z: -24, yaw: 0 },
      { x: -28, z: 22, yaw: 0 },
      { x: 4, z: -30, yaw: 0 },
    ].forEach((j) => {
      // Fuselage
      boxes.push(makeBox(j.x, 0.6, j.z, 2.8, 1.8, 12.5, JET_GREY, TEX.METAL));
      // Swept Wing Block
      boxes.push(makeBox(j.x, 1.0, j.z + 1.0, 11.5, 0.7, 4.6, [0.46, 0.52, 0.58], TEX.METAL));
      // Cockpit Canopy
      boxes.push(makeBox(j.x, 2.4, j.z - 2.2, 1.6, 1.1, 3.6, [0.24, 0.78, 0.96], TEX.GLASS, 0.35));
      // Twin Tail Fins
      boxes.push(makeBox(j.x - 1.2, 2.4, j.z + 4.8, 0.5, 2.8, 2.6, [0.92, 0.34, 0.22], TEX.SOLID));
      boxes.push(makeBox(j.x + 1.2, 2.4, j.z + 4.8, 0.5, 2.8, 2.6, [0.92, 0.34, 0.22], TEX.SOLID));
    });

    // Jet Blast Deflector Ramp + Ordnance Crates + Deck Munitions Tow Trucks
    boxes.push(makeBox(-8, 0, -6, 10, 2.4, 1.6, STRIPE, TEX.HAZARD));
    boxes.push(makeBox(-8, 0, 10, 10, 2.4, 1.6, STRIPE, TEX.HAZARD));
    [[-14, 0, 2, 3.4, 2.2, 3.4], [6, 0, 16, 4.2, 2.4, 2.6], [10, 0, -4, 3.2, 2.6, 5.2], [-34, 0, 0, 4.8, 2.8, 4.8]]
      .forEach(([x, y, z, w, h, d]) => boxes.push(makeBox(x, y, z, w, h, d, [0.78, 0.58, 0.34], TEX.CRATE)));

    // Steam Catapult Launch Jump Pads!
    [{ x: -8, y: 0, z: -26, power: 19.0 }, { x: -8, y: 0, z: 26, power: 19.0 }].forEach((p) => {
      jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 4.0, 0.28, 4.0, [0.22, 0.88, 0.98], TEX.HAZARD, 0.6, false));
    });

    boostRings.push(
      { x: -8, y: 10, z: -22, radius: 4.5, cooldown: 0 }, { x: -8, y: 10, z: 22, radius: 4.5, cooldown: 0 },
      { x: -8, y: 16, z: 0, radius: 4.8, cooldown: 0 }, { x: 16, y: 14, z: -12, radius: 4.2, cooldown: 0 },
      { x: 30, y: 21, z: 16, radius: 4.4, cooldown: 0 }
    );

    return {
      id: 'carrier', name: '航空母舰 Carrier Deck', halfSize, ceiling: 48,
      skyTop: [0.16, 0.46, 0.84], skyHorizon: [0.68, 0.86, 0.96], fogColor: [0.64, 0.82, 0.94], fogNear: 58, fogFar: 195, sunDir: [0.50, 0.82, -0.28],
      boxes, jumpPads, boostRings,
      infantrySpawns: [{ x: -40, y: 0.2, z: -42, yaw: 2.35 }, { x: 16, y: 0.2, z: -42, yaw: -2.6 }, { x: -40, y: 0.2, z: 42, yaw: 0.78 }, { x: 16, y: 0.2, z: 42, yaw: -0.5 }, { x: -42, y: 0.2, z: 0, yaw: 1.57 }, { x: 30, y: 7.2, z: 12, yaw: -1.57 }, { x: -8, y: 0.2, z: -42, yaw: 3.14 }, { x: -8, y: 0.2, z: 42, yaw: 0 }],
      teamSpawns: {
        blue: [
          { x: -40, y: 0.2, z: -44, yaw: 3.14 }, { x: -28, y: 0.2, z: -44, yaw: 3.14 },
          { x: -16, y: 0.2, z: -44, yaw: 3.14 }, { x: -6, y: 0.2, z: -44, yaw: 3.14 },
          { x: 6, y: 0.2, z: -44, yaw: 3.14 }, { x: 18, y: 0.2, z: -44, yaw: 3.14 },
          { x: 30, y: 0.2, z: -44, yaw: 3.14 }, { x: 40, y: 0.2, z: -44, yaw: 3.14 },
        ],
        red: [
          { x: -40, y: 0.2, z: 44, yaw: 0 }, { x: -28, y: 0.2, z: 44, yaw: 0 },
          { x: -16, y: 0.2, z: 44, yaw: 0 }, { x: -6, y: 0.2, z: 44, yaw: 0 },
          { x: 6, y: 0.2, z: 44, yaw: 0 }, { x: 18, y: 0.2, z: 44, yaw: 0 },
          { x: 30, y: 0.2, z: 44, yaw: 0 }, { x: 40, y: 0.2, z: 44, yaw: 0 },
        ],
      },
      bombSites: [
        { id: 'A', x: -23, y: 0, z: 0, radius: 5.5 },
        { id: 'B', x: 17, y: 0, z: 5, radius: 5.5 },
      ],
      droneSpawns: [{ x: -38, y: 14, z: -38, yaw: 2.35 }, { x: 20, y: 15, z: 38, yaw: -0.6 }, { x: 20, y: 15, z: -38, yaw: -2.4 }, { x: -38, y: 14, z: 38, yaw: 0.78 }, { x: -8, y: 18, z: -42, yaw: 3.14 }, { x: -8, y: 18, z: 42, yaw: 0 }],
    };
  }

  // ===== 8. DEFAULT: SANDSTORM OUTPOST =====
  boxes.push(makeBox(0, -2, 0, halfSize * 2, 2, halfSize * 2, [0.78, 0.72, 0.60], TEX.TILE));
  const wallH = 10;
  boxes.push(makeBox(0, 0, -halfSize, halfSize * 2, wallH, 2.5, [0.84, 0.75, 0.58], TEX.SANDSTONE));
  boxes.push(makeBox(0, 0, halfSize, halfSize * 2, wallH, 2.5, [0.84, 0.75, 0.58], TEX.SANDSTONE));
  boxes.push(makeBox(-halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.84, 0.75, 0.58], TEX.SANDSTONE));
  boxes.push(makeBox(halfSize, 0, 0, 2.5, wallH, halfSize * 2, [0.84, 0.75, 0.58], TEX.SANDSTONE));

  boxes.push(makeBox(0, 0, 0, 7, 4.2, 7, [0.82, 0.74, 0.59], TEX.SANDSTONE));
  boxes.push(makeBox(0, 4.2, 0, 4.6, 3.0, 4.6, [0.76, 0.56, 0.34], TEX.CRATE));
  boxes.push(makeBox(-5.2, 0, 0, 3.0, 2.2, 3.2, [0.78, 0.58, 0.35], TEX.CRATE));
  boxes.push(makeBox(5.2, 0, 0, 3.0, 2.2, 3.2, [0.78, 0.58, 0.35], TEX.CRATE));

  boxes.push(makeBox(-12, 0, -22, 10, 6.2, 8, [0.86, 0.77, 0.60], TEX.SANDSTONE));
  boxes.push(makeBox(12, 0, -22, 10, 6.2, 8, [0.86, 0.77, 0.60], TEX.SANDSTONE));
  boxes.push(makeBox(0, 4.6, -22, 14, 1.6, 8, [0.74, 0.66, 0.52], TEX.CONCRETE));
  boxes.push(makeBox(-9, 6.2, -18.5, 10, 1.1, 0.9, [0.80, 0.72, 0.56], TEX.SANDSTONE));
  boxes.push(makeBox(9, 6.2, -18.5, 10, 1.1, 0.9, [0.80, 0.72, 0.56], TEX.SANDSTONE));
  addStairs(boxes, -26.5, 0, -22, 4.2, 6.2, 9.5, '+x', 12, [0.68, 0.64, 0.56], TEX.CONCRETE);

  boxes.push(makeBox(-12, 0, 22, 10, 6.2, 8, [0.86, 0.77, 0.60], TEX.SANDSTONE));
  boxes.push(makeBox(12, 0, 22, 10, 6.2, 8, [0.86, 0.77, 0.60], TEX.SANDSTONE));
  boxes.push(makeBox(0, 4.6, 22, 14, 1.6, 8, [0.74, 0.66, 0.52], TEX.CONCRETE));
  boxes.push(makeBox(-9, 6.2, 18.5, 10, 1.1, 0.9, [0.80, 0.72, 0.56], TEX.SANDSTONE));
  boxes.push(makeBox(9, 6.2, 18.5, 10, 1.1, 0.9, [0.80, 0.72, 0.56], TEX.SANDSTONE));
  addStairs(boxes, 26.5, 0, 22, 4.2, 6.2, 9.5, '-x', 12, [0.68, 0.64, 0.56], TEX.CONCRETE);

  boxes.push(makeBox(-28, 0, 0, 11, 5.2, 22, [0.64, 0.67, 0.70], TEX.CONCRETE));
  boxes.push(makeBox(-28, 5.2, -9, 11, 7.5, 4, [0.80, 0.72, 0.57], TEX.SANDSTONE));
  addStairs(boxes, -28, 0, 19.2, 4.2, 5.2, 8.2, '-z', 10, [0.56, 0.60, 0.64], TEX.METAL);

  boxes.push(makeBox(28, 0, 0, 11, 5.2, 22, [0.64, 0.67, 0.70], TEX.CONCRETE));
  boxes.push(makeBox(28, 5.2, 9, 11, 7.5, 4, [0.80, 0.72, 0.57], TEX.SANDSTONE));
  addStairs(boxes, 28, 0, -19.2, 4.2, 5.2, 8.2, '+z', 10, [0.56, 0.60, 0.64], TEX.METAL);

  [
    [-14, 0, -8, 2.8, 2.3, 2.8, [0.78, 0.57, 0.34], TEX.CRATE], [14, 0, 8, 2.8, 2.3, 2.8, [0.78, 0.57, 0.34], TEX.CRATE],
    [-14, 0, 8, 4.2, 1.8, 1.6, [0.68, 0.66, 0.62], TEX.CONCRETE], [14, 0, -8, 4.2, 1.8, 1.6, [0.68, 0.66, 0.62], TEX.CONCRETE],
    [0, 0, -35, 8.0, 2.6, 2.4, [0.78, 0.57, 0.34], TEX.CRATE], [0, 0, 35, 8.0, 2.6, 2.4, [0.78, 0.57, 0.34], TEX.CRATE],
    [-38, 0, -28, 5.0, 3.6, 5.0, [0.82, 0.74, 0.58], TEX.SANDSTONE], [38, 0, 28, 5.0, 3.6, 5.0, [0.82, 0.74, 0.58], TEX.SANDSTONE],
    [-38, 0, 28, 3.2, 2.6, 3.2, [0.78, 0.57, 0.34], TEX.CRATE], [38, 0, -28, 3.2, 2.6, 3.2, [0.78, 0.57, 0.34], TEX.CRATE],
  ].forEach(([x, y, z, w, h, d, col, tex]) => boxes.push(makeBox(x, y, z, w, h, d, col, tex)));

  [{ x: -16, y: 0, z: 0, power: 15.5 }, { x: 16, y: 0, z: 0, power: 15.5 }].forEach((p) => {
    jumpPads.push(p); boxes.push(makeBox(p.x, 0, p.z, 3.2, 0.28, 3.2, [0.95, 0.74, 0.16], TEX.HAZARD, 0.45, false));
  });

  boostRings.push(
    { x: 0, y: 12, z: 0, radius: 4.4, cooldown: 0 }, { x: 0, y: 11, z: -22, radius: 4.0, cooldown: 0 },
    { x: 0, y: 11, z: 22, radius: 4.0, cooldown: 0 }, { x: -28, y: 12, z: 0, radius: 4.0, cooldown: 0 },
    { x: 28, y: 12, z: 0, radius: 4.0, cooldown: 0 }
  );

  return {
    id: 'sandstorm', name: '沙尘前哨 Sandstorm', halfSize, ceiling: 42,
    skyTop: [0.28, 0.58, 0.90], skyHorizon: [0.94, 0.87, 0.74], fogColor: [0.90, 0.84, 0.73], fogNear: 52, fogFar: 175, sunDir: [0.58, 0.76, 0.28],
    boxes, jumpPads, boostRings,
    infantrySpawns: [{ x: -38, y: 0.2, z: -38, yaw: 2.35 }, { x: 38, y: 0.2, z: -38, yaw: -2.35 }, { x: -38, y: 0.2, z: 38, yaw: 0.78 }, { x: 38, y: 0.2, z: 38, yaw: -0.78 }, { x: 0, y: 0.2, z: -42, yaw: 3.14 }, { x: 0, y: 0.2, z: 42, yaw: 0 }, { x: -42, y: 0.2, z: 0, yaw: 1.57 }, { x: 42, y: 0.2, z: 0, yaw: -1.57 }],
    teamSpawns: {
      blue: [
        { x: -34, y: 0.2, z: -43, yaw: 3.14 }, { x: -22, y: 0.2, z: -43, yaw: 3.14 },
        { x: -10, y: 0.2, z: -43, yaw: 3.14 }, { x: 0, y: 0.2, z: -43, yaw: 3.14 },
        { x: 10, y: 0.2, z: -43, yaw: 3.14 }, { x: 22, y: 0.2, z: -43, yaw: 3.14 },
        { x: 34, y: 0.2, z: -43, yaw: 3.14 }, { x: -44, y: 0.2, z: -38, yaw: 2.4 },
      ],
      red: [
        { x: -34, y: 0.2, z: 43, yaw: 0 }, { x: -22, y: 0.2, z: 43, yaw: 0 },
        { x: -10, y: 0.2, z: 43, yaw: 0 }, { x: 0, y: 0.2, z: 43, yaw: 0 },
        { x: 10, y: 0.2, z: 43, yaw: 0 }, { x: 22, y: 0.2, z: 43, yaw: 0 },
        { x: 34, y: 0.2, z: 43, yaw: 0 }, { x: 44, y: 0.2, z: 38, yaw: -0.7 },
      ],
    },
    bombSites: [
      { id: 'A', x: -42, y: 0, z: -4, radius: 5.5 },
      { id: 'B', x: 42, y: 0, z: 4, radius: 5.5 },
    ],
    droneSpawns: [{ x: -36, y: 11, z: -36, yaw: 2.35 }, { x: 36, y: 11, z: 36, yaw: -0.78 }, { x: 36, y: 11, z: -36, yaw: -2.35 }, { x: -36, y: 11, z: 36, yaw: 0.78 }, { x: 0, y: 14, z: -38, yaw: 3.14 }, { x: 0, y: 14, z: 38, yaw: 0 }],
  };
}
