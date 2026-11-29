import { clamp, vec3, v3Add, v3Scale, forwardFromYawPitch, rightFromYaw } from './math.js';
import {
  TEX, MAP_THEMES, buildMap, makeBox, addStairs, addWallWithOpening,
  addEnterableBuilding, addVehicle, addContainer, addTree, addBoulder,
  buildSpatialGrid, wireNavGraph,
} from './maps.js';

export const CUSTOM_MAPS_STORAGE_KEY = 'voxel_strike_custom_maps_v1';

export const EDITOR_TEXTURES = [
  { id: TEX.SOLID, label: '纯色 Solid' },
  { id: TEX.CONCRETE, label: '混凝土 Concrete' },
  { id: TEX.SANDSTONE, label: '砂岩 Sandstone' },
  { id: TEX.CRATE, label: '木箱 Crate' },
  { id: TEX.TILE, label: '地砖 Tile' },
  { id: TEX.METAL, label: '金属 Metal' },
  { id: TEX.HAZARD, label: '警示条纹 Hazard' },
  { id: TEX.GLASS, label: '发光玻璃 Glass' },
];

export const ENV_PRESETS = {
  desert: {
    label: '荒漠烈日',
    skyTop: '#4285cc', skyHorizon: '#e6d1b3', fogColor: '#d6c4a8', fogNear: 90, fogFar: 250,
    groundColor: '#948a7a', groundTex: TEX.CONCRETE, sunDir: [0.60, 0.76, 0.35],
  },
  urban: {
    label: '都市晴空',
    skyTop: '#337ad6', skyHorizon: '#bddbf5', fogColor: '#b3cce6', fogNear: 95, fogFar: 255,
    groundColor: '#6b7380', groundTex: TEX.TILE, sunDir: [0.52, 0.78, 0.34],
  },
  cyber: {
    label: '赛博霓虹夜',
    skyTop: '#0d1a33', skyHorizon: '#1f385c', fogColor: '#1a2e4d', fogNear: 80, fogFar: 230,
    groundColor: '#262e3d', groundTex: TEX.TILE, sunDir: [0.35, 0.85, 0.40],
  },
  arctic: {
    label: '极地冰原',
    skyTop: '#5299e0', skyHorizon: '#e0f0fc', fogColor: '#d6e8f7', fogNear: 88, fogFar: 240,
    groundColor: '#dbeaf7', groundTex: TEX.TILE, sunDir: [0.48, 0.72, 0.50],
  },
  sunset: {
    label: '山谷黄昏',
    skyTop: '#4770b8', skyHorizon: '#f0bd8a', fogColor: '#dbb38f', fogNear: 88, fogFar: 245,
    groundColor: '#a88057', groundTex: TEX.SANDSTONE, sunDir: [0.70, 0.54, 0.46],
  },
};

export const EDITOR_PALETTE = {
  blocks: [
    { type: 'cube', label: '方块 Cube', desc: '基础实心体块', defaults: { w: 4, h: 4, d: 4, color: '#8b95a5', tex: TEX.CONCRETE, collidable: true, emissive: 0 } },
    { type: 'plane', label: '平板 Plane', desc: '地面/屋顶/平台', defaults: { w: 16, h: 0.6, d: 16, color: '#64748b', tex: TEX.TILE, collidable: true, emissive: 0 } },
    { type: 'wall', label: '墙体 Wall', desc: '掩体与隔墙', defaults: { w: 12, h: 4, d: 1, color: '#94a3b8', tex: TEX.CONCRETE, collidable: true, emissive: 0 } },
    { type: 'ramp', label: '斜坡 Ramp', desc: '可步行坡道/楼梯', defaults: { w: 4, h: 3.6, d: 8, color: '#64748b', tex: TEX.METAL, collidable: true, emissive: 0 } },
    { type: 'pillar', label: '立柱 Pillar', desc: '支撑柱/塔柱', defaults: { w: 2, h: 8, d: 2, color: '#6b7280', tex: TEX.CONCRETE, collidable: true, emissive: 0 } },
    { type: 'glass', label: '发光玻璃 Glass', desc: '霓虹/玻璃饰板', defaults: { w: 6, h: 3.5, d: 0.6, color: '#38bdf8', tex: TEX.GLASS, collidable: true, emissive: 0.5 } },
  ],
  models: [
    { type: 'crate', label: '木箱 Crate', desc: '经典掩体/跳点', defaults: { w: 2.4, h: 2.4, d: 2.4, color: '#bd8a52', tex: TEX.CRATE, collidable: true } },
    { type: 'stack', label: '箱石堆 Stack', desc: '多层掩体组合', defaults: { w: 5.4, h: 3.2, d: 4.8, color: '#a87d4b', tex: TEX.CRATE, collidable: true } },
    { type: 'barrel', label: '油桶 Barrel', desc: '工业低掩体', defaults: { w: 1.2, h: 1.7, d: 1.2, color: '#dc2626', tex: TEX.METAL, collidable: true } },
    { type: 'container', label: '集装箱 Container', desc: '10m 货运集装箱', defaults: { w: 10, h: 3.2, d: 3.4, color: '#2563eb', tex: TEX.METAL, collidable: true } },
    { type: 'vehicle', label: '载具 Vehicle', desc: '轿车/货车/公交', defaults: { w: 5.8, h: 2.4, d: 2.4, color: '#d97706', accentColor: '#334155', vehicleKind: 'truck', collidable: true } },
    { type: 'tree', label: '树木 Tree', desc: '树干+树冠遮挡', defaults: { w: 5.2, h: 8.7, d: 5.2, color: '#3b7a42', accentColor: '#6b472b', scale: 1.0, collidable: true } },
    { type: 'doorway', label: '门框墙 Doorway', desc: '带可穿行门洞', defaults: { w: 10, h: 4, d: 0.8, color: '#9ca3af', tex: TEX.CONCRETE, collidable: true } },
    { type: 'window_wall', label: '窗户墙 Window', desc: '带架枪射击窗', defaults: { w: 10, h: 4, d: 0.8, color: '#9ca3af', tex: TEX.CONCRETE, collidable: true } },
    { type: 'house', label: '房屋 House', desc: '可进入四面开门屋', defaults: { w: 16, h: 3.8, d: 14, stories: 1, color: '#cbd5e1', accentColor: '#f59e0b', tex: TEX.CONCRETE, collidable: true } },
    { type: 'bridge', label: '高架桥 Bridge', desc: '带护栏过街天桥', defaults: { w: 18, h: 1.5, d: 5, color: '#64748b', accentColor: '#f59e0b', tex: TEX.METAL, collidable: true } },
  ],
  zones: [
    { type: 'spawn_ffa', label: '通用出生点 FFA', desc: '个人竞技/默认复活', defaults: { w: 2, h: 2.4, d: 2, color: '#38bdf8' } },
    { type: 'spawn_blue', label: '蓝队出生点 Blue', desc: '团队/爆破蓝方', defaults: { w: 2, h: 2.4, d: 2, color: '#2563eb' } },
    { type: 'spawn_red', label: '红队出生点 Red', desc: '团队/爆破红方', defaults: { w: 2, h: 2.4, d: 2, color: '#ef4444' } },
    { type: 'bomb_a', label: '爆破点 A', desc: 'C4 安放区 A', defaults: { w: 12, h: 2.5, d: 12, radius: 7.5, color: '#f59e0b' } },
    { type: 'bomb_b', label: '爆破点 B', desc: 'C4 安放区 B', defaults: { w: 12, h: 2.5, d: 12, radius: 7.5, color: '#fb923c' } },
    { type: 'death_zone', label: '死亡区 Death', desc: '触碰即淘汰/回点', defaults: { w: 12, h: 2.0, d: 12, color: '#dc2626', visibleInGame: true } },
    { type: 'score_zone', label: '得分区 Score', desc: '停留持续加分', defaults: { w: 8, h: 2.6, d: 8, scoreRate: 25, color: '#22c55e', visibleInGame: true } },
    { type: 'checkpoint', label: '检查点 Checkpoint', desc: '跑酷/闯关复活点', defaults: { w: 4, h: 3.0, d: 4, color: '#10b981' } },
    { type: 'jump_pad', label: '弹跳垫 JumpPad', desc: '高速垂直弹射', defaults: { w: 3.6, h: 0.4, d: 3.6, power: 19, color: '#f59e0b' } },
    { type: 'boost_ring', label: '加速环 Ring', desc: '无人机穿环加速', defaults: { w: 10, h: 10, d: 2, radius: 5.0, color: '#22d3ee' } },
  ],
  logic: [
    { type: 'trigger', label: '触发器 Trigger', desc: '进入触发机关/脚本', defaults: { w: 5, h: 3.2, d: 5, tag: 'trigger_1', action: 'open_gate', targetTag: 'gate_1', duration: 6, message: '机关已触发！', tx: 0, ty: 2, tz: 0, scoreAmt: 100, boostY: 18, color: '#a855f7' } },
    { type: 'gate', label: '机关闸门 Gate', desc: '可开关实心大门', defaults: { w: 8, h: 4.5, d: 1.0, tag: 'gate_1', slideAxis: 'y', slideDist: 4.8, color: '#f59e0b', tex: TEX.HAZARD, collidable: true } },
    { type: 'platform', label: '移动平台 Platform', desc: '往复移动载人平台', defaults: { w: 6, h: 0.8, d: 6, moveAxis: 'x', moveRange: 10, moveSpeed: 1.4, color: '#06b6d4', tex: TEX.METAL, collidable: true } },
  ],
};

const ALL_PALETTE_ITEMS = [
  ...EDITOR_PALETTE.blocks,
  ...EDITOR_PALETTE.models,
  ...EDITOR_PALETTE.zones,
  ...EDITOR_PALETTE.logic,
];

export function getPaletteItem(type) {
  return ALL_PALETTE_ITEMS.find((p) => p.type === type) || EDITOR_PALETTE.blocks[0];
}

export function hexToRgb(hex, fallback = [0.55, 0.60, 0.68]) {
  if (Array.isArray(hex) && hex.length >= 3) return hex.slice(0, 3);
  if (typeof hex !== 'string') return fallback;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255,
    ];
  }
  if (clean.length !== 6) return fallback;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return fallback;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(rgb) {
  if (typeof rgb === 'string' && rgb.startsWith('#')) return rgb;
  if (!Array.isArray(rgb) || rgb.length < 3) return '#8899aa';
  const toH = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${toH(rgb[0])}${toH(rgb[1])}${toH(rgb[2])}`;
}

let _objSeq = 1;
export function nextObjId() {
  return `obj_${Date.now().toString(36)}_${(_objSeq++).toString(36)}`;
}

// =========================================================================
// SAFE VOXELSCRIPT (KRUNKSCRIPT-INSPIRED) PARSER — ZERO EVAL!
// =========================================================================
// Syntax examples:
//   onEnter(trigger_1) {
//     openGate(gate_1, 6);
//     message("大门已开启 6 秒！");
//   }
//   onEnter(finish_line) -> finishTimer(); addScore(250);
export function parseVoxelScript(scriptText = '') {
  const rules = [];
  const errors = [];
  if (!scriptText || !scriptText.trim()) return { rules, errors };

  const cleaned = scriptText.replace(/\/\/[^\n]*/g, '');
  const parseStatements = (body, triggerTag, lineHint) => {
    const actions = [];
    const stmts = body.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const st of stmts) {
      const m = st.match(/^([a-zA-Z_]\w*)\s*\(([^)]*)\)$/);
      if (!m) {
        errors.push(`语法无法识别 (${lineHint}): "${st}"`);
        continue;
      }
      const fn = m[1].toLowerCase();
      const rawArgs = m[2].trim();
      const args = rawArgs
        ? rawArgs.match(/(?:"[^"]*"|'[^']*'|[^,]+)/g).map((a) => a.trim().replace(/^["']|["']$/g, ''))
        : [];
      if (fn === 'opengate') actions.push({ type: 'open_gate', targetTag: args[0] || 'gate_1', duration: parseFloat(args[1]) || 6 });
      else if (fn === 'closegate') actions.push({ type: 'close_gate', targetTag: args[0] || 'gate_1' });
      else if (fn === 'togglegate') actions.push({ type: 'toggle_gate', targetTag: args[0] || 'gate_1' });
      else if (fn === 'teleport') actions.push({ type: 'teleport', x: parseFloat(args[0]) || 0, y: parseFloat(args[1]) || 2, z: parseFloat(args[2]) || 0 });
      else if (fn === 'boost') actions.push({ type: 'boost', vy: parseFloat(args[0]) || 18, fwd: parseFloat(args[1]) || 8 });
      else if (fn === 'addscore') actions.push({ type: 'add_score', amount: parseInt(args[0], 10) || 100 });
      else if (fn === 'heal') actions.push({ type: 'heal' });
      else if (fn === 'checkpoint') actions.push({ type: 'checkpoint' });
      else if (fn === 'starttimer') actions.push({ type: 'start_timer' });
      else if (fn === 'finishtimer') actions.push({ type: 'finish_timer' });
      else if (fn === 'message') actions.push({ type: 'message', text: args[0] || '触发成功！' });
      else errors.push(`未知指令 (${lineHint}): ${m[1]}()`);
    }
    if (actions.length) rules.push({ event: 'enter', tag: triggerTag, actions });
  };

  // Match block form: onEnter(tag) { ... }
  let rest = cleaned;
  const blockRe = /onEnter\s*\(\s*([a-zA-Z0-9_\-\u4e00-\u9fa5]+)\s*\)\s*\{([^}]*)\}/gi;
  let bm;
  while ((bm = blockRe.exec(cleaned)) !== null) {
    parseStatements(bm[2], bm[1].trim(), `onEnter(${bm[1].trim()})`);
  }
  rest = rest.replace(blockRe, '');

  // Match arrow single-line form: onEnter(tag) -> stmt1; stmt2;
  const arrowRe = /onEnter\s*\(\s*([a-zA-Z0-9_\-\u4e00-\u9fa5]+)\s*\)\s*->([^\n]+)/gi;
  let am;
  while ((am = arrowRe.exec(rest)) !== null) {
    parseStatements(am[2], am[1].trim(), `onEnter(${am[1].trim()})`);
  }
  rest = rest.replace(arrowRe, '').trim();
  if (rest.length > 0) {
    errors.push(`存在未归属 onEnter(...) 块的代码片段: "${rest.slice(0, 48)}"`);
  }
  return { rules, errors };
}

// =========================================================================
// CUSTOM MAP LOCAL STORAGE STORE (Publish / Update / Delete)
// =========================================================================
export function validateMapTitle(title) {
  const clean = (title || '').trim();
  if (!clean) return { ok: false, error: '地图标题不能为空！' };
  if (clean.includes("'")) {
    return { ok: false, error: "标题中不能包含单引号 (')，否则会导致地图异常无法打开！" };
  }
  if (clean.length > 42) return { ok: false, error: '地图标题过长（最多 42 个字符）。' };
  return { ok: true, title: clean };
}

export const CustomMapStore = {
  list() {
    try {
      const raw = localStorage.getItem(CUSTOM_MAPS_STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },
  get(name) {
    return this.list().find((m) => m.name === name) || null;
  },
  save(doc) {
    const check = validateMapTitle(doc.name);
    if (!check.ok) return check;
    const cleanDoc = JSON.parse(JSON.stringify(doc));
    cleanDoc.name = check.title;
    cleanDoc.updatedAt = Date.now();
    const list = this.list();
    const idx = list.findIndex((m) => m.name === cleanDoc.name);
    const isUpdate = idx >= 0;
    if (isUpdate) list[idx] = cleanDoc;
    else list.unshift(cleanDoc);
    try {
      localStorage.setItem(CUSTOM_MAPS_STORAGE_KEY, JSON.stringify(list));
      return { ok: true, isUpdate, title: cleanDoc.name };
    } catch (e) {
      return { ok: false, error: `浏览器本地存储空间不足：${e.message || e}` };
    }
  },
  remove(name) {
    const list = this.list().filter((m) => m.name !== name);
    try { localStorage.setItem(CUSTOM_MAPS_STORAGE_KEY, JSON.stringify(list)); } catch {}
  },
};

// =========================================================================
// BUILT-IN STARTER TEMPLATES & OFFICIAL MAP DISSECTOR
// =========================================================================
export function createStarterFlatDoc(name = '新手平地竞技场') {
  return {
    format: 'voxel-strike-map-v1',
    name,
    author: 'Player',
    config: {
      playHalf: 60,
      skyTop: '#337ad6',
      skyHorizon: '#bddbf5',
      fogColor: '#b3cce6',
      fogNear: 75,
      fogFar: 220,
      sunDir: [0.55, 0.80, 0.35],
      groundColor: '#5b6472',
      groundTex: TEX.TILE,
    },
    objects: [
      { id: nextObjId(), type: 'wall', x: 0, y: 0, z: 0, w: 12, h: 3.4, d: 1.2, rot: 0, color: '#94a3b8', tex: TEX.CONCRETE, collidable: true, emissive: 0 },
      { id: nextObjId(), type: 'crate', x: -12, y: 0, z: -8, w: 2.4, h: 2.4, d: 2.4, rot: 0, color: '#bd8a52', tex: TEX.CRATE, collidable: true },
      { id: nextObjId(), type: 'crate', x: 12, y: 0, z: 8, w: 2.4, h: 2.4, d: 2.4, rot: 0, color: '#bd8a52', tex: TEX.CRATE, collidable: true },
      { id: nextObjId(), type: 'container', x: -18, y: 0, z: 12, w: 10, h: 3.2, d: 3.4, rot: 90, color: '#2563eb', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'container', x: 18, y: 0, z: -12, w: 10, h: 3.2, d: 3.4, rot: 90, color: '#dc2626', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'ramp', x: 0, y: 0, z: -16, w: 4, h: 3.2, d: 8, rot: 0, color: '#64748b', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'plane', x: 0, y: 3.2, z: -24, w: 14, h: 0.5, d: 10, rot: 0, color: '#475569', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'spawn_blue', x: -8, y: 0.2, z: -42, w: 2, h: 2.4, d: 2, rot: 180, color: '#2563eb' },
      { id: nextObjId(), type: 'spawn_blue', x: 8, y: 0.2, z: -42, w: 2, h: 2.4, d: 2, rot: 180, color: '#2563eb' },
      { id: nextObjId(), type: 'spawn_red', x: -8, y: 0.2, z: 42, w: 2, h: 2.4, d: 2, rot: 0, color: '#ef4444' },
      { id: nextObjId(), type: 'spawn_red', x: 8, y: 0.2, z: 42, w: 2, h: 2.4, d: 2, rot: 0, color: '#ef4444' },
      { id: nextObjId(), type: 'spawn_ffa', x: -38, y: 0.2, z: 0, w: 2, h: 2.4, d: 2, rot: 90, color: '#38bdf8' },
      { id: nextObjId(), type: 'spawn_ffa', x: 38, y: 0.2, z: 0, w: 2, h: 2.4, d: 2, rot: 270, color: '#38bdf8' },
      { id: nextObjId(), type: 'bomb_a', x: -24, y: 0, z: 0, w: 10, h: 2.5, d: 10, radius: 7, color: '#f59e0b' },
      { id: nextObjId(), type: 'bomb_b', x: 24, y: 0, z: 0, w: 10, h: 2.5, d: 10, radius: 7, color: '#fb923c' },
    ],
    script: '// 示例：可以在左侧放 Trigger 触发器 + Gate 闸门，并在此编写逻辑\n',
  };
}

export function createParkourDemoDoc() {
  return {
    format: 'voxel-strike-map-v1',
    name: '赛博跑酷与机关闯关',
    author: 'MapMaker',
    config: {
      playHalf: 90,
      skyTop: '#0d1a33',
      skyHorizon: '#1f385c',
      fogColor: '#1a2e4d',
      fogNear: 70,
      fogFar: 220,
      sunDir: [0.35, 0.85, 0.40],
      groundColor: '#1e293b',
      groundTex: TEX.TILE,
    },
    objects: [
      // Start platform & spawns
      { id: nextObjId(), type: 'plane', x: 0, y: 3.0, z: 54, w: 18, h: 0.8, d: 14, rot: 0, color: '#334155', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'spawn_ffa', x: 0, y: 3.9, z: 58, w: 2, h: 2.4, d: 2, rot: 0, color: '#38bdf8' },
      { id: nextObjId(), type: 'spawn_blue', x: -4, y: 3.9, z: 58, w: 2, h: 2.4, d: 2, rot: 0, color: '#2563eb' },
      { id: nextObjId(), type: 'spawn_red', x: 4, y: 3.9, z: 58, w: 2, h: 2.4, d: 2, rot: 0, color: '#ef4444' },
      // Start timer trigger
      { id: nextObjId(), type: 'trigger', x: 0, y: 3.8, z: 48, w: 12, h: 3.2, d: 3, tag: 'start_line', action: 'start_timer', message: '跑酷计时开始！冲向终点！', color: '#22c55e' },
      // Lava Death Zone across the pit!
      { id: nextObjId(), type: 'death_zone', x: 0, y: 0.05, z: 0, w: 120, h: 1.2, d: 90, color: '#dc2626', visibleInGame: true },
      // Stepping stones & Moving Platforms!
      { id: nextObjId(), type: 'cube', x: 0, y: 3.0, z: 40, w: 5, h: 0.8, d: 5, rot: 0, color: '#0ea5e9', tex: TEX.GLASS, collidable: true, emissive: 0.45 },
      { id: nextObjId(), type: 'platform', x: 0, y: 3.4, z: 28, w: 6, h: 0.8, d: 6, moveAxis: 'x', moveRange: 10, moveSpeed: 1.35, color: '#06b6d4', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'platform', x: 0, y: 4.0, z: 14, w: 6, h: 0.8, d: 6, moveAxis: 'z', moveRange: 6, moveSpeed: 1.5, color: '#38bdf8', tex: TEX.METAL, collidable: true },
      // Mid Checkpoint Island + Gate Lock Switch!
      { id: nextObjId(), type: 'plane', x: 0, y: 4.2, z: -2, w: 18, h: 0.8, d: 14, rot: 0, color: '#334155', tex: TEX.CONCRETE, collidable: true },
      { id: nextObjId(), type: 'checkpoint', x: 0, y: 5.0, z: 2, w: 4, h: 3.0, d: 4, color: '#10b981' },
      // Switch trigger on left side of island opens the Gate!
      { id: nextObjId(), type: 'trigger', x: -6, y: 5.0, z: -2, w: 4, h: 3.0, d: 4, tag: 'gate_switch', action: 'open_gate', targetTag: 'laser_gate', duration: 8, message: '激光闸门已开启 8 秒，快冲过去！', color: '#a855f7' },
      // Walls flanking the Gate
      { id: nextObjId(), type: 'wall', x: -7, y: 5.0, z: -8, w: 4, h: 5.0, d: 1.2, rot: 0, color: '#475569', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'wall', x: 7, y: 5.0, z: -8, w: 4, h: 5.0, d: 1.2, rot: 0, color: '#475569', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'gate', x: 0, y: 5.0, z: -8, w: 10, h: 5.0, d: 1.0, tag: 'laser_gate', slideAxis: 'y', slideDist: 5.2, color: '#f59e0b', tex: TEX.HAZARD, collidable: true },
      // Jump Pad + Elevated Moving Platform to Victory!
      { id: nextObjId(), type: 'plane', x: 0, y: 4.2, z: -18, w: 10, h: 0.8, d: 8, rot: 0, color: '#475569', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'jump_pad', x: 0, y: 5.0, z: -20, w: 3.6, h: 0.4, d: 3.6, power: 21, color: '#f59e0b' },
      { id: nextObjId(), type: 'plane', x: 0, y: 10.5, z: -36, w: 14, h: 0.8, d: 12, rot: 0, color: '#334155', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'platform', x: 0, y: 10.5, z: -50, w: 6, h: 0.8, d: 6, moveAxis: 'y', moveRange: 3.5, moveSpeed: 1.3, color: '#a855f7', tex: TEX.METAL, collidable: true },
      // Finish Island + Score Zone + Finish Timer Trigger
      { id: nextObjId(), type: 'plane', x: 0, y: 12.0, z: -66, w: 20, h: 0.8, d: 16, rot: 0, color: '#1e293b', tex: TEX.TILE, collidable: true },
      { id: nextObjId(), type: 'score_zone', x: 0, y: 12.8, z: -66, w: 10, h: 3.2, d: 10, scoreRate: 40, color: '#22c55e', visibleInGame: true },
      { id: nextObjId(), type: 'trigger', x: 0, y: 12.8, z: -66, w: 10, h: 3.2, d: 10, tag: 'finish_line', action: 'finish_timer', scoreAmt: 300, message: '恭喜通关跑酷赛道！', color: '#fbbf24' },
    ],
    script: [
      '// VoxelScript 逻辑示例（支持 onEnter 触发多个动作）',
      'onEnter(start_line) {',
      '  startTimer();',
      '  message("赛博跑酷计时开始！小心脚下熔岩死亡区");',
      '}',
      'onEnter(gate_switch) {',
      '  openGate(laser_gate, 8);',
      '  message("闸门已开启 8 秒，快速通过并踩弹跳垫！");',
      '}',
      'onEnter(finish_line) {',
      '  finishTimer();',
      '  addScore(300);',
      '}',
    ].join('\n'),
  };
}

export function createMiniArenaDoc() {
  return {
    format: 'voxel-strike-map-v1',
    name: '集装箱快节奏竞技场',
    author: 'MapMaker',
    config: {
      playHalf: 64,
      skyTop: '#4285cc',
      skyHorizon: '#e6d1b3',
      fogColor: '#d6c4a8',
      fogNear: 70,
      fogFar: 210,
      sunDir: [0.6, 0.78, 0.35],
      groundColor: '#8d8373',
      groundTex: TEX.CONCRETE,
    },
    objects: [
      { id: nextObjId(), type: 'house', x: 0, y: 0, z: 0, w: 16, h: 3.8, d: 14, stories: 1, rot: 0, color: '#c4b59c', accentColor: '#f59e0b', tex: TEX.SANDSTONE, collidable: true },
      { id: nextObjId(), type: 'ramp', x: -12, y: 0, z: 0, w: 3.6, h: 3.8, d: 8, rot: 90, color: '#64748b', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'ramp', x: 12, y: 0, z: 0, w: 3.6, h: 3.8, d: 8, rot: 270, color: '#64748b', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'container', x: -24, y: 0, z: -18, w: 10, h: 3.2, d: 3.4, rot: 0, color: '#dc2626', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'container', x: 24, y: 0, z: 18, w: 10, h: 3.2, d: 3.4, rot: 0, color: '#2563eb', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'container', x: -26, y: 0, z: 16, w: 10, h: 3.2, d: 3.4, rot: 90, color: '#d97706', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'container', x: 26, y: 0, z: -16, w: 10, h: 3.2, d: 3.4, rot: 90, color: '#059669', tex: TEX.METAL, collidable: true },
      { id: nextObjId(), type: 'vehicle', x: 0, y: 0, z: -26, w: 8.6, h: 2.8, d: 2.8, rot: 0, color: '#d97706', accentColor: '#334155', vehicleKind: 'truck', collidable: true },
      { id: nextObjId(), type: 'vehicle', x: 0, y: 0, z: 26, w: 8.6, h: 2.8, d: 2.8, rot: 0, color: '#2563eb', accentColor: '#334155', vehicleKind: 'truck', collidable: true },
      { id: nextObjId(), type: 'stack', x: -16, y: 0, z: 0, w: 5.4, h: 3.2, d: 4.8, rot: 0, color: '#bd8a52', tex: TEX.CRATE, collidable: true },
      { id: nextObjId(), type: 'stack', x: 16, y: 0, z: 0, w: 5.4, h: 3.2, d: 4.8, rot: 0, color: '#bd8a52', tex: TEX.CRATE, collidable: true },
      { id: nextObjId(), type: 'jump_pad', x: -34, y: 0, z: 0, w: 3.6, h: 0.4, d: 3.6, power: 18, color: '#f59e0b' },
      { id: nextObjId(), type: 'jump_pad', x: 34, y: 0, z: 0, w: 3.6, h: 0.4, d: 3.6, power: 18, color: '#f59e0b' },
      { id: nextObjId(), type: 'score_zone', x: 0, y: 3.8, z: 0, w: 8, h: 2.4, d: 8, scoreRate: 20, color: '#22c55e', visibleInGame: true },
      { id: nextObjId(), type: 'spawn_blue', x: -12, y: 0.2, z: -48, w: 2, h: 2.4, d: 2, rot: 180, color: '#2563eb' },
      { id: nextObjId(), type: 'spawn_blue', x: 12, y: 0.2, z: -48, w: 2, h: 2.4, d: 2, rot: 180, color: '#2563eb' },
      { id: nextObjId(), type: 'spawn_red', x: -12, y: 0.2, z: 48, w: 2, h: 2.4, d: 2, rot: 0, color: '#ef4444' },
      { id: nextObjId(), type: 'spawn_red', x: 12, y: 0.2, z: 48, w: 2, h: 2.4, d: 2, rot: 0, color: '#ef4444' },
      { id: nextObjId(), type: 'spawn_ffa', x: -46, y: 0.2, z: -24, w: 2, h: 2.4, d: 2, rot: 90, color: '#38bdf8' },
      { id: nextObjId(), type: 'spawn_ffa', x: 46, y: 0.2, z: 24, w: 2, h: 2.4, d: 2, rot: 270, color: '#38bdf8' },
      { id: nextObjId(), type: 'bomb_a', x: -30, y: 0, z: -2, w: 10, h: 2.5, d: 10, radius: 7.5, color: '#f59e0b' },
      { id: nextObjId(), type: 'bomb_b', x: 30, y: 0, z: 2, w: 10, h: 2.5, d: 10, radius: 7.5, color: '#fb923c' },
    ],
    script: '',
  };
}

// Import any of the 8 official maps into an editable CustomMapDoc for inspection/remix!
export function importOfficialMapToDoc(mapId) {
  const m = buildMap(mapId);
  const t = MAP_THEMES[mapId] || MAP_THEMES.sandstorm;
  const objects = [];
  const playHalf = m.playHalf || 200;

  // Convert official static boxes (skipping the giant base ground slab & distant skybox backdrop outside playHalf+8)
  for (const b of m.boxes) {
    if (b.minY < -0.5 && b.w > playHalf * 1.5 && b.d > playHalf * 1.5) continue;
    if (Math.abs(b.x) > playHalf + 18 || Math.abs(b.z) > playHalf + 18) continue;
    objects.push({
      id: nextObjId(),
      type: 'cube',
      x: +b.x.toFixed(2),
      y: +b.minY.toFixed(2),
      z: +b.z.toFixed(2),
      w: +b.w.toFixed(2),
      h: +b.h.toFixed(2),
      d: +b.d.toFixed(2),
      rot: 0,
      color: rgbToHex(b.color),
      tex: b.tex,
      emissive: +(b.emissive || 0).toFixed(2),
      collidable: !!b.collidable,
    });
  }
  for (const sp of m.teamSpawns.blue) {
    objects.push({ id: nextObjId(), type: 'spawn_blue', x: sp.x, y: sp.y || 0.2, z: sp.z, w: 2, h: 2.4, d: 2, rot: Math.round(((sp.yaw || 0) * 180) / Math.PI), color: '#2563eb' });
  }
  for (const sp of m.teamSpawns.red) {
    objects.push({ id: nextObjId(), type: 'spawn_red', x: sp.x, y: sp.y || 0.2, z: sp.z, w: 2, h: 2.4, d: 2, rot: Math.round(((sp.yaw || 0) * 180) / Math.PI), color: '#ef4444' });
  }
  for (const sp of m.infantrySpawns.slice(0, 8)) {
    objects.push({ id: nextObjId(), type: 'spawn_ffa', x: sp.x, y: sp.y || 0.2, z: sp.z, w: 2, h: 2.4, d: 2, rot: Math.round(((sp.yaw || 0) * 180) / Math.PI), color: '#38bdf8' });
  }
  for (const bs of m.bombSites || []) {
    objects.push({ id: nextObjId(), type: bs.id === 'B' ? 'bomb_b' : 'bomb_a', x: bs.x, y: bs.y || 0, z: bs.z, w: 12, h: 2.5, d: 12, radius: bs.radius || 8, color: bs.id === 'B' ? '#fb923c' : '#f59e0b' });
  }
  for (const jp of m.jumpPads || []) {
    objects.push({ id: nextObjId(), type: 'jump_pad', x: jp.x, y: jp.y || 0, z: jp.z, w: 3.6, h: 0.4, d: 3.6, power: jp.power || 18, color: '#f59e0b' });
  }
  for (const br of m.boostRings || []) {
    objects.push({ id: nextObjId(), type: 'boost_ring', x: br.x, y: br.y || 16, z: br.z, w: 10, h: 10, d: 2, radius: br.radius || 5, color: '#22d3ee' });
  }

  return {
    format: 'voxel-strike-map-v1',
    name: `${t.name.split(' ')[0]} 改版`,
    author: 'Remix',
    config: {
      playHalf,
      skyTop: rgbToHex(t.skyTop),
      skyHorizon: rgbToHex(t.skyHorizon),
      fogColor: rgbToHex(t.fogColor),
      fogNear: t.fogNear,
      fogFar: t.fogFar,
      sunDir: t.sunDir.slice(),
      groundColor: rgbToHex(t.ground),
      groundTex: t.groundTex,
    },
    objects,
    script: `// 基于官方地图「${t.name}」导入拆解，可自由修改积木并添加机关脚本\n`,
  };
}

// =========================================================================
// CUSTOM MAP COMPILER -> FULL GAME RUNTIME MAP OBJECT
// =========================================================================
export function compileCustomMap(doc) {
  const cfg = doc.config || {};
  const playHalf = clamp(Number(cfg.playHalf) || 80, 40, 220);
  const halfSize = playHalf + 6;
  const boxes = [];
  const objectBounds = [];
  const jumpPads = [];
  const boostRings = [];
  const infantrySpawns = [];
  const blueSpawns = [];
  const redSpawns = [];
  const bombSites = [];
  const deathZones = [];
  const scoreZones = [];
  const checkpoints = [];
  const triggers = [];
  const gates = [];
  const platforms = [];

  // Base ground slab + natural perimeter boundary walls
  const groundCol = hexToRgb(cfg.groundColor, [0.42, 0.46, 0.52]);
  const groundTex = cfg.groundTex ?? TEX.TILE;
  boxes.push(makeBox(0, -2.0, 0, (halfSize + 20) * 2, 2.0, (halfSize + 20) * 2, groundCol, groundTex));

  const wallCol = groundCol.map((c) => Math.max(0.14, c * 0.68));
  const wallH = 12;
  const span = playHalf * 2 + 4;
  boxes.push(makeBox(0, 0, -playHalf - 1.5, span, wallH, 3.0, wallCol, TEX.CONCRETE));
  boxes.push(makeBox(0, 0, playHalf + 1.5, span, wallH, 3.0, wallCol, TEX.CONCRETE));
  boxes.push(makeBox(-playHalf - 1.5, 0, 0, 3.0, wallH, span, wallCol, TEX.CONCRETE));
  boxes.push(makeBox(playHalf + 1.5, 0, 0, 3.0, wallH, span, wallCol, TEX.CONCRETE));

  const recordBounds = (obj, startIdx) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = startIdx; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    if (!Number.isFinite(minX)) {
      const w = Math.max(1.2, Number(obj.w) || 2);
      const h = Math.max(0.8, Number(obj.h) || 2);
      const d = Math.max(1.2, Number(obj.d) || 2);
      minX = obj.x - w * 0.5; maxX = obj.x + w * 0.5;
      minY = obj.y; maxY = obj.y + h;
      minZ = obj.z - d * 0.5; maxZ = obj.z + d * 0.5;
    }
    objectBounds.push({ id: obj.id, type: obj.type, minX, maxX, minY, maxY, minZ, maxZ });
  };

  for (const obj of doc.objects || []) {
    const startIdx = boxes.length;
    const x = Number(obj.x) || 0;
    const y = Number(obj.y) || 0;
    const z = Number(obj.z) || 0;
    const rot = (((Number(obj.rot) || 0) % 360) + 360) % 360;
    const swapXZ = rot === 90 || rot === 270;
    const rawW = Math.max(0.25, Number(obj.w) || 4);
    const rawH = Math.max(0.15, Number(obj.h) || 4);
    const rawD = Math.max(0.25, Number(obj.d) || 4);
    const w = swapXZ ? rawD : rawW;
    const d = swapXZ ? rawW : rawD;
    const h = rawH;
    const col = hexToRgb(obj.color, [0.65, 0.70, 0.78]);
    const accent = hexToRgb(obj.accentColor, [0.92, 0.62, 0.16]);
    const tex = obj.tex ?? TEX.CONCRETE;
    const emissive = Number(obj.emissive) || 0;
    const collidable = obj.collidable !== false;
    const orient = swapXZ ? 'z' : 'x';

    switch (obj.type) {
      case 'cube':
      case 'plane':
      case 'wall':
      case 'pillar':
      case 'glass': {
        boxes.push(makeBox(x, y, z, w, h, d, col, tex, emissive, collidable));
        break;
      }
      case 'ramp': {
        const dir = rot === 0 ? '+z' : rot === 90 ? '+x' : rot === 180 ? '-z' : '-x';
        const rampW = rawW;
        const rampLen = rawD;
        let x0 = x, z0 = z;
        if (dir === '+z') z0 = z - rampLen * 0.5;
        else if (dir === '-z') z0 = z + rampLen * 0.5;
        else if (dir === '+x') x0 = x - rampLen * 0.5;
        else if (dir === '-x') x0 = x + rampLen * 0.5;
        const before = boxes.length;
        addStairs(boxes, x0, y, z0, rampW, h, rampLen, dir, Math.max(6, Math.ceil(h / 0.36)), col, tex);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'crate': {
        boxes.push(makeBox(x, y, z, w, h, d, col, TEX.CRATE, 0, collidable));
        break;
      }
      case 'stack': {
        const sc = Math.max(0.5, rawW / 5.4);
        const before = boxes.length;
        boxes.push(makeBox(x - 1.3 * sc, y, z - 0.8 * sc, 2.4 * sc, 1.8 * sc, 2.4 * sc, col, tex, 0, collidable));
        boxes.push(makeBox(x + 1.2 * sc, y, z + 0.7 * sc, 2.6 * sc, 2.0 * sc, 2.4 * sc, col.map((v) => v * 0.88), tex, 0, collidable));
        boxes.push(makeBox(x - 0.1 * sc, y + 1.8 * sc, z - 0.1 * sc, 2.2 * sc, 1.5 * sc, 2.2 * sc, col.map((v) => Math.min(1, v * 1.1)), tex, 0, collidable));
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'barrel': {
        boxes.push(makeBox(x, y, z, w, h, d, col, TEX.METAL, 0, collidable));
        boxes.push(makeBox(x, y + h * 0.45, z, w + 0.08, 0.18, d + 0.08, [0.92, 0.78, 0.22], TEX.HAZARD, 0.1, false));
        break;
      }
      case 'container': {
        const before = boxes.length;
        addContainer(boxes, x, y, z, orient, col);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'vehicle': {
        const before = boxes.length;
        addVehicle(boxes, x, y, z, orient, obj.vehicleKind || 'truck', col, accent);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'tree': {
        const before = boxes.length;
        addTree(boxes, x, y, z, accent, col, Number(obj.scale) || 1.0);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'doorway': {
        const before = boxes.length;
        addWallWithOpening(boxes, x, y, z, rawW, h, rawD, orient, { width: Math.min(3.6, rawW * 0.42), height: Math.min(3.1, h - 0.5), sill: 0 }, col, tex);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'window_wall': {
        const before = boxes.length;
        addWallWithOpening(boxes, x, y, z, rawW, h, rawD, orient, { width: Math.min(4.2, rawW * 0.46), height: Math.min(1.6, h * 0.44), sill: Math.min(1.2, h * 0.3) }, col, tex);
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'house': {
        const before = boxes.length;
        const stories = Math.max(1, Math.min(3, Number(obj.stories) || 1));
        addEnterableBuilding(boxes, x, z, Math.max(8, w), Math.max(8, d), Math.max(3.4, h), stories, {
          baseY: y, wallCol: col, wallTex: tex, trimCol: accent, roofCol: col.map((v) => v * 0.72),
          doors: { n: true, s: true, e: true, w: true }, doorW: 3.8, doorH: 3.0, parapet: true, interiorCover: false,
        });
        if (!collidable) for (let i = before; i < boxes.length; i++) boxes[i].collidable = false;
        break;
      }
      case 'bridge': {
        const deckH = 0.45;
        boxes.push(makeBox(x, y, z, w, deckH, d, col, tex, 0, collidable));
        if (orient === 'x') {
          boxes.push(makeBox(x, y + deckH, z - d * 0.5 + 0.2, w, 1.05, 0.35, accent, TEX.HAZARD, 0.1, collidable));
          boxes.push(makeBox(x, y + deckH, z + d * 0.5 - 0.2, w, 1.05, 0.35, accent, TEX.HAZARD, 0.1, collidable));
        } else {
          boxes.push(makeBox(x - w * 0.5 + 0.2, y + deckH, z, 0.35, 1.05, d, accent, TEX.HAZARD, 0.1, collidable));
          boxes.push(makeBox(x + w * 0.5 - 0.2, y + deckH, z, 0.35, 1.05, d, accent, TEX.HAZARD, 0.1, collidable));
        }
        break;
      }
      case 'spawn_ffa': {
        infantrySpawns.push({ x, y: Math.max(0.2, y), z, yaw: (rot * Math.PI) / 180 });
        break;
      }
      case 'spawn_blue': {
        blueSpawns.push({ x, y: Math.max(0.2, y), z, yaw: (rot * Math.PI) / 180 });
        break;
      }
      case 'spawn_red': {
        redSpawns.push({ x, y: Math.max(0.2, y), z, yaw: (rot * Math.PI) / 180 });
        break;
      }
      case 'bomb_a':
      case 'bomb_b': {
        bombSites.push({ id: obj.type === 'bomb_b' ? 'B' : 'A', x, y, z, radius: Number(obj.radius) || 7.5 });
        break;
      }
      case 'jump_pad': {
        jumpPads.push({ x, y, z, power: Number(obj.power) || 18 });
        boxes.push(makeBox(x, y, z, Math.max(2.4, w), 0.28, Math.max(2.4, d), col, TEX.HAZARD, 0.55, false));
        break;
      }
      case 'boost_ring': {
        boostRings.push({ x, y: Math.max(4, y), z, radius: Number(obj.radius) || 5.0, cooldown: 0 });
        break;
      }
      case 'death_zone': {
        deathZones.push({ id: obj.id, x, y, z, w, h, d, minX: x - w * 0.5, maxX: x + w * 0.5, minY: y, maxY: y + h, minZ: z - d * 0.5, maxZ: z + d * 0.5, color: col, visibleInGame: obj.visibleInGame !== false });
        if (obj.visibleInGame !== false) {
          boxes.push(makeBox(x, y, z, w, Math.min(0.45, h), d, col, TEX.HAZARD, 0.65, false));
        }
        break;
      }
      case 'score_zone': {
        scoreZones.push({ id: obj.id, x, y, z, w, h, d, minX: x - w * 0.5, maxX: x + w * 0.5, minY: y, maxY: y + h, minZ: z - d * 0.5, maxZ: z + d * 0.5, scoreRate: Number(obj.scoreRate) || 25, color: col, visibleInGame: obj.visibleInGame !== false });
        if (obj.visibleInGame !== false) {
          boxes.push(makeBox(x, y, z, w, 0.16, d, col, TEX.GLASS, 0.55, false));
        }
        break;
      }
      case 'checkpoint': {
        checkpoints.push({ id: obj.id, x, y, z, w, h, d, minX: x - w * 0.5, maxX: x + w * 0.5, minY: y, maxY: y + h, minZ: z - d * 0.5, maxZ: z + d * 0.5, color: col });
        boxes.push(makeBox(x, y, z, Math.min(w, 3.2), 0.22, Math.min(d, 3.2), col, TEX.SOLID, 0.65, false));
        break;
      }
      case 'trigger': {
        triggers.push({
          id: obj.id, tag: (obj.tag || 'trigger_1').trim(),
          x, y, z, w, h, d,
          minX: x - w * 0.5, maxX: x + w * 0.5, minY: y, maxY: y + h, minZ: z - d * 0.5, maxZ: z + d * 0.5,
          action: obj.action || 'open_gate', targetTag: (obj.targetTag || 'gate_1').trim(),
          duration: Number(obj.duration) || 6, message: obj.message || '',
          tx: Number(obj.tx) || 0, ty: Number(obj.ty) || 2, tz: Number(obj.tz) || 0,
          scoreAmt: Number(obj.scoreAmt) || 100, boostY: Number(obj.boostY) || 18,
          cooldown: 0, color: col,
        });
        break;
      }
      case 'gate': {
        gates.push({
          id: obj.id, tag: (obj.tag || 'gate_1').trim(),
          baseX: x, baseY: y, baseZ: z, x, y, z, w, h, d,
          slideAxis: obj.slideAxis || 'y', slideDist: Number(obj.slideDist) || (h + 0.4),
          openProgress: 0, targetOpen: 0, openTimer: 0,
          color: col, tex, collidable,
        });
        break;
      }
      case 'platform': {
        platforms.push({
          id: obj.id,
          baseX: x, baseY: y, baseZ: z, x, y, z, prevX: x, prevY: y, prevZ: z,
          w, h, d,
          moveAxis: obj.moveAxis || 'x', moveRange: Number(obj.moveRange) || 10, moveSpeed: Number(obj.moveSpeed) || 1.4,
          color: col, tex, collidable,
        });
        break;
      }
      default:
        boxes.push(makeBox(x, y, z, w, h, d, col, tex, emissive, collidable));
    }
    recordBounds(obj, startIdx);
  }

  // Fallback spawns & bomb sites so EVERY custom map plays cleanly in TDM / Bomb / FFA / Drone
  const sOff = Math.max(14, playHalf * 0.65);
  if (!blueSpawns.length) {
    for (let i = -2; i <= 2; i++) blueSpawns.push({ x: i * 5, y: 0.2, z: -sOff, yaw: Math.PI });
  }
  if (!redSpawns.length) {
    for (let i = -2; i <= 2; i++) redSpawns.push({ x: i * 5, y: 0.2, z: sOff, yaw: 0 });
  }
  if (infantrySpawns.length < 2) {
    infantrySpawns.push(...blueSpawns.slice(0, 4), ...redSpawns.slice(0, 4));
  }
  if (!bombSites.length) {
    bombSites.push(
      { id: 'A', x: -playHalf * 0.4, y: 0, z: 0, radius: 7.5 },
      { id: 'B', x: playHalf * 0.4, y: 0, z: 0, radius: 7.5 },
    );
  }

  // Auto-build connected navGraph grid across playHalf for smart bot navigation
  const step = Math.max(18, Math.round(playHalf * 0.55));
  const coords = [];
  const edges = [];
  const gridN = 3;
  for (let gz = -1; gz <= 1; gz++) {
    for (let gx = -1; gx <= 1; gx++) {
      coords.push([gx * step, gz * step, 0]);
    }
  }
  for (let r = 0; r < gridN; r++) {
    for (let c = 0; c < gridN; c++) {
      const idx = r * gridN + c;
      if (c + 1 < gridN) edges.push([idx, idx + 1]);
      if (r + 1 < gridN) edges.push([idx, idx + gridN]);
    }
  }
  const navNodes = wireNavGraph(coords, edges);

  const droneSpawns = [
    { x: -sOff * 0.8, y: 22, z: -sOff * 0.8, yaw: 2.35 },
    { x: sOff * 0.8, y: 22, z: sOff * 0.8, yaw: -0.78 },
    { x: sOff * 0.8, y: 22, z: -sOff * 0.8, yaw: -2.35 },
    { x: -sOff * 0.8, y: 22, z: sOff * 0.8, yaw: 0.78 },
  ];

  const parsedScript = parseVoxelScript(doc.script || '');
  const grid = buildSpatialGrid(boxes, halfSize, 16);

  return {
    id: `custom:${doc.name || 'untitled'}`,
    layout: 'custom',
    isCustom: true,
    name: doc.name || '自定义地图',
    halfSize,
    playHalf,
    ceiling: 78,
    skyTop: hexToRgb(cfg.skyTop, [0.20, 0.48, 0.84]),
    skyHorizon: hexToRgb(cfg.skyHorizon, [0.74, 0.86, 0.96]),
    fogColor: hexToRgb(cfg.fogColor, [0.70, 0.80, 0.90]),
    fogNear: Number(cfg.fogNear) || 85,
    fogFar: Number(cfg.fogFar) || 240,
    sunDir: Array.isArray(cfg.sunDir) && cfg.sunDir.length === 3 ? cfg.sunDir : [0.55, 0.80, 0.35],
    boxes,
    grid,
    navNodes,
    districts: [{ id: 'custom_all', name: doc.name || '自定义地图', sub: 'Custom Map', minX: -playHalf, maxX: playHalf, minZ: -playHalf, maxZ: playHalf, color: '#38bdf8' }],
    jumpPads,
    boostRings,
    infantrySpawns,
    teamSpawns: { blue: blueSpawns, red: redSpawns },
    bombSites,
    droneSpawns,
    deathZones,
    scoreZones,
    checkpoints,
    triggers,
    gates,
    platforms,
    scriptRules: parsedScript.rules,
    scriptErrors: parsedScript.errors,
    objectBounds,
    customDoc: doc,
  };
}

// =========================================================================
// INTERACTIVE 3D MAP EDITOR CONTROLLER
// =========================================================================
export class MapEditorController {
  constructor(game) {
    this.game = game;
    this.doc = createStarterFlatDoc();
    this.editingOriginalTitle = null;
    this.selectedId = null;
    this.gridSnap = 1.0;
    this.showColliders = false;
    this.activePaletteTab = 'blocks';
    this.activeRightTab = 'inspector';
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;

    // Free-fly camera state
    this.camPos = vec3(0, 22, 46);
    this.camYaw = 0;
    this.camPitch = -0.42;
    this.isOrbitDragging = false;
    this.dragMoved = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;

    this._bound = false;
  }

  open(doc = null, originalTitle = null) {
    if (doc) {
      this.doc = JSON.parse(JSON.stringify(doc));
      this.editingOriginalTitle = originalTitle || doc.name || null;
      this.undoStack = [];
      this.redoStack = [];
      this.selectedId = this.doc.objects[0]?.id || null;
    } else if (!this.doc || !this.doc.objects) {
      this.doc = createStarterFlatDoc();
      this.selectedId = this.doc.objects[0]?.id || null;
    }

    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch {}
    }

    this.game.state = 'editor';
    this.game.dom.menuOverlay?.classList.add('hidden');
    this.game.dom.pauseOverlay?.classList.add('hidden');
    this.game.dom.gameoverOverlay?.classList.add('hidden');
    this.game.dom.hudLayer?.classList.add('hidden');
    document.getElementById('editor-overlay')?.classList.remove('hidden');

    if (!this._bound) {
      this._bindUI();
      this._bound = true;
    }

    this.rebuildWorld();
    this.syncAllUI();
    this._setStatus(`已进入地图编辑器 · 当前对象 ${this.doc.objects.length} 个`, '#38bdf8');
  }

  closeToLobby() {
    document.getElementById('editor-overlay')?.classList.add('hidden');
    this.game.playtestReturnToEditor = false;
    this.game.state = 'menu';
    this.game.dom.menuOverlay?.classList.remove('hidden');
    this.game.dom.hudLayer?.classList.add('hidden');
    this.game.refreshCustomMapsInLobby?.();
    this.game.loadMap(this.game.mapId);
  }

  playtest() {
    this.rebuildWorld();
    document.getElementById('editor-overlay')?.classList.add('hidden');
    this.game.playtestReturnToEditor = true;
    this.game.startPlaytestDoc(JSON.parse(JSON.stringify(this.doc)));
  }

  rebuildWorld() {
    const compiled = compileCustomMap(this.doc);
    this.game.map = compiled;
    this.game.renderer.buildStaticWorld(compiled.boxes);
    this.game._buildMinimapCache();
    this._updateScriptStatus(compiled.scriptErrors || []);
  }

  _pushUndo() {
    this.undoStack.push(JSON.stringify(this.doc));
    if (this.undoStack.length > 50) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.undoStack.pop());
    if (!this.getSelected()) this.selectedId = this.doc.objects[0]?.id || null;
    this.rebuildWorld();
    this.syncAllUI();
    this._setStatus('已撤销上一步操作 (Ctrl+Z)', '#94a3b8');
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.redoStack.pop());
    if (!this.getSelected()) this.selectedId = this.doc.objects[0]?.id || null;
    this.rebuildWorld();
    this.syncAllUI();
    this._setStatus('已重做操作 (Ctrl+Y)', '#94a3b8');
  }

  getSelected() {
    return (this.doc.objects || []).find((o) => o.id === this.selectedId) || null;
  }

  snap(v) {
    if (!this.gridSnap || this.gridSnap <= 0) return +v.toFixed(2);
    return +(Math.round(v / this.gridSnap) * this.gridSnap).toFixed(2);
  }

  spawnAsset(type) {
    const item = getPaletteItem(type);
    const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
    // Project camera forward ray onto ground plane (y=0) or 14m ahead
    let px = this.camPos.x + fwd.x * 14;
    let py = 0;
    let pz = this.camPos.z + fwd.z * 14;
    if (fwd.y < -0.12 && this.camPos.y > 0.5) {
      const t = this.camPos.y / -fwd.y;
      if (t > 2 && t < 55) {
        px = this.camPos.x + fwd.x * t;
        pz = this.camPos.z + fwd.z * t;
      }
    }
    const lim = (this.doc.config?.playHalf || 80) - 3;
    px = clamp(this.snap(px), -lim, lim);
    pz = clamp(this.snap(pz), -lim, lim);
    if (type === 'boost_ring') py = Math.max(8, this.snap(this.camPos.y));
    else if (type.startsWith('spawn_')) py = 0.2;

    this._pushUndo();
    const obj = {
      id: nextObjId(),
      type,
      x: px,
      y: py,
      z: pz,
      rot: 0,
      ...JSON.parse(JSON.stringify(item.defaults)),
    };
    this.doc.objects.push(obj);
    this.selectedId = obj.id;
    this.rebuildWorld();
    this.syncInspector();
    this.renderObjectList();
    this._setStatus(`已放置「${item.label}」于 (${px}, ${py}, ${pz})`, '#10b981');
  }

  duplicateSelected() {
    const sel = this.getSelected();
    if (!sel) return;
    this._pushUndo();
    const copy = JSON.parse(JSON.stringify(sel));
    copy.id = nextObjId();
    copy.x = this.snap(sel.x + Math.max(2, this.gridSnap * 2));
    this.doc.objects.push(copy);
    this.selectedId = copy.id;
    this.rebuildWorld();
    this.syncInspector();
    this.renderObjectList();
    this._setStatus('已复制选中对象 (Ctrl+D)', '#38bdf8');
  }

  deleteSelected() {
    const sel = this.getSelected();
    if (!sel) return;
    this._pushUndo();
    this.doc.objects = this.doc.objects.filter((o) => o.id !== sel.id);
    this.selectedId = this.doc.objects[this.doc.objects.length - 1]?.id || null;
    this.rebuildWorld();
    this.syncInspector();
    this.renderObjectList();
    this._setStatus('已删除对象', '#f87171');
  }

  rotateSelected(delta = 90) {
    const sel = this.getSelected();
    if (!sel) return;
    this._pushUndo();
    sel.rot = (((Number(sel.rot) || 0) + delta) % 360 + 360) % 360;
    this.rebuildWorld();
    this.syncInspector();
    this._setStatus(`旋转角度 -> ${sel.rot}°`, '#fbbf24');
  }

  nudgeSelected(dx, dy, dz) {
    const sel = this.getSelected();
    if (!sel) return;
    const step = this.gridSnap > 0 ? this.gridSnap : 0.5;
    this._pushUndo();
    sel.x = +(sel.x + dx * step).toFixed(2);
    sel.y = Math.max(0, +(sel.y + dy * step).toFixed(2));
    sel.z = +(sel.z + dz * step).toFixed(2);
    this.rebuildWorld();
    this.syncInspector();
  }

  focusSelected() {
    const sel = this.getSelected();
    if (!sel) return;
    const dist = Math.max(10, Math.hypot(sel.w || 4, sel.d || 4) * 1.4);
    const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
    this.camPos = vec3(sel.x - fwd.x * dist, Math.max(3, (sel.y || 0) + (sel.h || 3) * 0.5 - fwd.y * dist), sel.z - fwd.z * dist);
  }

  // Raycast click inside 3D viewport to select any map object
  pickAtScreen(clientX, clientY) {
    const canvas = this.game.dom.glCanvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const aspect = rect.width / Math.max(1, rect.height);
    const tanHalf = Math.tan(((72 * Math.PI) / 180) * 0.5);

    const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
    const right = rightFromYaw(this.camYaw);
    // Camera up = right × fwd (since our forward points along -Z at yaw=0)
    const up = vec3(
      right.y * fwd.z - right.z * fwd.y,
      right.z * fwd.x - right.x * fwd.z,
      right.x * fwd.y - right.y * fwd.x,
    );
    const dirRaw = vec3(
      fwd.x + right.x * nx * aspect * tanHalf + up.x * ny * tanHalf,
      fwd.y + right.y * nx * aspect * tanHalf + up.y * ny * tanHalf,
      fwd.z + right.z * nx * aspect * tanHalf + up.z * ny * tanHalf,
    );
    const len = Math.hypot(dirRaw.x, dirRaw.y, dirRaw.z) || 1;
    const dir = vec3(dirRaw.x / len, dirRaw.y / len, dirRaw.z / len);

    const bounds = this.game.map?.objectBounds || [];
    let bestId = null;
    let bestT = 320;
    for (let i = 0; i < bounds.length; i++) {
      const b = bounds[i];
      let tmin = -Infinity, tmax = Infinity;
      const axes = [
        [this.camPos.x, dir.x, b.minX, b.maxX],
        [this.camPos.y, dir.y, b.minY, b.maxY],
        [this.camPos.z, dir.z, b.minZ, b.maxZ],
      ];
      let ok = true;
      for (const [o, d, mn, mx] of axes) {
        if (Math.abs(d) < 1e-8) {
          if (o < mn || o > mx) { ok = false; break; }
        } else {
          let t1 = (mn - o) / d;
          let t2 = (mx - o) / d;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          tmin = Math.max(tmin, t1);
          tmax = Math.min(tmax, t2);
          if (tmin > tmax) { ok = false; break; }
        }
      }
      if (ok && tmax >= 0) {
        const hitT = tmin >= 0 ? tmin : tmax;
        if (hitT < bestT) { bestT = hitT; bestId = b.id; }
      }
    }

    if (bestId) {
      this.selectedId = bestId;
      this.syncInspector();
      this.renderObjectList();
      const sel = this.getSelected();
      if (sel) this._setStatus(`已选中：${getPaletteItem(sel.type).label} (${sel.x}, ${sel.y}, ${sel.z})`, '#fbbf24');
    }
  }

  // Per-frame free-fly editor camera update
  update(dt) {
    const activeEl = document.activeElement;
    const typing = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
    if (!typing) {
      const keys = this.game.keys;
      const spd = (keys['ShiftLeft'] || keys['ShiftRight']) ? 52 : 22;
      const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
      const right = rightFromYaw(this.camYaw);
      let mx = 0, my = 0, mz = 0;
      if (keys['KeyW']) { mx += fwd.x; my += fwd.y; mz += fwd.z; }
      if (keys['KeyS']) { mx -= fwd.x; my -= fwd.y; mz -= fwd.z; }
      if (keys['KeyD']) { mx += right.x; mz += right.z; }
      if (keys['KeyA']) { mx -= right.x; mz -= right.z; }
      if (keys['KeyE'] || keys['Space']) my += 1;
      if (keys['KeyQ'] || keys['KeyC']) my -= 1;
      const mlen = Math.hypot(mx, my, mz);
      if (mlen > 0.01) {
        this.camPos.x += (mx / mlen) * spd * dt;
        this.camPos.y = clamp(this.camPos.y + (my / mlen) * spd * dt, 1.5, 130);
        this.camPos.z += (mz / mlen) * spd * dt;
      }
    }
    this.game.camPos = vec3(this.camPos.x, this.camPos.y, this.camPos.z);
    this.game.camYaw = this.camYaw;
    this.game.camPitch = this.camPitch;
    this.game.camRoll = 0;
    this.game.currentFov = 72;
  }

  // Render 3D editor gizmos, zones, gates, platforms, selection highlight, and collider preview
  render3DOverlays(r) {
    const map = this.game.map;
    if (!map) return;

    // 1. Subtle ground grid lines around camera for spatial alignment
    const half = Math.min(80, map.playHalf || 80);
    const step = 8;
    for (let g = -half; g <= half; g += step) {
      const isAxis = g === 0;
      const alpha = isAxis ? 0.45 : 0.16;
      r.pushBox(g, 0.04, 0, isAxis ? 0.14 : 0.06, 0.03, half * 2, isAxis ? 0.22 : 0.65, isAxis ? 0.78 : 0.75, isAxis ? 0.98 : 0.88, alpha, TEX.SOLID, 0.7);
      r.pushBox(0, 0.04, g, half * 2, 0.03, isAxis ? 0.14 : 0.06, isAxis ? 0.98 : 0.65, isAxis ? 0.42 : 0.75, isAxis ? 0.24 : 0.88, alpha, TEX.SOLID, 0.7);
    }

    // 2. Render dynamic logic objects (Gates & Moving Platforms) & Zones in Editor preview
    for (const g of map.gates || []) {
      r.pushBox(g.baseX, g.baseY + g.h * 0.5, g.baseZ, g.w, g.h, g.d, g.color[0], g.color[1], g.color[2], 1.0, g.tex, 0.15);
    }
    for (const pl of map.platforms || []) {
      r.pushBox(pl.baseX, pl.baseY + pl.h * 0.5, pl.baseZ, pl.w, pl.h, pl.d, pl.color[0], pl.color[1], pl.color[2], 1.0, pl.tex, 0.25);
      // Show movement travel range bar
      const rx = pl.moveAxis === 'x' ? pl.moveRange * 2 : 0.22;
      const ry = pl.moveAxis === 'y' ? pl.moveRange * 2 : 0.18;
      const rz = pl.moveAxis === 'z' ? pl.moveRange * 2 : 0.22;
      r.pushBox(pl.baseX, pl.baseY + pl.h * 0.5, pl.baseZ, rx, ry, rz, 0.15, 0.90, 0.98, 0.35, TEX.SOLID, 0.9);
    }

    // Visual markers for Spawns, Bomb Sites, Zones & Triggers
    for (const obj of this.doc.objects || []) {
      const col = hexToRgb(obj.color, [0.22, 0.74, 0.97]);
      if (obj.type === 'spawn_ffa' || obj.type === 'spawn_blue' || obj.type === 'spawn_red') {
        r.pushBox(obj.x, obj.y + 0.9, obj.z, 0.85, 1.8, 0.85, col[0], col[1], col[2], 0.65, TEX.SOLID, 0.8);
        r.pushBox(obj.x, obj.y + 0.08, obj.z, 1.8, 0.12, 1.8, col[0], col[1], col[2], 0.45, TEX.SOLID, 0.9);
      } else if (obj.type === 'bomb_a' || obj.type === 'bomb_b') {
        const rad = Number(obj.radius) || 7.5;
        r.pushBox(obj.x, obj.y + 0.12, obj.z, rad * 2, 0.18, rad * 2, col[0], col[1], col[2], 0.24, TEX.HAZARD, 0.7);
        r.pushBox(obj.x, obj.y + 1.4, obj.z, 1.1, 2.8, 1.1, col[0], col[1], col[2], 0.78, TEX.SOLID, 0.95);
      } else if (obj.type === 'trigger' || obj.type === 'death_zone' || obj.type === 'score_zone' || obj.type === 'checkpoint') {
        const swapXZ = obj.rot === 90 || obj.rot === 270;
        const w = swapXZ ? (obj.d || 4) : (obj.w || 4);
        const d = swapXZ ? (obj.w || 4) : (obj.d || 4);
        const h = obj.h || 2.5;
        r.pushBox(obj.x, obj.y + h * 0.5, obj.z, w, h, d, col[0], col[1], col[2], 0.26, TEX.SOLID, 0.75);
      } else if (obj.type === 'boost_ring') {
        const rad = Number(obj.radius) || 5.0;
        r.pushBox(obj.x, obj.y, obj.z, rad * 2, rad * 2, 0.6, col[0], col[1], col[2], 0.30, TEX.SOLID, 0.9);
      }
    }

    // 3. Optional AABB Collision Box Wireframe Debug Preview (Krunker-style!)
    if (this.showColliders) {
      for (const b of map.boxes) {
        if (!b.collidable || b.minY < -0.5 || b.w > (map.playHalf || 80) * 1.5) continue;
        this._drawWireBox(r, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ, [1.0, 0.85, 0.15], 0.08);
      }
    }

    // 4. Selected Object Highlight Box + RGB XYZ Axis Gizmo!
    if (this.selectedId) {
      const b = (map.objectBounds || []).find((o) => o.id === this.selectedId);
      if (b) {
        this._drawWireBox(r, b.minX - 0.08, b.minY - 0.08, b.minZ - 0.08, b.maxX + 0.08, b.maxY + 0.08, b.maxZ + 0.08, [0.18, 0.96, 0.68], 0.12);
        const cx = (b.minX + b.maxX) * 0.5;
        const cy = (b.minY + b.maxY) * 0.5;
        const cz = (b.minZ + b.maxZ) * 0.5;
        const axisLen = Math.max(3.2, Math.min(8, Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.65));
        // +X Red, +Y Green, +Z Blue
        r.pushBox(cx + axisLen * 0.5, cy, cz, axisLen, 0.14, 0.14, 1.0, 0.25, 0.25, 0.95, TEX.SOLID, 1.0);
        r.pushBox(cx, cy + axisLen * 0.5, cz, 0.14, axisLen, 0.14, 0.20, 0.95, 0.42, 0.95, TEX.SOLID, 1.0);
        r.pushBox(cx, cy, cz + axisLen * 0.5, 0.14, 0.14, axisLen, 0.25, 0.62, 1.0, 0.95, TEX.SOLID, 1.0);
      }
    }
  }

  _drawWireBox(r, minX, minY, minZ, maxX, maxY, maxZ, col, t = 0.09) {
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const w = Math.max(0.2, maxX - minX), h = Math.max(0.2, maxY - minY), d = Math.max(0.2, maxZ - minZ);
    const [cr, cg, cb] = col;
    // 4 X edges
    r.pushBox(cx, minY, minZ, w, t, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(cx, maxY, minZ, w, t, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(cx, minY, maxZ, w, t, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(cx, maxY, maxZ, w, t, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    // 4 Z edges
    r.pushBox(minX, minY, cz, t, t, d, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(maxX, minY, cz, t, t, d, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(minX, maxY, cz, t, t, d, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(maxX, maxY, cz, t, t, d, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    // 4 Y edges
    r.pushBox(minX, cy, minZ, t, h, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(maxX, cy, minZ, t, h, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(minX, cy, maxZ, t, h, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
    r.pushBox(maxX, cy, maxZ, t, h, t, cr, cg, cb, 0.9, TEX.SOLID, 1.0);
  }

  // ===== DOM UI BINDING & RENDERING =====
  _bindUI() {
    const $ = (id) => document.getElementById(id);

    // Viewport mouse controls (Right-drag look, Left-click select, Wheel dolly)
    const canvas = this.game.dom.glCanvas;
    canvas?.addEventListener('mousedown', (e) => {
      if (this.game.state !== 'editor') return;
      if (e.button === 2 || e.button === 1) {
        this.isOrbitDragging = true;
        this.dragMoved = false;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (e.button === 0) {
        this.pickAtScreen(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (this.game.state !== 'editor' || !this.isOrbitDragging) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 1) this.dragMoved = true;
      this.camYaw += dx * 0.0042;
      this.camPitch = clamp(this.camPitch - dy * 0.0042, -1.48, 1.48);
    });
    window.addEventListener('mouseup', () => { this.isOrbitDragging = false; });
    canvas?.addEventListener('wheel', (e) => {
      if (this.game.state !== 'editor') return;
      e.preventDefault();
      const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
      const step = -Math.sign(e.deltaY) * 5.0;
      this.camPos.x += fwd.x * step;
      this.camPos.y = clamp(this.camPos.y + fwd.y * step, 1.5, 130);
      this.camPos.z += fwd.z * step;
    }, { passive: false });

    // Editor keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (this.game.state !== 'editor') return;
      const activeEl = document.activeElement;
      const typing = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
      if (typing) return;

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); this.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.shiftKey && e.code === 'KeyZ'))) { e.preventDefault(); this.redo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') { e.preventDefault(); this.duplicateSelected(); return; }
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); this.deleteSelected(); return; }
      if (e.code === 'KeyR') { e.preventDefault(); this.rotateSelected(90); return; }
      if (e.code === 'KeyF') { e.preventDefault(); this.focusSelected(); return; }
      if (e.code === 'KeyP') { e.preventDefault(); this.playtest(); return; }
      if (e.code === 'ArrowUp') { e.preventDefault(); this.nudgeSelected(0, 0, -1); return; }
      if (e.code === 'ArrowDown') { e.preventDefault(); this.nudgeSelected(0, 0, 1); return; }
      if (e.code === 'ArrowLeft') { e.preventDefault(); this.nudgeSelected(-1, 0, 0); return; }
      if (e.code === 'ArrowRight') { e.preventDefault(); this.nudgeSelected(1, 0, 0); return; }
      if (e.code === 'PageUp') { e.preventDefault(); this.nudgeSelected(0, 1, 0); return; }
      if (e.code === 'PageDown') { e.preventDefault(); this.nudgeSelected(0, -1, 0); return; }
    });

    // Top bar controls
    $('ed-map-title')?.addEventListener('input', (e) => {
      this.doc.name = e.target.value;
      const check = validateMapTitle(this.doc.name);
      if (!check.ok && this.doc.name.includes("'")) {
        this._setStatus(check.error, '#ef4444');
      } else if (this.editingOriginalTitle && this.doc.name.trim() !== this.editingOriginalTitle) {
        this._setStatus(`提示：修改标题将保存为一张新地图（原地图「${this.editingOriginalTitle}」不受影响）`, '#fbbf24');
      }
    });
    $('ed-grid-snap')?.addEventListener('change', (e) => {
      this.gridSnap = parseFloat(e.target.value) || 0;
      this._setStatus(`网格吸附：${this.gridSnap ? `${this.gridSnap}m` : '自由'}`, '#94a3b8');
    });
    $('ed-toggle-colliders')?.addEventListener('click', (e) => {
      this.showColliders = !this.showColliders;
      e.currentTarget.classList.toggle('active', this.showColliders);
      this._setStatus(this.showColliders ? '已开启碰撞盒 (AABB) 线框预览' : '已关闭碰撞盒线框预览', '#fbbf24');
    });
    $('ed-btn-undo')?.addEventListener('click', () => this.undo());
    $('ed-btn-redo')?.addEventListener('click', () => this.redo());
    $('ed-btn-playtest')?.addEventListener('click', () => this.playtest());
    $('ed-btn-save')?.addEventListener('click', () => this._saveMap());
    $('ed-btn-export')?.addEventListener('click', () => this._openExportModal());
    $('ed-btn-back')?.addEventListener('click', () => this.closeToLobby());

    // Templates & Official Map Import dropdown
    $('ed-template-select')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      e.target.value = '';
      this._pushUndo();
      if (val === 'tpl_flat') { this.doc = createStarterFlatDoc(); this.editingOriginalTitle = null; }
      else if (val === 'tpl_parkour') { this.doc = createParkourDemoDoc(); this.editingOriginalTitle = null; }
      else if (val === 'tpl_arena') { this.doc = createMiniArenaDoc(); this.editingOriginalTitle = null; }
      else if (val.startsWith('official:')) {
        const officialId = val.slice('official:'.length);
        this.doc = importOfficialMapToDoc(officialId);
        this.editingOriginalTitle = null;
      } else if (val.startsWith('saved:')) {
        const saved = CustomMapStore.get(val.slice('saved:'.length));
        if (saved) { this.doc = JSON.parse(JSON.stringify(saved)); this.editingOriginalTitle = saved.name; }
      }
      this.selectedId = this.doc.objects[0]?.id || null;
      this.rebuildWorld();
      this.syncAllUI();
      this._setStatus(`已载入地图「${this.doc.name}」（共 ${this.doc.objects.length} 个对象）`, '#10b981');
    });

    // Left palette tabs
    document.querySelectorAll('[data-ed-ptab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activePaletteTab = btn.dataset.edPtab;
        document.querySelectorAll('[data-ed-ptab]').forEach((b) => b.classList.toggle('active', b === btn));
        this.renderPalette();
      });
    });

    // Right inspector tabs
    document.querySelectorAll('[data-ed-rtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeRightTab = btn.dataset.edRtab;
        document.querySelectorAll('[data-ed-rtab]').forEach((b) => b.classList.toggle('active', b === btn));
        $('ed-pane-inspector')?.classList.toggle('hidden', this.activeRightTab !== 'inspector');
        $('ed-pane-config')?.classList.toggle('hidden', this.activeRightTab !== 'config');
        $('ed-pane-script')?.classList.toggle('hidden', this.activeRightTab !== 'script');
      });
    });

    // Inspector quick actions
    $('ed-btn-dup')?.addEventListener('click', () => this.duplicateSelected());
    $('ed-btn-rot')?.addEventListener('click', () => this.rotateSelected(90));
    $('ed-btn-focus')?.addEventListener('click', () => this.focusSelected());
    $('ed-btn-del')?.addEventListener('click', () => this.deleteSelected());

    // Inspector field bindings
    const bindNum = (id, prop, minVal = -999) => {
      $(id)?.addEventListener('change', (e) => {
        const sel = this.getSelected();
        if (!sel) return;
        const v = parseFloat(e.target.value);
        if (Number.isNaN(v)) return;
        this._pushUndo();
        sel[prop] = Math.max(minVal, v);
        this.rebuildWorld();
      });
    };
    bindNum('ed-in-x', 'x');
    bindNum('ed-in-y', 'y', 0);
    bindNum('ed-in-z', 'z');
    bindNum('ed-in-w', 'w', 0.25);
    bindNum('ed-in-h', 'h', 0.15);
    bindNum('ed-in-d', 'd', 0.25);
    bindNum('ed-in-rot', 'rot', 0);
    bindNum('ed-in-emissive', 'emissive', 0);

    $('ed-in-color')?.addEventListener('input', (e) => {
      const sel = this.getSelected();
      if (!sel) return;
      sel.color = e.target.value;
      this.rebuildWorld();
    });
    $('ed-in-tex')?.addEventListener('change', (e) => {
      const sel = this.getSelected();
      if (!sel) return;
      this._pushUndo();
      sel.tex = parseInt(e.target.value, 10) || 0;
      this.rebuildWorld();
    });
    $('ed-in-collidable')?.addEventListener('change', (e) => {
      const sel = this.getSelected();
      if (!sel) return;
      this._pushUndo();
      sel.collidable = !!e.target.checked;
      this.rebuildWorld();
      this._setStatus(sel.collidable ? '已设为实心可碰撞 (Collidable)' : '已关闭碰撞（角色可穿过此物体）', '#38bdf8');
    });

    // Map Config bindings
    const bindCfg = (id, prop, parseFn = (v) => v) => {
      $(id)?.addEventListener('change', (e) => {
        this._pushUndo();
        this.doc.config[prop] = parseFn(e.target.value);
        this.rebuildWorld();
      });
    };
    bindCfg('ed-cfg-size', 'playHalf', (v) => clamp(parseInt(v, 10) || 80, 40, 220));
    bindCfg('ed-cfg-sky-top', 'skyTop');
    bindCfg('ed-cfg-sky-hor', 'skyHorizon');
    bindCfg('ed-cfg-fog-col', 'fogColor');
    bindCfg('ed-cfg-fog-near', 'fogNear', (v) => clamp(parseFloat(v) || 80, 10, 300));
    bindCfg('ed-cfg-fog-far', 'fogFar', (v) => clamp(parseFloat(v) || 240, 60, 500));
    bindCfg('ed-cfg-ground-col', 'groundColor');
    bindCfg('ed-cfg-ground-tex', 'groundTex', (v) => parseInt(v, 10) || 0);

    document.querySelectorAll('[data-ed-env]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = ENV_PRESETS[btn.dataset.edEnv];
        if (!preset) return;
        this._pushUndo();
        Object.assign(this.doc.config, {
          skyTop: preset.skyTop, skyHorizon: preset.skyHorizon,
          fogColor: preset.fogColor, fogNear: preset.fogNear, fogFar: preset.fogFar,
          groundColor: preset.groundColor, groundTex: preset.groundTex, sunDir: preset.sunDir.slice(),
        });
        this.rebuildWorld();
        this.syncConfigUI();
        this._setStatus(`已切换环境预设：${preset.label}`, '#38bdf8');
      });
    });

    // Script editor bindings
    $('ed-script-text')?.addEventListener('input', (e) => {
      this.doc.script = e.target.value;
      const parsed = parseVoxelScript(this.doc.script);
      this._updateScriptStatus(parsed.errors);
    });
    $('ed-script-apply')?.addEventListener('click', () => {
      this.doc.script = $('ed-script-text')?.value || '';
      this.rebuildWorld();
      const errs = this.game.map?.scriptErrors || [];
      this._setStatus(errs.length ? `脚本存在 ${errs.length} 处语法提示` : `脚本已编译生效（${(this.game.map?.scriptRules || []).length} 条规则）`, errs.length ? '#f87171' : '#10b981');
    });
    document.querySelectorAll('[data-ed-snippet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ta = $('ed-script-text');
        if (!ta) return;
        const kind = btn.dataset.edSnippet;
        const snippet = kind === 'gate'
          ? '\nonEnter(trigger_1) {\n  openGate(gate_1, 6);\n  message("闸门已开启 6 秒！");\n}\n'
          : kind === 'timer'
            ? '\nonEnter(start_line) {\n  startTimer();\n  message("跑酷计时开始！");\n}\nonEnter(finish_line) {\n  finishTimer();\n  addScore(250);\n}\n'
            : '\nonEnter(trigger_tp) {\n  teleport(0, 12, 0);\n  boost(14, 0);\n  message("已传送至高台！");\n}\n';
        ta.value = (ta.value || '') + snippet;
        this.doc.script = ta.value;
        this.rebuildWorld();
      });
    });

    // Export / Import Modal bindings
    $('ed-modal-close')?.addEventListener('click', () => $('ed-io-modal')?.classList.add('hidden'));
    $('ed-io-copy')?.addEventListener('click', async () => {
      const ta = $('ed-io-text');
      if (!ta) return;
      try { await navigator.clipboard.writeText(ta.value); this._setStatus('地图文本已复制到剪贴板！', '#10b981'); }
      catch { ta.select(); document.execCommand?.('copy'); this._setStatus('已选中文本，可按 Ctrl+C 复制', '#fbbf24'); }
    });
    $('ed-io-download')?.addEventListener('click', () => {
      const text = $('ed-io-text')?.value || JSON.stringify(this.doc, null, 2);
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(this.doc.name || 'custom_map').replace(/[^\w\u4e00-\u9fa5\-]/g, '_')}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this._setStatus('已导出地图文本文件 (.txt)', '#10b981');
    });
    $('ed-io-import')?.addEventListener('click', () => {
      const raw = $('ed-io-text')?.value || '';
      this._importFromText(raw);
    });
    $('ed-io-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        if ($('ed-io-text')) $('ed-io-text').value = String(reader.result || '');
        this._importFromText(String(reader.result || ''));
      };
      reader.readAsText(f);
      e.target.value = '';
    });
  }

  _importFromText(raw) {
    try {
      const parsed = JSON.parse(raw.trim());
      if (!parsed || !Array.isArray(parsed.objects)) {
        this._setStatus('导入失败：不是有效的地图 JSON 文本（缺少 objects 数组）', '#ef4444');
        return;
      }
      this._pushUndo();
      this.doc = parsed;
      this.doc.config = { ...createStarterFlatDoc().config, ...(parsed.config || {}) };
      this.editingOriginalTitle = null;
      this.selectedId = this.doc.objects[0]?.id || null;
      this.rebuildWorld();
      this.syncAllUI();
      document.getElementById('ed-io-modal')?.classList.add('hidden');
      this._setStatus(`成功导入地图「${this.doc.name || '未命名'}」（${this.doc.objects.length} 个对象）`, '#10b981');
    } catch (e) {
      this._setStatus(`导入解析错误：${e.message || e}`, '#ef4444');
    }
  }

  _openExportModal() {
    const modal = document.getElementById('ed-io-modal');
    const ta = document.getElementById('ed-io-text');
    if (ta) ta.value = JSON.stringify(this.doc, null, 2);
    modal?.classList.remove('hidden');
  }

  _saveMap() {
    const titleInput = document.getElementById('ed-map-title');
    if (titleInput) this.doc.name = titleInput.value;
    const res = CustomMapStore.save(this.doc);
    if (!res.ok) {
      this._setStatus(res.error, '#ef4444');
      return;
    }
    this.editingOriginalTitle = res.title;
    this.dirty = false;
    this.refreshTemplateDropdown();
    this.game.refreshCustomMapsInLobby?.();
    this._setStatus(
      res.isUpdate
        ? `已更新本地发布地图「${res.title}」，大厅可直接开战！`
        : `已发布新地图「${res.title}」到大厅地图列表！`,
      '#10b981',
    );
  }

  _setStatus(text, color = '#94a3b8') {
    const el = document.getElementById('ed-status-msg');
    if (!el) return;
    el.textContent = text;
    el.style.color = color;
  }

  _updateScriptStatus(errors) {
    const el = document.getElementById('ed-script-status');
    if (!el) return;
    if (!errors || !errors.length) {
      const count = (this.game.map?.scriptRules || []).length;
      el.textContent = count > 0 ? `✓ 语法正确 · 已加载 ${count} 条触发规则` : '✓ 就绪（可添加 onEnter 规则）';
      el.style.color = '#34d399';
    } else {
      el.textContent = `⚠ ${errors[0]}`;
      el.style.color = '#f87171';
    }
  }

  syncAllUI() {
    const titleEl = document.getElementById('ed-map-title');
    if (titleEl) titleEl.value = this.doc.name || '';
    const scriptEl = document.getElementById('ed-script-text');
    if (scriptEl) scriptEl.value = this.doc.script || '';
    this.refreshTemplateDropdown();
    this.renderPalette();
    this.syncConfigUI();
    this.syncInspector();
  }

  refreshTemplateDropdown() {
    const sel = document.getElementById('ed-template-select');
    if (!sel) return;
    const saved = CustomMapStore.list();
    let html = '<option value="">📂 载入模板 / 官方图拆解...</option>';
    html += '<optgroup label="新手与玩法模板">';
    html += '<option value="tpl_flat">🧱 空白平地（新手起步）</option>';
    html += '<option value="tpl_parkour">🏃 赛博跑酷与机关闯关（含移动平台/死亡区/脚本）</option>';
    html += '<option value="tpl_arena">⚔️ 集装箱快节奏竞技场</option>';
    html += '</optgroup>';
    if (saved.length) {
      html += '<optgroup label="我的本地已发布地图">';
      for (const m of saved) {
        html += `<option value="saved:${m.name.replace(/"/g, '&quot;')}">⭐ ${m.name} (${(m.objects || []).length}块)</option>`;
      }
      html += '</optgroup>';
    }
    html += '<optgroup label="导入官方地图拆解学习">';
    Object.values(MAP_THEMES).forEach((t) => {
      html += `<option value="official:${t.id}">🗺️ 官方：${t.name}</option>`;
    });
    html += '</optgroup>';
    sel.innerHTML = html;
  }

  renderPalette() {
    const wrap = document.getElementById('ed-palette-list');
    if (!wrap) return;
    if (this.activePaletteTab === 'list') {
      this.renderObjectList();
      return;
    }
    const items = EDITOR_PALETTE[this.activePaletteTab] || [];
    wrap.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.className = 'ed-asset-btn';
      const sw = item.defaults.color || '#38bdf8';
      btn.innerHTML = `<div class="ed-asset-top"><span class="paint-swatch" style="background:${sw}"></span>${item.label}</div><div class="ed-asset-desc">${item.desc}</div>`;
      btn.addEventListener('click', () => this.spawnAsset(item.type));
      wrap.appendChild(btn);
    }
  }

  renderObjectList() {
    const countEl = document.getElementById('ed-obj-count');
    if (countEl) countEl.textContent = String((this.doc.objects || []).length);
    if (this.activePaletteTab !== 'list') return;
    const wrap = document.getElementById('ed-palette-list');
    if (!wrap) return;
    wrap.innerHTML = '';
    const list = this.doc.objects || [];
    if (!list.length) {
      wrap.innerHTML = '<div class="ed-empty">场景为空，点击上方分类放置积木</div>';
      return;
    }
    // Show newest first (limit to 160 DOM rows for silky responsiveness on imported official maps)
    const slice = list.slice().reverse().slice(0, 160);
    for (const obj of slice) {
      const item = getPaletteItem(obj.type);
      const row = document.createElement('button');
      row.className = `ed-obj-row${obj.id === this.selectedId ? ' active' : ''}`;
      const tagStr = obj.tag ? ` [${obj.tag}]` : '';
      row.innerHTML = `<span class="paint-swatch" style="background:${obj.color || '#38bdf8'}"></span><span class="ed-obj-name">${item.label}${tagStr}</span><span class="ed-obj-coord">${Math.round(obj.x)},${Math.round(obj.y)},${Math.round(obj.z)}</span>`;
      row.addEventListener('click', () => {
        this.selectedId = obj.id;
        this.syncInspector();
        this.renderObjectList();
      });
      wrap.appendChild(row);
    }
    if (list.length > 160) {
      const note = document.createElement('div');
      note.className = 'ed-empty';
      note.textContent = `还有 ${list.length - 160} 个对象（可在 3D 视口直接左键点选）`;
      wrap.appendChild(note);
    }
  }

  syncConfigUI() {
    const c = this.doc.config || {};
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    set('ed-cfg-size', c.playHalf || 80);
    set('ed-cfg-sky-top', c.skyTop || '#337ad6');
    set('ed-cfg-sky-hor', c.skyHorizon || '#bddbf5');
    set('ed-cfg-fog-col', c.fogColor || '#b3cce6');
    set('ed-cfg-fog-near', c.fogNear ?? 85);
    set('ed-cfg-fog-far', c.fogFar ?? 240);
    set('ed-cfg-ground-col', c.groundColor || '#5b6472');
    set('ed-cfg-ground-tex', c.groundTex ?? TEX.TILE);
  }

  syncInspector() {
    const sel = this.getSelected();
    const emptyEl = document.getElementById('ed-insp-empty');
    const bodyEl = document.getElementById('ed-insp-body');
    const extraEl = document.getElementById('ed-insp-extra');
    if (!sel) {
      emptyEl?.classList.remove('hidden');
      bodyEl?.classList.add('hidden');
      return;
    }
    emptyEl?.classList.add('hidden');
    bodyEl?.classList.remove('hidden');

    const item = getPaletteItem(sel.type);
    const titleEl = document.getElementById('ed-insp-title');
    if (titleEl) titleEl.textContent = `${item.label} (${sel.type})`;

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    set('ed-in-x', sel.x ?? 0);
    set('ed-in-y', sel.y ?? 0);
    set('ed-in-z', sel.z ?? 0);
    set('ed-in-w', sel.w ?? 4);
    set('ed-in-h', sel.h ?? 4);
    set('ed-in-d', sel.d ?? 4);
    set('ed-in-rot', sel.rot ?? 0);
    set('ed-in-color', sel.color || '#8b95a5');
    set('ed-in-tex', sel.tex ?? TEX.CONCRETE);
    set('ed-in-emissive', sel.emissive ?? 0);
    const colCb = document.getElementById('ed-in-collidable');
    if (colCb) colCb.checked = sel.collidable !== false;

    // Render type-specific extra controls (Trigger / Gate / Platform / Vehicle / House / Zones)
    if (!extraEl) return;
    extraEl.innerHTML = '';
    const addField = (label, inputHtml, onBind) => {
      const row = document.createElement('div');
      row.className = 'ed-extra-row';
      row.innerHTML = `<label>${label}</label>${inputHtml}`;
      extraEl.appendChild(row);
      const inp = row.querySelector('input, select');
      if (inp && onBind) onBind(inp);
    };

    if (sel.type === 'vehicle') {
      addField('车型', `<select><option value="car">轿车 Car</option><option value="van">厢车 Van</option><option value="truck">卡车 Truck</option><option value="bus">公交车 Bus</option></select>`, (el) => {
        el.value = sel.vehicleKind || 'truck';
        el.addEventListener('change', () => { this._pushUndo(); sel.vehicleKind = el.value; this.rebuildWorld(); });
      });
    } else if (sel.type === 'house') {
      addField('楼层数', `<select><option value="1">1 层</option><option value="2">2 层</option><option value="3">3 层</option></select>`, (el) => {
        el.value = String(sel.stories || 1);
        el.addEventListener('change', () => { this._pushUndo(); sel.stories = parseInt(el.value, 10) || 1; this.rebuildWorld(); });
      });
    } else if (sel.type === 'jump_pad') {
      addField('弹跳力度', `<input type="number" step="1" min="8" max="45" value="${sel.power || 18}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.power = parseFloat(el.value) || 18; this.rebuildWorld(); });
      });
    } else if (sel.type === 'score_zone') {
      addField('每秒得分', `<input type="number" step="5" min="5" max="500" value="${sel.scoreRate || 25}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.scoreRate = parseFloat(el.value) || 25; this.rebuildWorld(); });
      });
    } else if (sel.type === 'bomb_a' || sel.type === 'bomb_b' || sel.type === 'boost_ring') {
      addField('作用半径', `<input type="number" step="0.5" min="2" max="20" value="${sel.radius || 7.5}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.radius = parseFloat(el.value) || 7.5; this.rebuildWorld(); });
      });
    } else if (sel.type === 'gate') {
      addField('闸门标识 Tag', `<input type="text" value="${sel.tag || 'gate_1'}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.tag = el.value.trim() || 'gate_1'; this.rebuildWorld(); this.renderObjectList(); });
      });
      addField('滑开方向', `<select><option value="y">向上升起 (+Y)</option><option value="x">向右滑开 (+X)</option><option value="z">向南滑开 (+Z)</option></select>`, (el) => {
        el.value = sel.slideAxis || 'y';
        el.addEventListener('change', () => { this._pushUndo(); sel.slideAxis = el.value; this.rebuildWorld(); });
      });
      addField('滑开距离(m)', `<input type="number" step="0.5" min="1" max="30" value="${sel.slideDist || 4.8}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.slideDist = parseFloat(el.value) || 4.8; this.rebuildWorld(); });
      });
    } else if (sel.type === 'platform') {
      addField('移动轴向', `<select><option value="x">左右往返 (X)</option><option value="z">前后往返 (Z)</option><option value="y">上下升降 (Y)</option></select>`, (el) => {
        el.value = sel.moveAxis || 'x';
        el.addEventListener('change', () => { this._pushUndo(); sel.moveAxis = el.value; this.rebuildWorld(); });
      });
      addField('往返幅度(m)', `<input type="number" step="1" min="1" max="60" value="${sel.moveRange || 10}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.moveRange = parseFloat(el.value) || 10; this.rebuildWorld(); });
      });
      addField('移动速度', `<input type="number" step="0.2" min="0.2" max="6" value="${sel.moveSpeed || 1.4}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.moveSpeed = parseFloat(el.value) || 1.4; this.rebuildWorld(); });
      });
    } else if (sel.type === 'trigger') {
      addField('触发器 Tag', `<input type="text" value="${sel.tag || 'trigger_1'}" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.tag = el.value.trim() || 'trigger_1'; this.rebuildWorld(); this.renderObjectList(); });
      });
      addField('默认动作', `<select>
        <option value="open_gate">开启闸门 Open Gate</option>
        <option value="toggle_gate">切换闸门 Toggle Gate</option>
        <option value="start_timer">跑酷计时开始 Start Timer</option>
        <option value="finish_timer">跑酷计时终点 Finish Timer</option>
        <option value="teleport">传送玩家 Teleport</option>
        <option value="boost">向上弹射 Boost</option>
        <option value="add_score">加分 Add Score</option>
        <option value="heal">回满血量 Heal</option>
        <option value="message">仅提示横幅 Message</option>
      </select>`, (el) => {
        el.value = sel.action || 'open_gate';
        el.addEventListener('change', () => { this._pushUndo(); sel.action = el.value; this.rebuildWorld(); this.syncInspector(); });
      });
      if (sel.action === 'open_gate' || sel.action === 'toggle_gate' || !sel.action) {
        addField('目标闸门 Tag', `<input type="text" value="${sel.targetTag || 'gate_1'}" />`, (el) => {
          el.addEventListener('change', () => { this._pushUndo(); sel.targetTag = el.value.trim(); this.rebuildWorld(); });
        });
        addField('开启时长(s)', `<input type="number" step="1" min="1" max="120" value="${sel.duration || 6}" />`, (el) => {
          el.addEventListener('change', () => { this._pushUndo(); sel.duration = parseFloat(el.value) || 6; this.rebuildWorld(); });
        });
      }
      if (sel.action === 'teleport') {
        addField('传送目标 X', `<input type="number" step="1" value="${sel.tx || 0}" />`, (el) => { el.addEventListener('change', () => { sel.tx = parseFloat(el.value) || 0; this.rebuildWorld(); }); });
        addField('传送目标 Y', `<input type="number" step="1" value="${sel.ty || 2}" />`, (el) => { el.addEventListener('change', () => { sel.ty = parseFloat(el.value) || 2; this.rebuildWorld(); }); });
        addField('传送目标 Z', `<input type="number" step="1" value="${sel.tz || 0}" />`, (el) => { el.addEventListener('change', () => { sel.tz = parseFloat(el.value) || 0; this.rebuildWorld(); }); });
      }
      addField('提示文字', `<input type="text" value="${sel.message || ''}" placeholder="触发后顶部横幅提示" />`, (el) => {
        el.addEventListener('change', () => { this._pushUndo(); sel.message = el.value; this.rebuildWorld(); });
      });
    }
  }
}
