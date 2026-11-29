import {
  DEG2RAD, RAD2DEG, clamp, lerp, damp,
  vec3, v3Add, v3Sub, v3Scale, v3Dot, v3Len, v3Dist, v3Norm,
  mat4Perspective, mat4LookAt, mat4Multiply, projectToScreen,
  rayIntersectAABB, forwardFromYawPitch, rightFromYaw,
} from './math.js';
import { SoundEngine } from './audio.js';
import { VoxelRenderer } from './renderer.js';
import { buildMap, TEX, makeBox } from './maps.js';
import {
  INFANTRY_WEAPONS, WEAPON_ORDER, DRONE_SPECS,
  DEFAULT_DRONE_LOADOUT, computeDroneConfig,
} from './weapons.js';
import { NetworkManager } from './network.js';
import { MapEditorController, CustomMapStore, compileCustomMap } from './editor.js';

const BOT_NAMES = [
  'VIPER', 'KRAKEN', 'PHANTOM', 'ECHO-7', 'NOVA', 'BLITZ', 'GHOST', 'REAPER',
  'FALCON', 'TITAN', 'SHADOW', 'APEX', 'COBRA', 'SPECTRE', 'VALKYRIE', 'STRIKER',
  'WOLF', 'LYNX', 'FROST', 'HAWKEYE',
];
const MODE_ORDER = ['tdm', 'bomb', 'ffa', 'drone'];
const MATCH_DURATION = 240;
const SCORE_LIMIT = 2500;
const BOMB_ROUND_TIME = 135;
const BOMB_FREEZE_TIME = 2.5;
const BOMB_FUSE_TIME = 40;
const BOMB_PLANT_TIME = 3.0;
const BOMB_DEFUSE_TIME = 4.0;
const BOMB_WIN_ROUNDS = 4;
const STORAGE_KEY = 'voxel_strike_drone_loadout_v2';

export class VoxelStrikeGame {
  constructor(dom) {
    this.dom = dom;
    this.renderer = new VoxelRenderer(dom.glCanvas);
    this.hudCanvas = dom.hudCanvas;
    this.hudCtx = dom.hudCanvas.getContext('2d');
    this.audio = new SoundEngine();

    // Configurable settings
    this.mode = 'tdm';           // 'tdm' | 'bomb' | 'ffa' | 'drone'
    this.playerCount = 8;        // 2 | 4 | 6 | 8 | 10 | 12 | 16
    this.playerTeam = 'blue';    // 'blue' (Blue / Defender) | 'red' (Red / Attacker)
    this.mapId = 'sandstorm';    // 8 official maps + custom:<name>
    this.perspective = 'fps';    // 'fps' | 'tps'
    this.weaponId = 'ar';
    this.flightStyle = 'stabilized';
    this.sensitivity = 0.0024;
    this.fovBase = 76;
    this.lobbyTab = 'play';      // 'play' | 'garage' | 'multiplayer'
    this.fillBotsOnline = true;

    // Drone Modding Loadout (persisted safely)
    this.droneLoadout = this._loadDroneLoadout();
    this.droneCfg = computeDroneConfig(this.droneLoadout);

    // Multiplayer Manager
    this.net = new NetworkManager({
      onStatus: (text, isErr) => this._onNetStatus(text, isErr),
      onPeerChange: () => this._onPeerChange(),
      onEvent: (msg) => this._onNetEvent(msg),
    });
    this._netSendAccum = 0;

    // Runtime state
    this.state = 'menu';         // 'menu' | 'editor' | 'playing' | 'paused' | 'gameover'
    this.pointerLocked = false;
    this.pointerLockFailed = false;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.mouseNormX = 0;

    // Built-in Map Editor & Custom Map Logic Runtime
    this.mapEditor = new MapEditorController(this);
    this.playtestReturnToEditor = false;
    this.playtestDoc = null;
    this.activeCheckpoint = null;
    this.parkourRunning = false;
    this.parkourTimer = 0;
    this.parkourBest = null;
    this.scoreZoneAccum = 0;

    this.time = 0;
    this.matchTime = MATCH_DURATION;
    this.score = 0;
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.droneStreakReady = false;
    this.killstreakDroneTimer = 0;

    // Mode-specific match state
    this.teamScores = { blue: 0, red: 0 };
    this.teamKillLimit = 40;
    this.ffaKillLimit = 25;
    this.bombMatch = null;
    this.matchResult = null;

    this.keys = {};
    this.mouse = { left: false, right: false, justLeft: false, justRight: false };

    this.map = null;
    this.player = null;
    this.drone = null;
    this.bots = [];
    this.enemyDrones = [];
    this.missiles = [];
    this.tracers = [];
    this.particles = [];
    this.empWaves = [];
    this.impactBursts = [];
    this.bulletMarks = [];
    this.floatingTexts = [];
    this.damageIndicators = [];
    this.killFeed = [];
    this.banner = { text: '', sub: '', timer: 0, color: '#fbbf24' };

    this.camPos = vec3(0, 12, 30);
    this.camYaw = 0;
    this.camPitch = 0;
    this.camRoll = 0;
    this.currentFov = 76;
    this.tpsCamDist = 4;
    this.hitmarker = { timer: 0, maxTimer: 0.24, headshot: false, kill: false };
    this.screenShake = 0;
    this.damageFlash = 0;
    this.empFlash = 0;
    this.killFlash = 0;
    this.critFlash = 0;
    this.fovPunch = 0;
    this.crosshairSpread = 0;

    this.lockTarget = null;
    this.lockProgress = 0;
    this.lockBeepTimer = 0;
    this.lastViewProj = new Float32Array(16);
    this._queryStamp = 1;
    this._queryBuf = [];
    this.minimapCanvas = null;

    this.loadMap(this.mapId);
    this._bindEvents();
    this.refreshCustomMapsInLobby();
    this._syncMenuUI();
    this._syncGarageUI();

    // Direct Map Editor URL entry (?editor=1 or #editor)
    try {
      const loc = window.location;
      if (loc && (loc.search.includes('editor') || loc.hash === '#editor')) {
        setTimeout(() => this.mapEditor.open(), 0);
      }
    } catch {}

    this._lastTs = performance.now();
    requestAnimationFrame((ts) => this._loop(ts));
  }

  isInfantryMode() {
    return this.mode !== 'drone';
  }

  isTeamMode() {
    return this.mode === 'tdm' || this.mode === 'bomb';
  }

  isBombMode() {
    return this.mode === 'bomb';
  }

  getModeLabel() {
    if (this.mode === 'tdm') return '团队竞技';
    if (this.mode === 'bomb') return '爆破模式';
    if (this.mode === 'ffa') return '个人竞技';
    return 'FPV空战';
  }

  _areHostile(a, b) {
    if (!a || !b || a === b) return false;
    if (this.mode === 'ffa' || this.mode === 'drone') return true;
    const ta = a.team || 'blue';
    const tb = b.team || 'red';
    return ta !== tb;
  }

  _loadDroneLoadout() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return { ...DEFAULT_DRONE_LOADOUT, ...JSON.parse(raw) };
    } catch {}
    return { ...DEFAULT_DRONE_LOADOUT };
  }

  _saveDroneLoadout() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.droneLoadout)); } catch {}
  }

  // ===== MAP & MATCH SETUP =====
  loadMap(mapId) {
    this.mapId = mapId;
    if (typeof mapId === 'string' && mapId.startsWith('custom:')) {
      const saved = CustomMapStore.get(mapId.slice(7));
      if (saved) {
        this.map = compileCustomMap(saved);
        this.renderer.buildStaticWorld(this.map.boxes);
        this._buildMinimapCache();
        return;
      }
      this.mapId = 'sandstorm';
    }
    this.map = buildMap(this.mapId);
    this.renderer.buildStaticWorld(this.map.boxes);
    this._buildMinimapCache();
  }

  startPlaytestDoc(doc) {
    this.playtestDoc = doc;
    this.map = compileCustomMap(doc);
    this.renderer.buildStaticWorld(this.map.boxes);
    this._buildMinimapCache();
    this.startMatch(true);
    this.showBanner(`试玩测试：${doc.name || '自定义地图'}`, '按 F4 或 Esc 暂停菜单可随时返回地图编辑器', '#10b981', 3.4);
  }

  returnToEditor() {
    this.audio.updateDroneHum(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.mapEditor.open();
  }

  _buildMinimapCache() {
    const map = this.map;
    if (!map) return;
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    if (!ctx) { this.minimapCanvas = null; return; }

    const half = map.playHalf || map.halfSize;
    const span = half * 2;
    const toX = (x) => ((x + half) / span) * S;
    const toZ = (z) => ((z + half) / span) * S;
    const toW = (v) => (v / span) * S;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, S, S);

    if (map.districts) {
      for (const d of map.districts) {
        ctx.fillStyle = 'rgba(148,163,184,0.06)';
        ctx.fillRect(toX(d.minX), toZ(d.minZ), toW(d.maxX - d.minX), toW(d.maxZ - d.minZ));
        ctx.strokeStyle = 'rgba(148,163,184,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(toX(d.minX), toZ(d.minZ), toW(d.maxX - d.minX), toW(d.maxZ - d.minZ));
      }
    }

    // Roads & connector avenues
    ctx.fillStyle = 'rgba(51,65,85,0.68)';
    for (const b of map.boxes) {
      if (!b.collidable && b.maxY <= 0.14 && (b.w >= 8 || b.d >= 8) && b.w < span && b.d < span) {
        ctx.fillRect(toX(b.minX), toZ(b.minZ), Math.max(1.5, toW(b.w)), Math.max(1.5, toW(b.d)));
      }
    }

    // Architecture, elevated overpasses, landmarks & cover (baked once offscreen)
    const maxWallDim = span * 0.92;
    for (const b of map.boxes) {
      if (!b.collidable || b.maxY <= 0.25 || b.w >= maxWallDim || b.d >= maxWallDim) continue;
      if (b.minY >= 4.0) ctx.fillStyle = 'rgba(167,139,250,0.46)';
      else if (b.maxY >= 12) ctx.fillStyle = 'rgba(251,191,36,0.58)';
      else if (b.maxY >= 3.2) ctx.fillStyle = 'rgba(148,163,184,0.55)';
      else ctx.fillStyle = 'rgba(100,116,139,0.44)';
      ctx.fillRect(toX(b.minX), toZ(b.minZ), Math.max(1.2, toW(b.w)), Math.max(1.2, toW(b.d)));
    }
    this.minimapCanvas = c;
  }

  _getDistrictAt(x, z) {
    const list = this.map && this.map.districts;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (x >= d.minX && x <= d.maxX && z >= d.minZ && z <= d.maxZ) return d;
    }
    return list[0] || null;
  }

  _queryGridBoxes(minX, maxX, minZ, maxZ) {
    const grid = this.map && this.map.grid;
    if (!grid) return this.map ? this.map.boxes : [];
    const out = this._queryBuf;
    out.length = 0;
    const stamp = ++this._queryStamp;
    const inv = 1 / grid.cellSize;
    const mb = grid.minBound;
    const cols = grid.cols;
    const rows = grid.rows;
    const c0 = Math.max(0, Math.min(cols - 1, Math.floor((minX - mb) * inv)));
    const c1 = Math.max(0, Math.min(cols - 1, Math.floor((maxX - mb) * inv)));
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor((minZ - mb) * inv)));
    const r1 = Math.max(0, Math.min(rows - 1, Math.floor((maxZ - mb) * inv)));
    const cells = grid.cells;
    for (let r = r0; r <= r1; r++) {
      const rowOff = r * cols;
      for (let c = c0; c <= c1; c++) {
        const list = cells[rowOff + c];
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (b._stamp !== stamp) {
            b._stamp = stamp;
            out.push(b);
          }
        }
      }
    }
    // Append dynamic Moving Platforms & active Gates for custom maps
    if (this.map.platforms && this.map.platforms.length) {
      for (let i = 0; i < this.map.platforms.length; i++) {
        const pl = this.map.platforms[i];
        if (!pl.collidable) continue;
        if (maxX >= pl.x - pl.w * 0.5 && minX <= pl.x + pl.w * 0.5 && maxZ >= pl.z - pl.d * 0.5 && minZ <= pl.z + pl.d * 0.5) {
          out.push(makeBox(pl.x, pl.y, pl.z, pl.w, pl.h, pl.d, pl.color, pl.tex, 0, true));
        }
      }
    }
    if (this.map.gates && this.map.gates.length) {
      for (let i = 0; i < this.map.gates.length; i++) {
        const g = this.map.gates[i];
        if (!g.collidable || g.openProgress > 0.72) continue;
        if (maxX >= g.x - g.w * 0.5 && minX <= g.x + g.w * 0.5 && maxZ >= g.z - g.d * 0.5 && minZ <= g.z + g.d * 0.5) {
          out.push(makeBox(g.x, g.y, g.z, g.w, g.h, g.d, g.color, g.tex, 0, true));
        }
      }
    }
    return out;
  }

  startMatch(isPlaytest = false) {
    this.audio.init();
    if (!isPlaytest) {
      this.playtestReturnToEditor = false;
      this.playtestDoc = null;
      this.loadMap(this.mapId);
    }
    this.activeCheckpoint = null;
    this.parkourRunning = false;
    this.parkourTimer = 0;
    this.scoreZoneAccum = 0;
    this.droneCfg = computeDroneConfig(this.droneLoadout);

    this.state = 'playing';
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.matchTime = MATCH_DURATION;
    this.score = 0;
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.droneStreakReady = false;
    this.killstreakDroneTimer = 0;
    this.teamScores = { blue: 0, red: 0 };
    this.teamKillLimit = Math.max(20, Math.floor(this.playerCount / 2) * 10);
    this.ffaKillLimit = this.playerCount <= 4 ? 15 : (this.playerCount <= 10 ? 25 : 30);
    this.bombMatch = null;
    this.matchResult = null;

    this.tracers = [];
    this.missiles = [];
    this.particles = [];
    this.empWaves = [];
    this.impactBursts = [];
    this.bulletMarks = [];
    this.floatingTexts = [];
    this.damageIndicators = [];
    this.killFeed = [];
    this.banner.timer = 0;
    this.damageFlash = 0;
    this.empFlash = 0;
    this.killFlash = 0;
    this.critFlash = 0;
    this.fovPunch = 0;
    this.screenShake = 0;

    this.bots = [];
    this.enemyDrones = [];

    const spawnAI = !this.net.connected || this.fillBotsOnline;
    const onlinePeers = this.net.connected ? this.net.peers.size : 0;

    this._spawnPlayer(0);
    this._spawnPlayerDrone(true);

    if (spawnAI) {
      if (this.isTeamMode()) {
        const blueTotal = Math.floor(this.playerCount / 2);
        const redTotal = this.playerCount - blueTotal;
        let peerBlue = 0, peerRed = 0;
        if (this.net.connected) {
          for (const peer of this.net.peers.values()) {
            const pt = peer.state?.team || (this.playerTeam === 'blue' ? 'red' : 'blue');
            if (pt === 'blue') peerBlue++; else peerRed++;
          }
        }
        const blueBots = Math.max(0, blueTotal - (this.playerTeam === 'blue' ? 1 : 0) - peerBlue);
        const redBots = Math.max(0, redTotal - (this.playerTeam === 'red' ? 1 : 0) - peerRed);
        let idx = 0;
        for (let i = 0; i < blueBots; i++) {
          this.bots.push(this._createBot(idx++, 'blue', i + (this.playerTeam === 'blue' ? 1 : 0)));
        }
        for (let i = 0; i < redBots; i++) {
          this.bots.push(this._createBot(idx++, 'red', i + (this.playerTeam === 'red' ? 1 : 0)));
        }
      } else if (this.mode === 'ffa') {
        const count = Math.max(0, this.playerCount - 1 - onlinePeers);
        for (let i = 0; i < count; i++) {
          this.bots.push(this._createBot(i, 'ffa', i + 1));
        }
      } else {
        const droneCycle = ['scout', 'gunship', 'interceptor'];
        const count = Math.max(0, this.playerCount - 1 - onlinePeers);
        for (let i = 0; i < count; i++) {
          this.enemyDrones.push(this._createEnemyDrone(i, droneCycle[i % droneCycle.length]));
        }
      }
    }

    if (this.mode === 'bomb') {
      this.bombMatch = {
        round: 1,
        winRounds: BOMB_WIN_ROUNDS,
        blueRounds: 0,
        redRounds: 0,
        phase: 'freeze',
        phaseTimer: BOMB_FREEZE_TIME,
        bombState: 'carried',
        carrierId: null,
        bombPos: null,
        plantedSite: null,
        bombTimer: BOMB_FUSE_TIME,
        beepAccum: 0,
        plantTickAccum: 0,
        actionProgress: 0,
        actionType: null,
        actionSite: null,
        botActionTimer: 0,
        botActorId: null,
        spectateTargetId: null,
        attackSiteId: 'A',
      };
      this._startBombRound(true);
    } else if (this.mode === 'tdm') {
      const sideStr = this.playerTeam === 'blue' ? '蓝队' : '红队';
      const perTeam = Math.floor(this.playerCount / 2);
      this.showBanner(
        `团队竞技 ${perTeam}v${this.playerCount - perTeam} · 你在${sideStr}`,
        `率先达到 ${this.teamKillLimit} 击杀获胜 · 3连杀按 Q 召唤无人机`,
        this.playerTeam === 'blue' ? '#38bdf8' : '#f87171',
        3.6
      );
    } else if (this.mode === 'ffa') {
      this.showBanner(
        `个人竞技 · ${this.playerCount}人混战开始`,
        `全员皆敌 · 率先 ${this.ffaKillLimit} 杀夺冠 · 3连杀按 Q 召唤无人机`,
        '#fbbf24',
        3.6
      );
    } else {
      const cfg = this.droneCfg;
      this.showBanner(
        `FPV 空战 (${this.playerCount}机) · ${cfg.frame.name}`,
        `主炮：${cfg.primary.name} · 右键：${cfg.ordnance.name} · E：${cfg.core.name}`,
        cfg.paint.hex,
        3.8
      );
    }

    this._updateOverlayVisibility();
    this._updateKillFeedDOM();
    this.requestLock();
  }

  isPilotingDrone() {
    return this.mode === 'drone' || this.killstreakDroneTimer > 0;
  }

  _pickSpawnPoint(team, slotIdx = null) {
    const isExposedTo = (sp, ent) => {
      const dist = v3Dist(sp, ent);
      if (dist > 110) return false;
      const from = vec3(sp.x, (sp.y || 0) + 1.55, sp.z);
      const to = vec3(ent.x - from.x, (ent.y || 0) + 1.55 - from.y, ent.z - from.z);
      const d = Math.max(v3Len(to), 0.01);
      return this._raycastWorld(from, v3Scale(to, 1 / d), d) >= d - 1.0;
    };

    if (this.isTeamMode() && this.map.teamSpawns && this.map.teamSpawns[team]) {
      const list = this.map.teamSpawns[team];
      if (slotIdx !== null) return list[slotIdx % list.length];
      let best = list[0], bestScore = -1e9;
      for (const sp of list) {
        let minEnemy = 999;
        let exposed = false;
        for (const b of this.bots) {
          if (!b.alive || b.team === team) continue;
          const d = v3Dist(sp, b);
          if (d < minEnemy) minEnemy = d;
          if (!exposed && isExposedTo(sp, b)) exposed = true;
        }
        if (this.player && this.player.alive && this.player.team !== team) {
          const d = v3Dist(sp, this.player);
          if (d < minEnemy) minEnemy = d;
          if (!exposed && isExposedTo(sp, this.player)) exposed = true;
        }
        const score = minEnemy + (exposed ? -90 : 75) + Math.random() * 8;
        if (score > bestScore) { bestScore = score; best = sp; }
      }
      return best;
    }

    // FFA: pool all distributed infantrySpawns across the 6+ districts
    const pool = this.map.infantrySpawns;
    if (slotIdx !== null) return pool[slotIdx % pool.length];
    let best = pool[0], bestScore = -1e9;
    for (const sp of pool) {
      let nearest = 999;
      let exposed = false;
      for (const b of this.bots) {
        if (!b.alive) continue;
        const d = v3Dist(sp, b);
        if (d < nearest) nearest = d;
        if (!exposed && isExposedTo(sp, b)) exposed = true;
      }
      if (this.player && this.player.alive) {
        const d = v3Dist(sp, this.player);
        if (d < nearest) nearest = d;
        if (!exposed && isExposedTo(sp, this.player)) exposed = true;
      }
      const score = nearest + (exposed ? -90 : 75) + Math.random() * 8;
      if (score > bestScore) { bestScore = score; best = sp; }
    }
    return best;
  }

  _spawnPlayer(slotIdx = null) {
    const team = this.isTeamMode() ? this.playerTeam : 'ffa';
    const sp = (slotIdx === null && this.activeCheckpoint)
      ? { x: this.activeCheckpoint.x, y: this.activeCheckpoint.y, z: this.activeCheckpoint.z, yaw: this.player ? this.player.yaw : 0 }
      : this._pickSpawnPoint(team, slotIdx);
    const w = INFANTRY_WEAPONS[this.weaponId];
    this.player = {
      id: 'player',
      name: this.net.playerName || 'YOU',
      team,
      x: sp.x, y: sp.y, z: sp.z,
      vx: 0, vy: 0, vz: 0,
      yaw: sp.yaw, pitch: 0,
      hp: w.maxHp, maxHp: w.maxHp,
      alive: true, respawnTimer: 0,
      onGround: false, crouching: false, sliding: false,
      slideTimer: 0, slideCooldown: 0, eyeHeight: 1.65, walkCycle: 0,
      weaponId: this.weaponId, ammo: w.magSize,
      reloading: false, reloadTimer: 0, fireCooldown: 0,
      recoilKick: 0, recoilOffset: 0, muzzleFlash: 0, adsAmount: 0,
      boltTimer: 0, boltDuration: 0, boltSoundPlayed: false, scopeKick: 0, wasScoped: false,
      invuln: this.isBombMode() ? 0.5 : 1.2,
    };
  }

  _spawnPlayerDrone(resetPos = true) {
    const sp = this.map.droneSpawns[Math.floor(Math.random() * this.map.droneSpawns.length)];
    const cfg = computeDroneConfig(this.droneLoadout);
    this.droneCfg = cfg;
    this.drone = {
      id: 'player',
      team: this.isTeamMode() ? this.playerTeam : 'ffa',
      x: resetPos ? sp.x : this.player.x,
      y: resetPos ? sp.y : this.player.y + 8,
      z: resetPos ? sp.z : this.player.z,
      vx: 0, vy: 0, vz: 0,
      yaw: resetPos ? sp.yaw : this.player.yaw,
      pitch: 0, roll: 0, tiltPitch: 0, rotorAngle: 0,
      hp: cfg.frame.maxHp, maxHp: cfg.frame.maxHp,
      boost: 100, heat: 0, overheated: false,
      cannonCooldown: 0, cannonSide: 1,
      missiles: cfg.ordnance.maxAmmo, missileRechargeTimer: 0,
      coreCooldown: 0, overdriveTimer: 0, shieldTimer: 0,
      alive: true, respawnTimer: 0, invuln: 1.4, muzzleFlash: 0,
      loadout: { ...this.droneLoadout },
    };
    this.lockTarget = null;
    this.lockProgress = 0;
  }

  _createBot(idx, team = 'red', slotIdx = null) {
    const sp = this._pickSpawnPoint(team, slotIdx !== null ? slotIdx : idx);
    const wId = WEAPON_ORDER[idx % WEAPON_ORDER.length];
    const w = INFANTRY_WEAPONS[wId];
    const baseName = BOT_NAMES[idx % BOT_NAMES.length];
    const name = idx >= BOT_NAMES.length ? `${baseName}-${Math.floor(idx / BOT_NAMES.length) + 1}` : baseName;
    return {
      id: `bot_${idx}`, name, team, spawnSlot: slotIdx !== null ? slotIdx : idx,
      x: sp.x + (Math.random() - 0.5) * 1.4, y: sp.y, z: sp.z + (Math.random() - 0.5) * 1.4,
      vx: 0, vy: 0, vz: 0, yaw: sp.yaw, pitch: 0,
      hp: w.maxHp, maxHp: w.maxHp, weaponId: wId, alive: true, respawnTimer: 0,
      onGround: false, walkCycle: Math.random() * 10,
      fireCooldown: 0.5 + Math.random() * 0.7, strafeDir: Math.random() > 0.5 ? 1 : -1,
      aiTimer: 0.4 + Math.random() * 1.2, jumpTimer: 1 + Math.random() * 2,
      losTimer: Math.random() * 0.12, cachedTarget: null,
      muzzleFlash: 0, hurtFlash: 0, score: 0, kills: 0, deaths: 0,
      siteGoal: idx % 2 === 0 ? 'A' : 'B',
      waypoint: vec3((Math.random() - 0.5) * 65, 0, (Math.random() - 0.5) * 65),
    };
  }

  _createEnemyDrone(idx, type) {
    const sp = this.map.droneSpawns[idx % this.map.droneSpawns.length];
    const spec = DRONE_SPECS[type];
    return {
      id: `edrone_${idx}`, name: `${spec.label}-${idx + 1}`, type, team: 'red',
      x: sp.x + (Math.random() - 0.5) * 10, y: sp.y + (Math.random() - 0.5) * 4, z: sp.z + (Math.random() - 0.5) * 10,
      vx: 0, vy: 0, vz: 0, yaw: Math.random() * Math.PI * 2, pitch: 0, roll: 0, rotorAngle: Math.random() * 6,
      hp: spec.hp, maxHp: spec.hp, radius: spec.radius, alive: true, respawnTimer: 0, stunTimer: 0,
      fireCooldown: 0.8 + Math.random() * 1.2, aiTimer: 0.5 + Math.random() * 2,
      orbitDir: Math.random() > 0.5 ? 1 : -1, hurtFlash: 0, score: 0, kills: 0, deaths: 0,
    };
  }

  // ===== BOMB DEFUSAL MODE STATE MACHINE =====
  _startBombRound(isFirst = false) {
    const bm = this.bombMatch;
    if (!bm) return;

    bm.phase = 'freeze';
    bm.phaseTimer = BOMB_FREEZE_TIME;
    bm.bombState = 'carried';
    bm.bombPos = null;
    bm.plantedSite = null;
    bm.bombTimer = BOMB_FUSE_TIME;
    bm.beepAccum = 0;
    bm.plantTickAccum = 0;
    bm.actionProgress = 0;
    bm.actionType = null;
    bm.actionSite = null;
    bm.botActionTimer = 0;
    bm.botActorId = null;
    bm.spectateTargetId = null;
    bm.attackSiteId = Math.random() < 0.5 ? 'A' : 'B';

    this.killstreakDroneTimer = 0;
    this.droneStreakReady = false;
    this.audio.updateDroneHum(false);
    this.tracers = [];
    this.missiles = [];
    this.empWaves = [];
    this.impactBursts = [];
    this.bulletMarks = [];

    // Respawn player & all bots cleanly at their team spawns
    this._spawnPlayer(0);
    let blueSlot = this.playerTeam === 'blue' ? 1 : 0;
    let redSlot = this.playerTeam === 'red' ? 1 : 0;
    const redBots = [];
    let defSplit = 0;

    for (const bot of this.bots) {
      const slot = bot.team === 'blue' ? blueSlot++ : redSlot++;
      const sp = this._pickSpawnPoint(bot.team, slot);
      const w = INFANTRY_WEAPONS[bot.weaponId];
      bot.x = sp.x; bot.y = sp.y; bot.z = sp.z;
      bot.vx = bot.vy = bot.vz = 0;
      bot.yaw = sp.yaw; bot.pitch = 0;
      bot.hp = w.maxHp; bot.maxHp = w.maxHp;
      bot.alive = true; bot.respawnTimer = 0;
      bot.hurtFlash = 0; bot.muzzleFlash = 0;
      bot.cachedTarget = null;
      if (bot.team === 'red') {
        redBots.push(bot);
        // Most attackers push primary site, occasional flanker goes to alternate
        bot.siteGoal = Math.random() < 0.78 ? bm.attackSiteId : (bm.attackSiteId === 'A' ? 'B' : 'A');
      } else {
        bot.siteGoal = defSplit++ % 2 === 0 ? 'A' : 'B';
      }
    }

    // Assign C4 carrier (prefer human player when playing Attackers!)
    if (this.playerTeam === 'red') {
      bm.carrierId = 'player';
    } else if (redBots.length > 0) {
      const carrier = redBots[Math.floor(Math.random() * redBots.length)];
      carrier.siteGoal = bm.attackSiteId;
      bm.carrierId = carrier.id;
    } else {
      bm.carrierId = null;
    }

    const roleTxt = this.playerTeam === 'red'
      ? '你是进攻方 · 携带 C4 前往 A / B 点长按 E 安放'
      : '你是防守方 · 守卫 A / B 点并按 E 拆除 C4';
    this.showBanner(
      `爆破第 ${bm.round} 回合 · 准备阶段 (${bm.blueRounds}:${bm.redRounds})`,
      roleTxt,
      '#fbbf24',
      isFirst ? 3.2 : 2.6
    );
  }

  _dropC4(pos) {
    const bm = this.bombMatch;
    if (!bm || bm.bombState !== 'carried') return;
    bm.bombState = 'dropped';
    bm.carrierId = null;
    bm.bombPos = { x: pos.x, y: Math.max(0.05, pos.y), z: pos.z };
    bm.actionProgress = 0;
    bm.actionType = null;
    bm.botActionTimer = 0;
    bm.botActorId = null;
    this.showBanner('C4 已掉落！', '进攻方可拾取 · 防守方可看守包点', '#fbbf24', 2.0);
  }

  _onBombPlanted(site, pos, planterName) {
    const bm = this.bombMatch;
    if (!bm || bm.bombState === 'planted') return;
    bm.bombState = 'planted';
    bm.phase = 'planted';
    bm.carrierId = null;
    bm.plantedSite = site.id;
    bm.bombPos = { x: pos.x, y: Math.max(0.05, site.y), z: pos.z };
    bm.bombTimer = BOMB_FUSE_TIME;
    bm.beepAccum = 0;
    bm.actionProgress = 0;
    bm.actionType = null;
    bm.botActionTimer = 0;
    bm.botActorId = null;

    this.audio.playBombBeep(true);
    this.showBanner(
      `C4 已安放于 ${site.id} 区！`,
      `${BOMB_FUSE_TIME} 秒后引爆 · 防守方速去按住 E 拆除`,
      '#ef4444',
      3.5
    );
    this.addKillFeed(planterName, `安放C4 [${site.id}区]`, '计时开始', planterName === 'YOU');
    if (this.net.connected) {
      this.net.send({ type: 'bomb_event', action: 'plant', site: site.id, pos: bm.bombPos, actor: planterName });
    }
  }

  _endBombRound(winnerTeam, reasonText) {
    const bm = this.bombMatch;
    if (!bm || bm.phase === 'round_end') return;
    bm.phase = 'round_end';
    bm.phaseTimer = 3.5;
    bm.actionProgress = 0;
    bm.actionType = null;
    bm.botActionTimer = 0;
    bm.botActorId = null;

    if (winnerTeam === 'blue') bm.blueRounds++;
    else bm.redRounds++;

    const playerWonRound = this.playerTeam === winnerTeam;
    if (playerWonRound) this.score += 100;
    this.audio.playRoundWin(playerWonRound);

    const winLabel = winnerTeam === 'blue' ? '防守方 (保卫者) 胜出' : '进攻方 (潜伏者) 胜出';
    this.showBanner(
      `${reasonText} · ${winLabel}`,
      `回合比分 防守 ${bm.blueRounds} : ${bm.redRounds} 进攻 (抢 ${bm.winRounds} 胜)`,
      winnerTeam === 'blue' ? '#38bdf8' : '#f87171',
      3.4
    );
  }

  _getAliveByTeam(team) {
    const list = [];
    if (this.player && this.player.alive && this.player.team === team) list.push(this.player);
    for (const b of this.bots) {
      if (b.alive && b.team === team) list.push(b);
    }
    if (this.net.connected) {
      for (const peer of this.net.peers.values()) {
        if (peer.smooth && peer.smooth.alive && (peer.smooth.team || 'red') === team) list.push(peer.smooth);
      }
    }
    return list;
  }

  _getSpectateTarget() {
    if (!this.isBombMode() || !this.player || this.player.alive) return null;
    const bm = this.bombMatch;
    if (!bm) return null;
    const teammates = this.bots.filter((b) => b.alive && b.team === this.playerTeam);
    if (teammates.length === 0) return null;
    let target = teammates.find((b) => b.id === bm.spectateTargetId);
    if (!target) {
      target = teammates[0];
      bm.spectateTargetId = target.id;
    }
    return target;
  }

  _cycleSpectator() {
    if (!this.isBombMode() || !this.player || this.player.alive || !this.bombMatch) return;
    const teammates = this.bots.filter((b) => b.alive && b.team === this.playerTeam);
    if (teammates.length <= 1) return;
    const idx = teammates.findIndex((b) => b.id === this.bombMatch.spectateTargetId);
    this.bombMatch.spectateTargetId = teammates[(idx + 1) % teammates.length].id;
  }

  _updateBombMode(dt) {
    const bm = this.bombMatch;
    if (!bm) return;

    if (bm.phase === 'freeze') {
      bm.phaseTimer -= dt;
      if (bm.phaseTimer <= 0) {
        bm.phase = 'live';
        bm.phaseTimer = BOMB_ROUND_TIME;
        this.audio.playRoundStart();
        this.showBanner(
          this.playerTeam === 'red' ? '进攻开始 · 前往 A / B 点安放 C4' : '防守开始 · 守卫 A / B 点',
          this.playerTeam === 'red' ? '进入包点长按 E 安放 C4' : '消灭敌军或长按 E 拆除 C4',
          this.playerTeam === 'red' ? '#f87171' : '#38bdf8',
          2.2
        );
      }
      return;
    }

    if (bm.phase === 'round_end') {
      bm.phaseTimer -= dt;
      if (bm.phaseTimer <= 0) {
        if (bm.blueRounds >= bm.winRounds || bm.redRounds >= bm.winRounds) {
          this._finishMatch();
        } else {
          bm.round++;
          this._startBombRound(false);
        }
      }
      return;
    }

    const aliveBlue = this._getAliveByTeam('blue');
    const aliveRed = this._getAliveByTeam('red');

    // Dropped C4 pickup check (for player and red bots)
    if (bm.bombState === 'dropped' && bm.bombPos) {
      if (this.player && this.player.alive && this.player.team === 'red' && v3Dist(this.player, bm.bombPos) < 2.2) {
        bm.bombState = 'carried';
        bm.carrierId = 'player';
        bm.bombPos = null;
        this.audio.playRingPickup();
        this.showBanner('你已拾取 C4！', '前往 A / B 点长按 E 安放', '#fbbf24', 1.8);
      } else {
        for (const bot of this.bots) {
          if (bot.alive && bot.team === 'red' && v3Dist(bot, bm.bombPos) < 2.2) {
            bm.bombState = 'carried';
            bm.carrierId = bot.id;
            bm.bombPos = null;
            break;
          }
        }
      }
    }

    // Player Plant / Defuse interaction (Hold E or F)
    const holdingAction = !!(this.keys['KeyE'] || this.keys['KeyF']);
    bm.actionType = null;
    bm.actionSite = null;

    if (this.player && this.player.alive && !this.isPilotingDrone()) {
      const p = this.player;
      const movingFast = Math.hypot(p.vx, p.vz) > 4.5;

      // Planting check
      if (bm.phase === 'live' && bm.bombState === 'carried' && bm.carrierId === 'player') {
        const site = (this.map.bombSites || []).find((s) => Math.hypot(p.x - s.x, p.z - s.z) <= s.radius && Math.abs((p.y || 0) - (s.y || 0)) <= 2.4);
        if (site && holdingAction && !movingFast) {
          bm.actionType = 'plant';
          bm.actionSite = site;
          bm.actionProgress = Math.min(1, bm.actionProgress + dt / BOMB_PLANT_TIME);
          bm.plantTickAccum += dt;
          if (bm.plantTickAccum >= 0.35) { bm.plantTickAccum = 0; this.audio.playPlantTick(); }
          if (bm.actionProgress >= 1) {
            this.score += 150;
            this._onBombPlanted(site, p, 'YOU');
          }
        } else {
          bm.actionProgress = 0;
        }
      }
      // Defusing check
      else if (bm.phase === 'planted' && bm.bombState === 'planted' && bm.bombPos && p.team === 'blue') {
        if (v3Dist(p, bm.bombPos) <= 3.5 && holdingAction && !movingFast) {
          bm.actionType = 'defuse';
          bm.actionProgress = Math.min(1, bm.actionProgress + dt / BOMB_DEFUSE_TIME);
          bm.plantTickAccum += dt;
          if (bm.plantTickAccum >= 0.35) { bm.plantTickAccum = 0; this.audio.playPlantTick(); }
          if (bm.actionProgress >= 1) {
            bm.bombState = 'defused';
            this.score += 200;
            this.addKillFeed('YOU', '拆除 C4', `${bm.plantedSite}区解除`, true);
            if (this.net.connected) this.net.send({ type: 'bomb_event', action: 'defuse', actor: this.net.playerName });
            this._endBombRound('blue', 'C4 已成功拆除');
            return;
          }
        } else {
          bm.actionProgress = 0;
        }
      } else {
        bm.actionProgress = 0;
      }
    } else {
      bm.actionProgress = 0;
    }

    if (bm.phase === 'live') {
      bm.phaseTimer -= dt;
      if (aliveRed.length === 0) {
        this._endBombRound('blue', '全歼进攻方');
      } else if (aliveBlue.length === 0) {
        this._endBombRound('red', '全歼防守方');
      } else if (bm.phaseTimer <= 0) {
        bm.phaseTimer = 0;
        this._endBombRound('blue', '回合时间耗尽');
      }
    } else if (bm.phase === 'planted') {
      bm.bombTimer -= dt;
      bm.beepAccum += dt;
      const interval = bm.bombTimer <= 5 ? 0.2 : (bm.bombTimer <= 12 ? 0.45 : 0.95);
      if (bm.beepAccum >= interval) {
        bm.beepAccum = 0;
        this.audio.playBombBeep(bm.bombTimer <= 8);
      }

      if (bm.bombTimer <= 0) {
        bm.bombTimer = 0;
        bm.bombState = 'exploded';
        this.audio.playExplosion(0.5);
        this.screenShake = 0.85;
        if (bm.bombPos) {
          this._spawnExplosion(vec3(bm.bombPos.x, bm.bombPos.y + 1.2, bm.bombPos.z), [1.0, 0.42, 0.12], 55, 2.8);
          this.empWaves.push({ x: bm.bombPos.x, y: bm.bombPos.y + 1.0, z: bm.bombPos.z, radius: 1, maxRadius: 24, life: 0.65, maxLife: 0.65 });
        }
        this._endBombRound('red', 'C4 引爆成功');
      } else if (aliveBlue.length === 0) {
        this._endBombRound('red', '全歼防守方');
      }
    }
  }

  // ===== NETWORKING CALLBACKS =====
  _onNetStatus(text, isErr = false) {
    if (this.dom.netStatusBox) {
      this.dom.netStatusBox.textContent = text;
      this.dom.netStatusBox.classList.toggle('err', !!isErr);
    }
    this._onPeerChange();
  }

  _onPeerChange() {
    const online = this.net.connected;
    const count = this.net.peers.size + 1;
    if (this.dom.lobbyNetPill) {
      this.dom.lobbyNetPill.classList.toggle('online', online);
      this.dom.lobbyNetPill.textContent = online
        ? `在线 · ${this.net.transport.toUpperCase()} (${count}人)`
        : '单机离线';
    }
    if (this.dom.hudNetChip) {
      this.dom.hudNetChip.classList.toggle('hidden', !online);
      const pingStr = this.net.pingMs > 0 ? ` ${this.net.pingMs}ms` : '';
      this.dom.hudNetChip.textContent = `联机 ${count}人${pingStr}`;
    }
  }

  _onNetEvent(msg) {
    if (this.state !== 'playing') return;
    if (msg.type === 'shoot') {
      this.tracers.push({
        x1: msg.x1, y1: msg.y1, z1: msg.z1,
        x2: msg.x2, y2: msg.y2, z2: msg.z2,
        color: msg.color || [0.35, 1.0, 0.55],
        thickness: msg.thickness || 0.04,
        life: 0.14, maxLife: 0.14,
      });
    } else if (msg.type === 'emp') {
      this.empWaves.push({ x: msg.x, y: msg.y, z: msg.z, radius: 1, maxRadius: msg.radius || 15, life: 0.45, maxLife: 0.45 });
      const active = this.isPilotingDrone() ? this.drone : this.player;
      if (this.isTeamMode() && msg.team && active && msg.team === active.team) return;
      if (active && active.alive && v3Dist(active, msg) <= (msg.radius || 15)) {
        this._damagePlayer(msg.dmg || 35, msg, msg.fromName || 'RIVAL');
      }
    } else if (msg.type === 'hit') {
      if (msg.targetId === this.net.localId) {
        if (this.isTeamMode() && msg.team && this.player && msg.team === this.player.team) return;
        this._damagePlayer(msg.dmg || 20, msg.attackerPos, msg.fromName || 'RIVAL', msg.from);
      }
    } else if (msg.type === 'kill') {
      const peer = this.net.peers.get(msg.from);
      if (peer) { peer.kills = (peer.kills || 0) + 1; peer.score = (peer.score || 0) + 150; }
      this.addKillFeed(msg.fromName || 'RIVAL', msg.weaponLabel || '击杀', msg.victimName || 'PILOT', false);
    } else if (msg.type === 'bomb_event' && this.isBombMode() && this.bombMatch) {
      if (msg.action === 'plant' && msg.pos) {
        const site = (this.map.bombSites || []).find((s) => s.id === msg.site) || { id: msg.site || 'A', y: 0 };
        this._onBombPlanted(site, msg.pos, msg.actor || msg.fromName || 'RIVAL');
      } else if (msg.action === 'defuse') {
        this.bombMatch.bombState = 'defused';
        this._endBombRound('blue', 'C4 已被拆除');
      }
    }
  }

  _syncNetwork(dt) {
    if (!this.net.connected) return;
    this.net.pruneStalePeers(performance.now());
    this._netSendAccum += dt;
    if (this._netSendAccum >= 0.05) { // 20Hz state broadcast
      this._netSendAccum = 0;
      const isD = this.isPilotingDrone();
      const ent = isD ? this.drone : this.player;
      if (ent) {
        this.net.sendState({
          isDrone: isD,
          team: this.isTeamMode() ? this.playerTeam : 'ffa',
          x: +ent.x.toFixed(2),
          y: +ent.y.toFixed(2),
          z: +ent.z.toFixed(2),
          yaw: +ent.yaw.toFixed(3),
          pitch: +ent.pitch.toFixed(3),
          roll: +(ent.roll || 0).toFixed(3),
          hp: Math.ceil(ent.hp),
          maxHp: ent.maxHp,
          alive: ent.alive,
          weaponId: this.player ? this.player.weaponId : 'ar',
          crouching: !!(this.player && this.player.crouching),
          walkCycle: +(ent.walkCycle || 0).toFixed(2),
          droneLoadout: this.droneLoadout,
          shield: !!(this.drone && this.drone.shieldTimer > 0),
        });
      }
    }

    // Smooth remote peer interpolation
    for (const peer of this.net.peers.values()) {
      if (!peer.state) continue;
      if (!peer.smooth) peer.smooth = { ...peer.state };
      const s = peer.smooth, t = peer.state;
      s.x = damp(s.x, t.x, 15, dt);
      s.y = damp(s.y, t.y, 15, dt);
      s.z = damp(s.z, t.z, 15, dt);
      s.yaw = this._lerpAngle(s.yaw, t.yaw, dt * 15);
      s.pitch = damp(s.pitch, t.pitch, 15, dt);
      s.roll = damp(s.roll || 0, t.roll || 0, 14, dt);
      s.rotorAngle = (s.rotorAngle || 0) + dt * 40;
      s.isDrone = t.isDrone;
      s.team = t.team || 'red';
      s.hp = t.hp;
      s.maxHp = t.maxHp;
      s.alive = t.alive;
      s.weaponId = t.weaponId;
      s.crouching = t.crouching;
      s.walkCycle = t.walkCycle;
      s.droneLoadout = t.droneLoadout || DEFAULT_DRONE_LOADOUT;
      s.shield = t.shield;
      s.hurtFlash = Math.max(0, (s.hurtFlash || 0) - dt);
    }
  }

  // ===== INPUT & UI BINDINGS =====
  requestLock() {
    try {
      const p = this.dom.glCanvas.requestPointerLock && this.dom.glCanvas.requestPointerLock();
      if (p && typeof p.catch === 'function') {
        p.catch(() => { this.pointerLockFailed = true; this._updateControlBadge(); });
      }
    } catch {
      this.pointerLockFailed = true;
      this._updateControlBadge();
    }
  }

  _bindEvents() {
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.dom.glCanvas;
      if (this.pointerLocked) this.pointerLockFailed = false;
      this.lastMouseX = null;
      this.lastMouseY = null;
      this._updateControlBadge();
    });

    document.addEventListener('pointerlockerror', () => {
      this.pointerLockFailed = true;
      this._updateControlBadge();
    });

    window.addEventListener('keydown', (e) => {
      // Don't hijack typing inside multiplayer input boxes!
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
        if (this.state === 'playing' || this.state === 'paused') e.preventDefault();
      }
      this.keys[e.code] = true;

      if (e.code === 'F4' && this.playtestReturnToEditor && (this.state === 'playing' || this.state === 'paused')) {
        e.preventDefault();
        this.returnToEditor();
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.state === 'playing') this.pauseGame();
        else if (this.state === 'paused') this.resumeGame();
        return;
      }
      if (this.state !== 'playing') return;

      if (e.code === 'Space' && this.isBombMode() && this.player && !this.player.alive) {
        this._cycleSpectator();
        return;
      }

      if (e.code === 'KeyV') this.togglePerspective();
      else if (e.code === 'KeyR' && !this.isPilotingDrone()) this._startReload();
      else if (e.code === 'Digit1' && this.isInfantryMode()) this.switchWeapon('ar');
      else if (e.code === 'Digit2' && this.isInfantryMode()) this.switchWeapon('sniper');
      else if (e.code === 'Digit3' && this.isInfantryMode()) this.switchWeapon('smg');
      else if (e.code === 'Digit4' && this.isInfantryMode()) this.switchWeapon('shotgun');
      else if (e.code === 'KeyQ') {
        if (this.isInfantryMode() && !this.isBombMode()) this._toggleKillstreakDrone();
        else if (this.mode === 'drone') this.toggleFlightStyle();
      } else if (e.code === 'KeyE' && this.isPilotingDrone()) this._triggerDroneCore();
      else if (e.code === 'KeyF' && this.isPilotingDrone()) this.toggleFlightStyle();
      else if (e.code === 'KeyM') {
        this.audio.setMuted(!this.audio.muted);
        this.showBanner(this.audio.muted ? '静音已开启' : '音效已恢复', '', '#94a3b8', 1.2);
      } else if (e.code === 'Tab') {
        this.dom.scoreboardModal.classList.remove('hidden');
        this._renderScoreboard();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      if (e.code === 'Tab' && this.state === 'playing') this.dom.scoreboardModal.classList.add('hidden');
    });

    window.addEventListener('mousemove', (e) => {
      if (this.state !== 'playing') return;
      const rect = this.dom.glCanvas.getBoundingClientRect();
      this.mouseNormX = clamp(((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1, -1, 1);

      let dx = 0, dy = 0;
      if (this.pointerLocked) {
        dx = e.movementX || 0;
        dy = e.movementY || 0;
      } else {
        if (this.lastMouseX !== null) {
          dx = e.clientX - this.lastMouseX;
          dy = e.clientY - this.lastMouseY;
        }
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
      if (Math.abs(dx) > 150 || Math.abs(dy) > 150) return;
      const wAdsSens = (!this.isPilotingDrone() && this.player) ? (INFANTRY_WEAPONS[this.player.weaponId]?.adsSens || 0.42) : 1;
      const adsSlow = !this.isPilotingDrone() && this.player ? lerp(1, wAdsSens, this.player.adsAmount) : 1;
      const sens = this.sensitivity * adsSlow;
      this._applyLookDelta(dx * sens, -dy * sens);
    });

    this.dom.glCanvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing') return;
      this.audio.init();
      if (!this.pointerLocked && !this.pointerLockFailed) this.requestLock();
      if (e.button === 0) {
        if (this.isBombMode() && this.player && !this.player.alive) {
          this._cycleSpectator();
          return;
        }
        this.mouse.left = true; this.mouse.justLeft = true;
      } else if (e.button === 2) {
        this.mouse.right = true; this.mouse.justRight = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    this.dom.glCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

    const bind = (el, fn) => el && el.addEventListener('click', fn);
    bind(this.dom.btnStart, () => this.startMatch());
    bind(this.dom.btnResume, () => this.resumeGame());
    bind(this.dom.btnRestart, () => this.playtestReturnToEditor && this.playtestDoc ? this.startPlaytestDoc(this.playtestDoc) : this.startMatch());
    bind(this.dom.btnToMenu, () => this.returnToMenu());
    bind(this.dom.btnPlayAgain, () => this.playtestReturnToEditor && this.playtestDoc ? this.startPlaytestDoc(this.playtestDoc) : this.startMatch());
    bind(this.dom.btnEndMenu, () => this.returnToMenu());
    bind(this.dom.btnTogglePersp, () => this.togglePerspective());
    bind(document.getElementById('btn-return-editor'), () => this.returnToEditor());
    bind(document.getElementById('btn-open-editor'), () => this.mapEditor.open());
    bind(this.dom.btnSwitchModePause, () => {
      const idx = MODE_ORDER.indexOf(this.mode);
      this.mode = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
      this._syncMenuUI();
      this.playtestReturnToEditor && this.playtestDoc ? this.startPlaytestDoc(this.playtestDoc) : this.startMatch();
    });
    bind(this.dom.btnLaunchDrone, () => {
      this.mode = 'drone';
      this._syncMenuUI();
      this.startMatch();
    });

    // Lobby Tabs
    (this.dom.tabBtns || []).forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.tab === 'editor') {
          this.mapEditor.open();
          return;
        }
        this.lobbyTab = b.dataset.tab;
        this._syncLobbyTabs();
      });
    });

    // Mode, Player Count, Team, Map, Perspective, Weapon selectors
    this.dom.modeBtns.forEach((b) => b.addEventListener('click', () => {
      const wasBomb = this.isBombMode();
      this.mode = b.dataset.mode;
      if (this.mode === 'drone' && this.mapId === 'sandstorm') this.loadMap('skyline');
      else if (wasBomb !== this.isBombMode()) this.loadMap(this.mapId);
      if (this.mode === 'bomb') this.playerTeam = 'red'; // default to Attacker so player can plant C4 right away!
      this._syncMenuUI();
    }));
    (this.dom.countBtns || []).forEach((b) => b.addEventListener('click', () => {
      this.playerCount = parseInt(b.dataset.count, 10) || 8;
      this._syncMenuUI();
    }));
    (this.dom.teamBtns || []).forEach((b) => b.addEventListener('click', () => {
      this.playerTeam = b.dataset.team === 'red' ? 'red' : 'blue';
      this._syncMenuUI();
    }));
    this.dom.mapBtns.forEach((b) => b.addEventListener('click', () => {
      this.loadMap(b.dataset.map);
      this._syncMenuUI();
    }));
    this.dom.perspBtns.forEach((b) => b.addEventListener('click', () => {
      this.perspective = b.dataset.persp;
      this._syncMenuUI();
    }));
    this.dom.weaponBtns.forEach((b) => b.addEventListener('click', () => {
      this.weaponId = b.dataset.weapon;
      this._syncMenuUI();
    }));

    // Drone Garage Mod Buttons
    (this.dom.garageOpts || []).forEach((b) => {
      b.addEventListener('click', () => {
        const slot = b.dataset.slot;
        const val = b.dataset.val;
        this.droneLoadout[slot] = val;
        this.droneCfg = computeDroneConfig(this.droneLoadout);
        this._saveDroneLoadout();
        this._syncGarageUI();
        this.audio.init();
        this.audio.playHit(true);
      });
    });

    // Multiplayer UI controls
    const syncProfile = () => {
      this.net.setProfile(this.dom.netName?.value, this.dom.netRoom?.value);
      this.fillBotsOnline = this.dom.netFillBots ? this.dom.netFillBots.checked : true;
    };
    bind(this.dom.btnNetLocal, () => { syncProfile(); this.net.connectLocalChannel(); });
    bind(this.dom.btnNetWs, () => { syncProfile(); this.net.connectWebSocket(this.dom.netWsUrl.value.trim()); });
    bind(this.dom.btnNetDisconnect, () => this.net.disconnect());
    bind(this.dom.btnNetDeploy, () => { syncProfile(); this.startMatch(); });

    bind(this.dom.btnRtcOffer, async () => {
      try {
        syncProfile();
        this.dom.rtcCode.value = '正在生成 P2P 邀请码...';
        const code = await this.net.createWebRTCOffer();
        this.dom.rtcCode.value = code;
      } catch (err) { this._onNetStatus(`创建 P2P 失败: ${err.message}`, true); }
    });
    bind(this.dom.btnRtcJoin, async () => {
      try {
        syncProfile();
        const offer = this.dom.rtcCode.value.trim();
        if (!offer) { this._onNetStatus('请先粘贴房主发来的 P2P 邀请码', true); return; }
        const ans = await this.net.acceptWebRTCOffer(offer);
        this.dom.rtcCode.value = ans;
      } catch (err) { this._onNetStatus(`解析邀请码失败: ${err.message}`, true); }
    });
    bind(this.dom.btnRtcAnswer, async () => {
      try {
        const ans = this.dom.rtcCode.value.trim();
        if (!ans) { this._onNetStatus('请先粘贴好友发回的应答码', true); return; }
        await this.net.completeWebRTCAnswer(ans);
      } catch (err) { this._onNetStatus(`握手失败: ${err.message}`, true); }
    });
    bind(this.dom.btnRtcCopy, () => {
      if (this.dom.rtcCode && this.dom.rtcCode.value) {
        navigator.clipboard?.writeText(this.dom.rtcCode.value).catch(() => {});
        this._onNetStatus('已复制信令码到剪贴板！');
      }
    });

    if (this.dom.sensSlider) {
      this.dom.sensSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        this.sensitivity = val * 0.0005;
        if (this.dom.sensValue) this.dom.sensValue.textContent = val.toFixed(1);
      });
    }
  }

  _syncLobbyTabs() {
    (this.dom.tabBtns || []).forEach((b) => b.classList.toggle('active', b.dataset.tab === this.lobbyTab));
    this.dom.panePlay?.classList.toggle('hidden', this.lobbyTab !== 'play');
    this.dom.paneGarage?.classList.toggle('hidden', this.lobbyTab !== 'garage');
    this.dom.paneMultiplayer?.classList.toggle('hidden', this.lobbyTab !== 'multiplayer');
    this.dom.menuOverlay?.classList.toggle('garage-view', this.lobbyTab === 'garage');
  }

  _syncGarageUI() {
    (this.dom.garageOpts || []).forEach((b) => {
      b.classList.toggle('active', this.droneLoadout[b.dataset.slot] === b.dataset.val);
    });
    const cfg = computeDroneConfig(this.droneLoadout);
    if (this.dom.statArmorVal) {
      this.dom.statArmorVal.textContent = `${cfg.frame.maxHp} HP`;
      this.dom.statArmorBar.style.width = `${cfg.frame.statArmor}%`;
      this.dom.statSpeedVal.textContent = `${cfg.frame.statSpeed}`;
      this.dom.statSpeedBar.style.width = `${cfg.frame.statSpeed}%`;
      this.dom.statFireVal.textContent = `${cfg.primary.statFire}`;
      this.dom.statFireBar.style.width = `${cfg.primary.statFire}%`;
      this.dom.statAgilityVal.textContent = `${cfg.frame.statAgility}`;
      this.dom.statAgilityBar.style.width = `${cfg.frame.statAgility}%`;
    }
  }

  _applyLookDelta(dYaw, dPitch) {
    if (this.isPilotingDrone() && this.drone && this.drone.alive) {
      this.drone.yaw += dYaw;
      this.drone.pitch = clamp(this.drone.pitch + dPitch, -1.22, 1.22);
    } else if (this.player && this.player.alive) {
      this.player.yaw += dYaw;
      this.player.pitch = clamp(this.player.pitch + dPitch, -1.48, 1.48);
    }
  }

  togglePerspective() {
    this.perspective = this.perspective === 'fps' ? 'tps' : 'fps';
    this._syncMenuUI();
    const label = this.isPilotingDrone()
      ? (this.perspective === 'fps' ? 'FPV 第一人称机载视角' : 'TPS 无人机第三人称追尾')
      : (this.perspective === 'fps' ? 'FPS 第一人称视角' : 'TPS 第三人称越肩视角');
    this.showBanner(label, '按 V 随时切换', '#38bdf8', 1.4);
  }

  toggleFlightStyle() {
    this.flightStyle = this.flightStyle === 'stabilized' ? 'acro' : 'stabilized';
    this.showBanner(
      this.flightStyle === 'stabilized' ? '飞控：战术稳定悬停' : '飞控：穿越机竞速漂移 (Acro)',
      '按 F 切换飞控手感',
      '#34d399',
      1.6
    );
  }

  switchWeapon(id) {
    if (!INFANTRY_WEAPONS[id] || !this.player || this.isPilotingDrone()) return;
    this.weaponId = id;
    const w = INFANTRY_WEAPONS[id];
    this.player.weaponId = id;
    this.player.ammo = w.magSize;
    this.player.reloading = false;
    this.player.reloadTimer = 0;
    this.player.boltTimer = 0;
    this.player.boltDuration = 0;
    this.player.boltSoundPlayed = false;
    this.player.recoilOffset = 0;
    this.player.scopeKick = 0;
    this.player.wasScoped = false;
    this.player.maxHp = w.maxHp;
    this.player.hp = Math.min(this.player.hp, w.maxHp);
    this.audio.playReload();
    this.showBanner(`切换武器：${w.name}`, w.className, '#fbbf24', 1.2);
  }

  _toggleKillstreakDrone() {
    if (this.killstreakDroneTimer > 0) {
      this.killstreakDroneTimer = 0;
      this.audio.updateDroneHum(false);
      this.showBanner('返回地面突击视角', '', '#38bdf8', 1.2);
      return;
    }
    if (!this.droneStreakReady || !this.player.alive) return;
    this.droneStreakReady = false;
    this.killstreakDroneTimer = 20.0;
    this._spawnPlayerDrone(false);
    this.drone.y = Math.min(this.player.y + 9, this.map.ceiling - 4);
    this.showBanner(`改装无人机 [${this.droneCfg.frame.name}] 已升空！`, '20 秒支援 · 左键主炮 · 右键副武器 · E 核心模块', '#34d399', 2.8);
  }

  pauseGame() {
    this.state = 'paused';
    this.audio.updateDroneHum(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this._updateOverlayVisibility();
  }

  resumeGame() {
    this.state = 'playing';
    this.lastMouseX = null;
    this.lastMouseY = null;
    this._updateOverlayVisibility();
    this.requestLock();
  }

  returnToMenu() {
    this.state = 'menu';
    this.audio.updateDroneHum(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this._syncMenuUI();
    this._syncLobbyTabs();
    this._updateOverlayVisibility();
  }

  showBanner(text, sub = '', color = '#fbbf24', duration = 2.0) {
    this.banner = { text, sub, color, timer: duration };
  }

  addKillFeed(killer, weaponLabel, victim, isPlayer) {
    this.killFeed.unshift({ killer, weaponLabel, victim, isPlayer, time: 5.5 });
    if (this.killFeed.length > 5) this.killFeed.pop();
    this._updateKillFeedDOM();
  }

  refreshCustomMapsInLobby() {
    const wrap = document.getElementById('custom-map-section');
    const grid = document.getElementById('custom-map-grid');
    if (!wrap || !grid) return;
    const saved = CustomMapStore.list();
    wrap.classList.toggle('hidden', saved.length === 0);
    grid.innerHTML = '';
    for (const doc of saved) {
      const id = `custom:${doc.name}`;
      const card = document.createElement('div');
      card.className = `choice-btn custom-map-card${this.mapId === id ? ' active' : ''}`;
      card.dataset.map = id;
      card.innerHTML = `<div class="choice-title"><span class="paint-swatch" style="background:${doc.config?.skyTop || '#38bdf8'}"></span>${doc.name}</div><div class="choice-desc">自定义 · ${(doc.objects || []).length} 对象</div><div class="custom-map-actions"><span class="cm-edit" title="在编辑器中修改">🛠</span><span class="cm-del" title="删除">✕</span></div>`;
      card.addEventListener('click', (e) => {
        if (e.target.closest('.cm-edit')) {
          this.mapEditor.open(doc, doc.name);
          return;
        }
        if (e.target.closest('.cm-del')) {
          CustomMapStore.remove(doc.name);
          if (this.mapId === id) this.loadMap('sandstorm');
          this.refreshCustomMapsInLobby();
          this._syncMenuUI();
          return;
        }
        this.loadMap(id);
        this.refreshCustomMapsInLobby();
        this._syncMenuUI();
      });
      grid.appendChild(card);
    }
  }

  // ===== MAIN LOOP =====
  _loop(ts) {
    const dt = Math.min((ts - this._lastTs) / 1000, 0.05);
    this._lastTs = ts;
    this.time += dt;

    const { width, height, aspect } = this.renderer.resize();
    if (this.hudCanvas.width !== width || this.hudCanvas.height !== height) {
      this.hudCanvas.width = width;
      this.hudCanvas.height = height;
    }

    if (this.state === 'playing') {
      this._updatePlaying(dt);
    } else if (this.state === 'editor') {
      this.mapEditor.update(dt);
    } else if (this.state === 'menu') {
      if (this.lobbyTab === 'garage') {
        const showcaseCenter = vec3(0, 15.5, 0);
        const angle = this.time * 0.55;
        this.camPos = vec3(Math.sin(angle) * 4.4, 16.7, Math.cos(angle) * 4.4);
        this.camYaw = Math.atan2(showcaseCenter.x - this.camPos.x, -(showcaseCenter.z - this.camPos.z)) + 0.34;
        this.camPitch = -0.22;
        this.camRoll = 0;
        this.currentFov = 58;
      } else {
        const angle = this.time * 0.16;
        const dist = 108;
        const baseY = 44;
        this.camPos = vec3(Math.sin(angle) * dist, baseY + Math.sin(this.time * 0.45) * 4, Math.cos(angle) * dist);
        this.camYaw = angle + Math.PI;
        this.camPitch = -0.34;
        this.camRoll = 0;
        this.currentFov = 72;
      }
    }

    this._renderScene(width, height, aspect);
    this._renderHUD(width, height);

    this.mouse.justLeft = false;
    this.mouse.justRight = false;
    requestAnimationFrame((t) => this._loop(t));
  }

  _updateCustomMapRuntime(dt) {
    const map = this.map;
    if (!map) return;

    // 1. Moving Platforms (oscillate smoothly and carry standing player!)
    const p = this.player;
    if (map.platforms && map.platforms.length) {
      for (const pl of map.platforms) {
        pl.prevX = pl.x; pl.prevY = pl.y; pl.prevZ = pl.z;
        const offset = Math.sin(this.time * pl.moveSpeed) * pl.moveRange;
        pl.x = pl.baseX + (pl.moveAxis === 'x' ? offset : 0);
        pl.y = Math.max(0, pl.baseY + (pl.moveAxis === 'y' ? offset : 0));
        pl.z = pl.baseZ + (pl.moveAxis === 'z' ? offset : 0);
        if (p && p.alive && !this.isPilotingDrone()) {
          const topY = pl.prevY + pl.h;
          if (Math.abs(p.y - topY) <= 0.42 &&
              p.x + 0.45 >= pl.prevX - pl.w * 0.5 && p.x - 0.45 <= pl.prevX + pl.w * 0.5 &&
              p.z + 0.45 >= pl.prevZ - pl.d * 0.5 && p.z - 0.45 <= pl.prevZ + pl.d * 0.5) {
            p.x += pl.x - pl.prevX;
            p.y += pl.y - pl.prevY;
            p.z += pl.z - pl.prevZ;
          }
        }
      }
    }

    // 2. Gates (smooth slide open/close & auto-close timer)
    if (map.gates && map.gates.length) {
      for (const g of map.gates) {
        if (g.openTimer > 0) {
          g.openTimer -= dt;
          if (g.openTimer <= 0) { g.openTimer = 0; g.targetOpen = 0; }
        }
        g.openProgress = damp(g.openProgress, g.targetOpen, 6.5, dt);
        const shift = g.openProgress * g.slideDist;
        g.x = g.baseX + (g.slideAxis === 'x' ? shift : 0);
        g.y = g.baseY + (g.slideAxis === 'y' ? shift : 0);
        g.z = g.baseZ + (g.slideAxis === 'z' ? shift : 0);
      }
    }

    if (this.parkourRunning) this.parkourTimer += dt;
    if (!p || !p.alive || this.isPilotingDrone()) return;

    const inBox = (b) => (
      p.x + 0.35 >= b.minX && p.x - 0.35 <= b.maxX &&
      p.y + 1.6 >= b.minY && p.y <= b.maxY &&
      p.z + 0.35 >= b.minZ && p.z - 0.35 <= b.maxZ
    );

    // 3. Death Zones (instant respawn at active checkpoint or spawn!)
    if (map.deathZones && map.deathZones.length) {
      for (const dz of map.deathZones) {
        if (inBox(dz)) {
          this.damageFlash = 0.8;
          this.audio.playDeath?.();
          if (this.activeCheckpoint) {
            p.x = this.activeCheckpoint.x;
            p.y = this.activeCheckpoint.y;
            p.z = this.activeCheckpoint.z;
            p.vx = 0; p.vy = 0; p.vz = 0;
            p.hp = p.maxHp;
            this.showBanner('⚠ 坠入死亡区', '已瞬间传送回检查点', '#ef4444', 1.5);
          } else {
            this.deaths++;
            this._spawnPlayer();
            this.showBanner('⚠ 坠入死亡区', '已重新复活', '#ef4444', 1.5);
          }
          return;
        }
      }
    }

    // 4. Score Zones
    if (map.scoreZones && map.scoreZones.length) {
      let insideScore = null;
      for (const sz of map.scoreZones) {
        if (inBox(sz)) { insideScore = sz; break; }
      }
      if (insideScore) {
        this.scoreZoneAccum += dt;
        if (this.scoreZoneAccum >= 0.5) {
          this.scoreZoneAccum -= 0.5;
          const pts = Math.max(5, Math.round((insideScore.scoreRate || 25) * 0.5));
          this.score += pts;
          this.floatingTexts.push({ x: p.x, y: p.y + 2.2, z: p.z, text: `+${pts} 得分区`, color: '#4ade80', life: 0.75, maxLife: 0.75, scale: 1.0 });
        }
      } else {
        this.scoreZoneAccum = 0;
      }
    }

    // 5. Checkpoints
    if (map.checkpoints && map.checkpoints.length) {
      for (const cp of map.checkpoints) {
        if (inBox(cp)) {
          const same = this.activeCheckpoint && this.activeCheckpoint.id === cp.id;
          if (!same) {
            this.activeCheckpoint = { id: cp.id, x: cp.x, y: cp.y + 0.35, z: cp.z };
            this.audio.playHit(true);
            this.showBanner('✓ 检查点已激活', '坠落死亡后将在此处复活', '#10b981', 1.8);
          }
        }
      }
    }

    // 6. Triggers + VoxelScript Rules
    if (map.triggers && map.triggers.length) {
      for (const tr of map.triggers) {
        if (tr.cooldown > 0) tr.cooldown = Math.max(0, tr.cooldown - dt);
        if (tr.cooldown <= 0 && inBox(tr)) {
          tr.cooldown = 1.6;
          // Execute matching VoxelScript onEnter(tag) rules if any; else execute built-in trigger action
          const rules = (map.scriptRules || []).filter((r) => r.event === 'enter' && r.tag === tr.tag);
          if (rules.length) {
            for (const rule of rules) {
              for (const act of rule.actions) this._executeMapAction(act, tr);
            }
          } else {
            this._executeMapAction({
              type: tr.action, targetTag: tr.targetTag, duration: tr.duration,
              text: tr.message, x: tr.tx, y: tr.ty, z: tr.tz, amount: tr.scoreAmt, vy: tr.boostY, fwd: 6,
            }, tr);
            if (tr.message && tr.action !== 'message' && tr.action !== 'finish_timer') {
              this.showBanner(tr.message, '', '#a855f7', 2.0);
            }
          }
        }
      }
    }
  }

  _executeMapAction(act, trig) {
    const p = this.player;
    const map = this.map;
    if (!act || !map) return;
    if (act.type === 'open_gate') {
      for (const g of map.gates || []) {
        if (g.tag === act.targetTag) { g.targetOpen = 1; g.openTimer = act.duration || 6; }
      }
      this.audio.playReload();
    } else if (act.type === 'close_gate') {
      for (const g of map.gates || []) {
        if (g.tag === act.targetTag) { g.targetOpen = 0; g.openTimer = 0; }
      }
    } else if (act.type === 'toggle_gate') {
      for (const g of map.gates || []) {
        if (g.tag === act.targetTag) { g.targetOpen = g.targetOpen > 0.5 ? 0 : 1; g.openTimer = 0; }
      }
      this.audio.playReload();
    } else if (act.type === 'teleport' && p) {
      p.x = act.x || 0; p.y = act.y || 2; p.z = act.z || 0;
      p.vx = 0; p.vy = 0; p.vz = 0;
      this.audio.playJumpPad?.();
    } else if (act.type === 'boost' && p) {
      const fwd = forwardFromYawPitch(p.yaw, 0);
      p.vy = act.vy || 18;
      p.vx += fwd.x * (act.fwd || 8);
      p.vz += fwd.z * (act.fwd || 8);
      p.onGround = false;
      this.audio.playJumpPad?.();
    } else if (act.type === 'add_score') {
      const amt = act.amount || 100;
      this.score += amt;
      this.audio.playHit(true);
    } else if (act.type === 'heal' && p) {
      p.hp = p.maxHp;
      this.audio.playHit(true);
    } else if (act.type === 'checkpoint' && trig) {
      this.activeCheckpoint = { id: trig.id, x: trig.x, y: trig.y + 0.35, z: trig.z };
      this.audio.playHit(true);
    } else if (act.type === 'start_timer') {
      this.parkourRunning = true;
      this.parkourTimer = 0;
      this.audio.playHit(true);
    } else if (act.type === 'finish_timer') {
      if (this.parkourRunning) {
        this.parkourRunning = false;
        const sec = this.parkourTimer;
        const isBest = this.parkourBest === null || sec < this.parkourBest;
        if (isBest) this.parkourBest = sec;
        this.audio.playKill?.(true);
        this.showBanner(`🏁 通关用时 ${sec.toFixed(2)}s！`, isBest ? '★ 刷新个人最佳纪录！' : `个人最佳：${this.parkourBest.toFixed(2)}s`, '#fbbf24', 3.6);
      } else if (act.text) {
        this.showBanner(act.text, '', '#fbbf24', 2.4);
      }
    } else if (act.type === 'message' && act.text) {
      this.showBanner(act.text, '', '#38bdf8', 2.2);
    }
  }

  _updatePlaying(dt) {
    // Mode-specific win / timer checks
    if (this.mode === 'bomb') {
      this._updateBombMode(dt);
      if (this.state !== 'playing') return;
    } else {
      this.matchTime -= dt;
      let shouldEnd = this.matchTime <= 0;
      if (this.mode === 'tdm') {
        if (this.teamScores.blue >= this.teamKillLimit || this.teamScores.red >= this.teamKillLimit) shouldEnd = true;
      } else if (this.mode === 'ffa') {
        if (this.kills >= this.ffaKillLimit || this.bots.some((b) => b.kills >= this.ffaKillLimit)) shouldEnd = true;
      } else if (this.mode === 'drone') {
        if (this.score >= SCORE_LIMIT) shouldEnd = true;
      }
      if (shouldEnd) {
        this.matchTime = Math.max(0, this.matchTime);
        this._finishMatch();
        return;
      }
    }

    const keyTurn = 2.2 * dt;
    if (this.keys['ArrowLeft']) this._applyLookDelta(-keyTurn, 0);
    if (this.keys['ArrowRight']) this._applyLookDelta(keyTurn, 0);
    if (this.keys['ArrowUp']) this._applyLookDelta(0, keyTurn * 0.75);
    if (this.keys['ArrowDown']) this._applyLookDelta(0, -keyTurn * 0.75);
    if (!this.pointerLocked && Math.abs(this.mouseNormX) > 0.84) {
      const edge = (Math.abs(this.mouseNormX) - 0.84) / 0.16;
      this._applyLookDelta(Math.sign(this.mouseNormX) * edge * 2.1 * dt, 0);
    }

    this.hitmarker.timer = Math.max(0, this.hitmarker.timer - dt);
    this.screenShake = Math.max(0, this.screenShake - dt * 6);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.6);
    this.empFlash = Math.max(0, this.empFlash - dt * 1.8);
    this.killFlash = Math.max(0, this.killFlash - dt * 3.4);
    this.critFlash = Math.max(0, this.critFlash - dt * 4.2);
    this.fovPunch = damp(this.fovPunch, 0, 14, dt);
    this.banner.timer = Math.max(0, this.banner.timer - dt);
    this.crosshairSpread = damp(this.crosshairSpread, 0, 12, dt);

    if (this.killstreakDroneTimer > 0) {
      this.killstreakDroneTimer -= dt;
      if (this.killstreakDroneTimer <= 0) {
        this.killstreakDroneTimer = 0;
        this.audio.updateDroneHum(false);
        this.showBanner('战术无人机电量耗尽', '已切换回地面突击视角', '#38bdf8', 1.8);
      }
    }

    for (const r of this.map.boostRings) {
      if (r.cooldown > 0) r.cooldown = Math.max(0, r.cooldown - dt);
    }

    if (this.isPilotingDrone()) this._updatePlayerDrone(dt);
    else { this.audio.updateDroneHum(false); this._updatePlayerInfantry(dt); }

    this._updateCustomMapRuntime(dt);

    if (this.isInfantryMode()) this._updateBots(dt);
    else this._updateEnemyDrones(dt);

    this._syncNetwork(dt);
    this._updateMissiles(dt);
    this._updateEffects(dt);
    this._updateCamera(dt);
    this._updateDOMHUD();
  }

  // ===== INFANTRY PHYSICS =====
  _updatePlayerInfantry(dt) {
    const p = this.player;
    if (!p.alive) {
      if (!this.isBombMode()) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) this._spawnPlayer();
      }
      return;
    }

    const w = INFANTRY_WEAPONS[p.weaponId];
    p.invuln = Math.max(0, p.invuln - dt);
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    p.slideCooldown = Math.max(0, p.slideCooldown - dt);
    p.muzzleFlash = Math.max(0, p.muzzleFlash - dt * 14);
    p.recoilKick = damp(p.recoilKick, 0, 14, dt);
    p.recoilOffset = damp(p.recoilOffset || 0, 0, w.scope ? 9.5 : 14, dt);
    p.scopeKick = damp(p.scopeKick || 0, 0, 13, dt);

    // Bolt-action cycling for sniper (brief stay-in-scope to confirm hit, then unscope & rack bolt!)
    if (p.boltTimer > 0) {
      p.boltTimer = Math.max(0, p.boltTimer - dt);
      const elapsed = p.boltDuration - p.boltTimer;
      if (!p.boltSoundPlayed && elapsed >= 0.20) {
        p.boltSoundPlayed = true;
        if (w.boltAction && p.ammo > 0) this.audio.playSniperBolt();
      }
    }

    if (p.reloading) {
      p.reloadTimer -= dt;
      if (p.reloadTimer <= 0) { p.reloading = false; p.ammo = w.magSize; }
    }

    const isFrozen = this.isBombMode() && this.bombMatch && this.bombMatch.phase === 'freeze';
    if (isFrozen) {
      p.vx = 0; p.vz = 0; p.vy -= 27.5 * dt;
      this._moveInfantryEntity(p, 0.42, 1.85, dt);
      return;
    }

    // Auto-unscope briefly during bolt pull (after 0.14s hit-confirm window) for authentic bolt-action rhythm
    const inBoltPull = w.boltAction && p.boltTimer > 0.12 && p.boltTimer < p.boltDuration - 0.14;
    const wantsAds = (this.mouse.right || this.keys['KeyX']) && !p.reloading && !inBoltPull;
    p.adsAmount = damp(p.adsAmount, wantsAds ? 1 : 0, w.adsSpeed || 14, dt);
    if (w.scope) {
      const nowScoped = p.adsAmount > 0.65;
      if (nowScoped !== !!p.wasScoped) {
        p.wasScoped = nowScoped;
        if (!inBoltPull) this.audio.playScopeToggle(nowScoped);
      }
    }

    const fwd = { x: Math.sin(p.yaw), z: -Math.cos(p.yaw) };
    const right = { x: Math.cos(p.yaw), z: Math.sin(p.yaw) };
    let moveX = 0, moveZ = 0;
    if (this.keys['KeyW']) { moveX += fwd.x; moveZ += fwd.z; }
    if (this.keys['KeyS']) { moveX -= fwd.x; moveZ -= fwd.z; }
    if (this.keys['KeyD']) { moveX += right.x; moveZ += right.z; }
    if (this.keys['KeyA']) { moveX -= right.x; moveZ -= right.z; }
    const mLen = Math.hypot(moveX, moveZ);
    if (mLen > 0.01) { moveX /= mLen; moveZ /= mLen; }

    const wantsCrouch = !!(this.keys['ShiftLeft'] || this.keys['ShiftRight'] || this.keys['KeyC']);
    const horizSpeed = Math.hypot(p.vx, p.vz);

    if (wantsCrouch && p.onGround && !p.sliding && p.slideCooldown <= 0 && horizSpeed > 6.0) {
      p.sliding = true; p.slideTimer = 0.52; p.slideCooldown = 0.78;
      const dirX = mLen > 0.01 ? moveX : p.vx / horizSpeed;
      const dirZ = mLen > 0.01 ? moveZ : p.vz / horizSpeed;
      const boost = Math.min(horizSpeed + 5.4, 17.5);
      p.vx = dirX * boost; p.vz = dirZ * boost;
      this.audio.playSlide();
    }

    if (p.sliding) {
      p.slideTimer -= dt;
      if (p.slideTimer <= 0 || !wantsCrouch || !p.onGround) p.sliding = false;
    }
    p.crouching = wantsCrouch;

    // Human-scale tactical speed: AR 9.2 m/s, Sniper 9.6 m/s, SMG 10.5 m/s (~42-56s across twisting 400m maps)
    const baseMaxSpeed = 9.2 * w.speedMult * lerp(1, 0.65, p.adsAmount);
    if (p.sliding) {
      const drag = Math.exp(-2.1 * dt); p.vx *= drag; p.vz *= drag;
    } else if (p.onGround) {
      const targetSpeed = p.crouching ? baseMaxSpeed * 0.62 : baseMaxSpeed;
      const tx = moveX * targetSpeed, tz = moveZ * targetSpeed;
      if (horizSpeed > targetSpeed && mLen > 0.01) {
        p.vx = damp(p.vx, tx, 4.8, dt); p.vz = damp(p.vz, tz, 4.8, dt);
      } else {
        const f = clamp(58 * dt * 0.22, 0, 1);
        p.vx = lerp(p.vx, tx, f); p.vz = lerp(p.vz, tz, f);
      }
    } else {
      p.vx += moveX * 16 * dt; p.vz += moveZ * 16 * dt;
      const airSpd = Math.hypot(p.vx, p.vz);
      const cap = Math.max(baseMaxSpeed * 1.45, 16.5);
      if (airSpd > cap) { p.vx = (p.vx / airSpd) * cap; p.vz = (p.vz / airSpd) * cap; }
    }

    if (this.keys['Space'] && p.onGround) {
      p.vy = 10.6; p.onGround = false;
      if (p.sliding) { p.vx *= 1.06; p.vz *= 1.06; p.sliding = false; }
    }
    p.vy -= 27.5 * dt;

    this._moveInfantryEntity(p, 0.42, p.crouching ? 1.25 : 1.85, dt);

    for (const pad of this.map.jumpPads) {
      if (Math.abs(p.x - pad.x) < 2.0 && Math.abs(p.z - pad.z) < 2.0 && Math.abs(p.y - pad.y) < 1.0) {
        p.vy = pad.power; p.onGround = false; this.audio.playSlide();
      }
    }

    p.eyeHeight = damp(p.eyeHeight, p.sliding ? 0.92 : (p.crouching ? 1.15 : 1.65), 16, dt);
    const spd = Math.hypot(p.vx, p.vz);
    if (p.onGround && spd > 0.6 && !p.sliding) p.walkCycle += dt * spd * 1.15;

    const isPlantingOrDefusing = this.isBombMode() && this.bombMatch && this.bombMatch.actionType;
    const wantsFire = !isPlantingOrDefusing && (w.auto ? (this.mouse.left || this.keys['KeyG']) : (this.mouse.justLeft || this.keys['KeyG']));
    if (wantsFire && p.fireCooldown <= 0 && !p.reloading) {
      if (p.ammo > 0) this._fireInfantryWeapon();
      else this._startReload();
    }
  }

  _moveInfantryEntity(ent, radius, height, dt) {
    const stepHeight = 0.62;
    const nextX = ent.x + ent.vx * dt;
    const nextZ = ent.z + ent.vz * dt;
    const boxes = this._queryGridBoxes(
      Math.min(ent.x, nextX) - radius - 0.1,
      Math.max(ent.x, nextX) + radius + 0.1,
      Math.min(ent.z, nextZ) - radius - 0.1,
      Math.max(ent.z, nextZ) + radius + 0.1
    );

    let blockedX = false;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b.collidable) continue;
      if (nextX + radius > b.minX && nextX - radius < b.maxX && ent.z + radius > b.minZ && ent.z - radius < b.maxZ && ent.y + height > b.minY + 0.02 && ent.y < b.maxY - 0.02) {
        if (b.maxY - ent.y <= stepHeight && ent.vy <= 1.5) ent.y = b.maxY;
        else { blockedX = true; break; }
      }
    }
    if (!blockedX) ent.x = nextX; else ent.vx = 0;

    let blockedZ = false;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b.collidable) continue;
      if (ent.x + radius > b.minX && ent.x - radius < b.maxX && nextZ + radius > b.minZ && nextZ - radius < b.maxZ && ent.y + height > b.minY + 0.02 && ent.y < b.maxY - 0.02) {
        if (b.maxY - ent.y <= stepHeight && ent.vy <= 1.5) ent.y = b.maxY;
        else { blockedZ = true; break; }
      }
    }
    if (!blockedZ) ent.z = nextZ; else ent.vz = 0;

    const nextY = ent.y + ent.vy * dt;
    ent.onGround = false;
    let resolvedY = nextY;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b.collidable) continue;
      if (ent.x + radius > b.minX && ent.x - radius < b.maxX && ent.z + radius > b.minZ && ent.z - radius < b.maxZ) {
        if (ent.vy <= 0 && ent.y >= b.maxY - 0.35 && nextY <= b.maxY && b.maxY >= resolvedY) {
          resolvedY = b.maxY; ent.vy = 0; ent.onGround = true;
        } else if (ent.vy > 0 && ent.y + height <= b.minY + 0.25 && nextY + height >= b.minY) {
          resolvedY = b.minY - height; ent.vy = 0;
        }
      }
    }
    ent.y = resolvedY;
    if (ent.y < 0) { ent.y = 0; ent.vy = 0; ent.onGround = true; }
    // Align fallback clamp right to the physical perimeter retaining walls (±200m)
    const lim = (this.map.playHalf || this.map.halfSize) - 0.55;
    ent.x = clamp(ent.x, -lim, lim); ent.z = clamp(ent.z, -lim, lim);
    return { blockedX, blockedZ };
  }

  _startReload() {
    const p = this.player;
    if (!p || !p.alive || p.reloading) return;
    const w = INFANTRY_WEAPONS[p.weaponId];
    if (p.ammo >= w.magSize) return;
    p.reloading = true; p.reloadTimer = w.reloadTime;
    this.audio.playReload();
  }

  _fireInfantryWeapon() {
    const p = this.player;
    const w = INFANTRY_WEAPONS[p.weaponId];
    p.ammo--;
    p.fireCooldown = w.fireRate;
    p.muzzleFlash = 1.0;
    p.recoilKick = Math.min(p.recoilKick + (w.id === 'sniper' ? 0.95 : 0.35), 1.0);

    if (w.scope) {
      // Sniper spring recoil: strong visual punch that smoothly recovers back to aim line
      p.recoilOffset = Math.min((p.recoilOffset || 0) + w.recoil * 1.15, 0.085);
      p.pitch = clamp(p.pitch + 0.008, -1.48, 1.48);
      p.scopeKick = 1.0;
      this.fovPunch = 3.2;
      this.screenShake = Math.min(this.screenShake + 0.30, 0.38);
      if (w.boltAction && p.ammo > 0) {
        p.boltDuration = w.fireRate * 0.90;
        p.boltTimer = p.boltDuration;
        p.boltSoundPlayed = false;
      }
    } else {
      p.recoilOffset = Math.min((p.recoilOffset || 0) + w.recoil * 0.45, 0.05);
      p.pitch = clamp(p.pitch + w.recoil * lerp(0.75, 0.38, p.adsAmount), -1.48, 1.48);
      this.screenShake = Math.min(this.screenShake + w.recoil * 5.2, 0.32);
    }

    this.crosshairSpread = Math.min(this.crosshairSpread + (w.id === 'sniper' ? 24 : 14), 38);
    this.shotsFired++;
    this.audio.playShot(w.id, w.id === 'sniper' ? 0.32 : 0.26);

    if (w.jumpImpulse && !p.onGround && p.pitch < -0.5) {
      const fwd = forwardFromYawPitch(p.yaw, p.pitch);
      p.vx -= fwd.x * w.jumpImpulse; p.vy -= fwd.y * w.jumpImpulse * 1.4; p.vz -= fwd.z * w.jumpImpulse;
    }

    const rayOrigin = vec3(this.camPos.x, this.camPos.y, this.camPos.z);
    const baseDir = forwardFromYawPitch(p.yaw, p.pitch);
    const right = rightFromYaw(p.yaw);
    const muzzle = this.perspective === 'fps'
      ? v3Add(v3Add(rayOrigin, v3Scale(baseDir, 0.78)), v3Add(v3Scale(right, lerp(0.24, 0.0, p.adsAmount)), vec3(0, -0.14, 0)))
      : v3Add(vec3(p.x, p.y + p.eyeHeight - 0.22, p.z), v3Add(v3Scale(baseDir, 0.8), v3Scale(right, 0.32)));

    // Sniper quick-scope precision: laser-accurate once ADS > 0.55!
    let spread;
    if (w.scope && p.adsAmount > 0.55) {
      spread = w.adsSpread + (p.onGround ? 0 : 0.0028);
    } else {
      spread = lerp(w.spread, w.adsSpread, p.adsAmount) + (p.onGround ? 0 : 0.011);
    }

    let anyHit = false, anyHeadshot = false, anyKill = false;

    for (let pel = 0; pel < w.pellets; pel++) {
      const dir = v3Norm({
        x: baseDir.x + (Math.random() - 0.5) * spread * 2,
        y: baseDir.y + (Math.random() - 0.5) * spread * 2,
        z: baseDir.z + (Math.random() - 0.5) * spread * 2,
      });

      const wallDist = this._raycastWorld(rayOrigin, dir, w.range);
      let bestDist = wallDist;
      let hitBot = null;
      let hitPeer = null;
      let isHead = false;

      // Hit Hostile AI Bots only (no friendly fire!)
      for (const bot of this.bots) {
        if (!bot.alive || !this._areHostile(p, bot)) continue;
        const th = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.34, maxX: bot.x + 0.34, minY: bot.y + 1.38, maxY: bot.y + 1.98, minZ: bot.z - 0.34, maxZ: bot.z + 0.34 }, bestDist);
        if (th !== null && th < bestDist) { bestDist = th; hitBot = bot; hitPeer = null; isHead = true; }
        const tb = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.45, maxX: bot.x + 0.45, minY: bot.y, maxY: bot.y + 1.4, minZ: bot.z - 0.45, maxZ: bot.z + 0.45 }, bestDist);
        if (tb !== null && tb < bestDist) { bestDist = tb; hitBot = bot; hitPeer = null; isHead = false; }
      }

      // Hit Hostile Remote Online Players
      for (const peer of this.net.peers.values()) {
        const s = peer.smooth;
        if (!s || !s.alive || !this._areHostile(p, s)) continue;
        if (s.isDrone) {
          const td = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 1.1, maxX: s.x + 1.1, minY: s.y - 0.9, maxY: s.y + 0.9, minZ: s.z - 1.1, maxZ: s.z + 1.1 }, bestDist);
          if (td !== null && td < bestDist) { bestDist = td; hitPeer = peer; hitBot = null; isHead = false; }
        } else {
          const th = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 0.36, maxX: s.x + 0.36, minY: s.y + 1.38, maxY: s.y + 1.98, minZ: s.z - 0.36, maxZ: s.z + 0.36 }, bestDist);
          if (th !== null && th < bestDist) { bestDist = th; hitPeer = peer; hitBot = null; isHead = true; }
          const tb = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 0.48, maxX: s.x + 0.48, minY: s.y, maxY: s.y + 1.4, minZ: s.z - 0.48, maxZ: s.z + 0.48 }, bestDist);
          if (tb !== null && tb < bestDist) { bestDist = tb; hitPeer = peer; hitBot = null; isHead = false; }
        }
      }

      const endPt = v3Add(rayOrigin, v3Scale(dir, bestDist));
      const tracerCol = w.id === 'sniper' ? [1.0, 0.96, 0.78] : [1.0, 0.85, 0.40];
      if (w.id === 'sniper') {
        // 2-layer supersonic vapor trail: bright hot white core + lingering ionized gold/smoke trail
        this.tracers.push({
          x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z,
          color: [1.0, 1.0, 0.96], thickness: 0.036, life: 0.22, maxLife: 0.22,
        });
        this.tracers.push({
          x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z,
          color: [1.0, 0.84, 0.46], thickness: 0.088, life: 0.46, maxLife: 0.46,
        });
      } else {
        this.tracers.push({
          x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z,
          color: tracerCol, thickness: 0.028, life: 0.11, maxLife: 0.11,
        });
      }
      if (pel === 0 && this.net.connected) {
        this.net.send({ type: 'shoot', x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: tracerCol, thickness: w.id === 'sniper' ? 0.065 : 0.03 });
      }

      if (hitBot) {
        anyHit = true; if (isHead) anyHeadshot = true;
        const dmg = Math.round(w.damage * (isHead ? w.headMult : 1));
        // Physical hit knockback impulse (stronger on sniper & shotgun!)
        const knock = w.id === 'sniper' ? 7.5 : (w.id === 'shotgun' ? 3.2 : 1.6);
        hitBot.vx += dir.x * knock; hitBot.vz += dir.z * knock;
        const killed = this._damageBot(hitBot, dmg, isHead, w.short, true, null);
        if (killed) anyKill = true;
        const teamCol = hitBot.team === 'blue' ? [0.22, 0.80, 1.0] : [1.0, 0.34, 0.22];
        this._spawnImpactVFX(endPt, dir, killed ? 'kill' : (isHead ? 'head' : 'body'), teamCol, w.id === 'sniper');
      } else if (hitPeer) {
        anyHit = true; if (isHead) anyHeadshot = true;
        const dmg = Math.round(w.damage * (isHead ? w.headMult : 1));
        const killed = this._damageRemotePeer(hitPeer, dmg, isHead, w.short, p);
        if (killed) anyKill = true;
        this._spawnImpactVFX(endPt, dir, killed ? 'kill' : (isHead ? 'head' : 'body'), [0.25, 0.95, 0.65], w.id === 'sniper');
      } else if (wallDist < w.range) {
        this._spawnImpactVFX(endPt, dir, 'wall', [0.95, 0.88, 0.72], w.id === 'sniper');
      }
    }

    if (anyHit) {
      this.shotsHit++;
      const dur = anyKill ? 0.34 : (anyHeadshot ? 0.28 : 0.22);
      this.hitmarker = { timer: dur, maxTimer: dur, headshot: anyHeadshot, kill: anyKill };
      if (anyHeadshot) this.critFlash = Math.min(1.0, this.critFlash + 0.65);
      if (anyKill) {
        this.killFlash = 0.85;
        this.fovPunch -= 2.2;
        this.audio.playKill(anyHeadshot);
      } else {
        this.audio.playHit(anyHeadshot);
      }
    }
    if (p.ammo <= 0) this._startReload();
  }

  _damageRemotePeer(peer, dmg, isHead, weaponLabel, attackerPos) {
    const s = peer.smooth;
    if (!s || !s.alive) return false;
    s.hurtFlash = 0.22;
    const lethal = s.hp - dmg <= 0;
    this.floatingTexts.push({
      x: s.x, y: s.y + (s.isDrone ? 1.3 : 2.1), z: s.z,
      vy: isHead || lethal ? 2.5 : 1.7,
      scale: lethal ? 1.4 : (isHead ? 1.3 : 1.0),
      text: lethal ? `☠ -${dmg}` : (isHead ? `💥 -${dmg}` : `-${dmg}`),
      color: lethal ? '#f87171' : (isHead ? '#fbbf24' : '#34d399'),
      life: lethal || isHead ? 0.95 : 0.75,
      maxLife: lethal || isHead ? 0.95 : 0.75,
    });
    this.net.send({
      type: 'hit',
      targetId: peer.id,
      team: this.isTeamMode() ? this.playerTeam : 'ffa',
      dmg,
      headshot: isHead,
      weaponLabel,
      attackerPos: { x: attackerPos.x, y: attackerPos.y, z: attackerPos.z },
    });
    if (lethal) {
      peer.deaths = (peer.deaths || 0) + 1;
      this._onPlayerKill(peer.name, weaponLabel, isHead ? 180 : 140, isHead);
      return true;
    }
    return false;
  }

  _damageBot(bot, dmg, isHead, weaponLabel, byPlayer, attackerBot = null) {
    if (!bot.alive) return false;
    bot.hp -= dmg;
    bot.hurtFlash = 0.22;
    const lethal = bot.hp <= 0;
    if (byPlayer) {
      this.floatingTexts.push({
        x: bot.x + (Math.random() - 0.5) * 0.4, y: bot.y + (isHead ? 2.15 : 1.55), z: bot.z,
        vy: isHead || lethal ? 2.6 : 1.7,
        scale: lethal ? 1.45 : (isHead ? 1.32 : 1.0),
        text: lethal ? `☠ -${dmg}` : (isHead ? `💥 -${dmg}` : `-${dmg}`),
        color: lethal ? '#f87171' : (isHead ? '#fbbf24' : '#f8fafc'),
        life: lethal || isHead ? 0.95 : 0.75,
        maxLife: lethal || isHead ? 0.95 : 0.75,
      });
    }
    if (lethal) {
      bot.alive = false;
      bot.respawnTimer = this.isBombMode() ? 9999 : (this.mode === 'ffa' ? 2.2 : 3.0);
      bot.deaths++;
      const expCol = bot.team === 'blue' ? [0.22, 0.72, 1.0] : [0.95, 0.35, 0.22];
      this._spawnExplosion(vec3(bot.x, bot.y + 1.0, bot.z), expCol, 22, 1.05);

      if (this.isBombMode() && this.bombMatch && this.bombMatch.carrierId === bot.id) {
        this._dropC4(bot);
      }

      if (byPlayer) {
        this._onPlayerKill(bot.name, weaponLabel, isHead ? 150 : 100, isHead);
      } else if (attackerBot) {
        attackerBot.kills++;
        attackerBot.score = (attackerBot.score || 0) + 100;
        if (this.mode === 'tdm') {
          if (attackerBot.team === 'blue') this.teamScores.blue++;
          else if (attackerBot.team === 'red') this.teamScores.red++;
        }
        this.addKillFeed(attackerBot.name, weaponLabel, bot.name, false);
      }
      return true;
    }
    return false;
  }

  _onPlayerKill(victimName, weaponLabel, pts, isHead = false) {
    this.kills++; this.streak++;
    if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    if (isHead) this.headshots++;
    const bonus = this.streak >= 3 ? 50 : 0;
    this.score += pts + bonus;
    if (this.mode === 'tdm') {
      if (this.playerTeam === 'blue') this.teamScores.blue++;
      else this.teamScores.red++;
    }
    this.addKillFeed('YOU', isHead ? `${weaponLabel} ⌖` : weaponLabel, victimName, true);

    if ((this.mode === 'tdm' || this.mode === 'ffa') && this.streak > 0 && this.streak % 3 === 0 && this.killstreakDroneTimer <= 0) {
      this.droneStreakReady = true;
      this.showBanner('连杀奖励：改装无人机就绪！', '按 Q 键升空召唤 FPV 武装无人机', '#34d399', 3.0);
    } else if (this.streak === 2) this.showBanner('DOUBLE KILL · 双杀!', `+${pts}`, '#fbbf24', 1.6);
    else if (this.streak === 3) this.showBanner('TRIPLE KILL · 三连杀!', `+${pts + bonus}`, '#f97316', 1.8);
    else if (this.streak >= 4) this.showBanner(`UNSTOPPABLE · ${this.streak} 连杀!`, `+${pts + bonus}`, '#ef4444', 1.9);
    else if (isHead) this.showBanner('HEADSHOT · 精准爆头!', `+${pts}`, '#fbbf24', 1.2);
  }

  // ===== MODDED FPV DRONE PHYSICS & COMBAT =====
  _updatePlayerDrone(dt) {
    const d = this.drone;
    const cfg = this.droneCfg;

    if (!d.alive) {
      this.audio.updateDroneHum(false);
      d.respawnTimer -= dt;
      if (d.respawnTimer <= 0) this._spawnPlayerDrone(true);
      return;
    }

    d.invuln = Math.max(0, d.invuln - dt);
    d.cannonCooldown = Math.max(0, d.cannonCooldown - dt);
    d.coreCooldown = Math.max(0, d.coreCooldown - dt);
    d.overdriveTimer = Math.max(0, d.overdriveTimer - dt);
    d.shieldTimer = Math.max(0, d.shieldTimer - dt);
    d.muzzleFlash = Math.max(0, d.muzzleFlash - dt * 16);
    d.rotorAngle += dt * (d.overdriveTimer > 0 ? 64 : 42);

    if (d.missiles < cfg.ordnance.maxAmmo) {
      d.missileRechargeTimer += dt;
      if (d.missileRechargeTimer >= cfg.ordnance.recharge) {
        d.missileRechargeTimer = 0;
        d.missiles++;
      }
    }

    const coolRate = (d.overheated ? 38 : 50) * (d.overdriveTimer > 0 ? 1.5 : 1);
    d.heat = Math.max(0, d.heat - dt * coolRate);
    if (d.overheated && d.heat < 25) d.overheated = false;

    const fwd3D = forwardFromYawPitch(d.yaw, d.pitch);
    const fwdFlat = { x: Math.sin(d.yaw), y: 0, z: -Math.cos(d.yaw) };
    const right = rightFromYaw(d.yaw);

    let thrustX = 0, thrustY = 0, thrustZ = 0, strafeInput = 0, forwardInput = 0;
    if (this.keys['KeyW']) { forwardInput += 1; thrustX += fwd3D.x; thrustY += fwd3D.y; thrustZ += fwd3D.z; }
    if (this.keys['KeyS']) { forwardInput -= 1; thrustX -= fwdFlat.x; thrustZ -= fwdFlat.z; }
    if (this.keys['KeyD']) { strafeInput += 1; thrustX += right.x; thrustZ += right.z; }
    if (this.keys['KeyA']) { strafeInput -= 1; thrustX -= right.x; thrustZ -= right.z; }
    if (this.keys['Space']) thrustY += 1.05;
    if (this.keys['KeyC'] || this.keys['ControlLeft']) thrustY -= 1.05;

    const tLen = Math.hypot(thrustX, thrustY, thrustZ);
    if (tLen > 0.01) { thrustX /= tLen; thrustY /= tLen; thrustZ /= tLen; }

    const od = d.overdriveTimer > 0;
    const wantsBoost = (od || !!(this.keys['ShiftLeft'] || this.keys['ShiftRight'])) && (od || d.boost > 5) && tLen > 0.05;
    if (wantsBoost) {
      if (!od) d.boost = Math.max(0, d.boost - 34 * dt);
      if (Math.random() < 0.72) {
        this.particles.push({
          x: d.x - fwd3D.x * 0.65, y: d.y - fwd3D.y * 0.65, z: d.z - fwd3D.z * 0.65,
          vx: -d.vx * 0.2 + (Math.random() - 0.5) * 2, vy: -d.vy * 0.2 + (Math.random() - 0.5) * 2, vz: -d.vz * 0.2 + (Math.random() - 0.5) * 2,
          size: 0.25, color: od ? [1.0, 0.78, 0.20] : cfg.paint.accent, life: 0.24, maxLife: 0.24, emissive: 1.0,
        });
      }
    } else {
      d.boost = Math.min(100, d.boost + 18 * dt);
    }

    const odSpeed = od ? 1.25 : 1.0;
    const maxSpd = (wantsBoost ? cfg.frame.boostSpeed : cfg.frame.maxSpeed) * odSpeed;
    const accel = (wantsBoost ? cfg.frame.accel * 1.55 : cfg.frame.accel) * odSpeed;
    const dragRate = this.flightStyle === 'acro' ? cfg.acroDrag : cfg.drag;

    d.vx += thrustX * accel * dt;
    d.vy += thrustY * accel * dt;
    d.vz += thrustZ * accel * dt;

    const drag = Math.exp(-dragRate * dt);
    d.vx *= drag; d.vy *= drag; d.vz *= drag;

    const spd = Math.hypot(d.vx, d.vy, d.vz);
    if (spd > maxSpd) { const s = maxSpd / spd; d.vx *= s; d.vy *= s; d.vz *= s; }

    d.roll = damp(d.roll, -strafeInput * (this.flightStyle === 'acro' ? 0.38 : 0.22), 9, dt);
    d.tiltPitch = damp(d.tiltPitch, -forwardInput * 0.22, 9, dt);
    this._moveDroneEntity(d, 0.72 * cfg.frame.scale, dt);
    this.audio.updateDroneHum(true, clamp(spd / cfg.frame.maxSpeed, 0, 1.5), wantsBoost);

    for (const ring of this.map.boostRings) {
      if (ring.cooldown > 0) continue;
      if (v3Dist(d, ring) < ring.radius) {
        ring.cooldown = 10.0;
        d.boost = 100;
        d.hp = Math.min(d.maxHp, d.hp + 25);
        this.score += 50;
        this.audio.playRingPickup();
        this.showBanner('穿环加速 · +50 分', '氮气回满 · 机体修复 +25 HP', '#22d3ee', 1.4);
      }
    }

    this._updateDroneLockOn(dt);

    if ((this.mouse.left || this.keys['KeyG']) && d.cannonCooldown <= 0 && !d.overheated) {
      this._fireDroneCannon();
    }
    if ((this.mouse.justRight || this.keys['KeyX']) && d.missiles > 0) {
      this._firePlayerOrdnance();
      this.keys['KeyX'] = false;
    }
  }

  _moveDroneEntity(ent, radius, dt) {
    const nx = ent.x + ent.vx * dt;
    if (this._collidesPointBoxes(nx, ent.y, ent.z, radius)) ent.vx *= -0.35; else ent.x = nx;
    const ny = ent.y + ent.vy * dt;
    if (ny < 1.1 || ny > this.map.ceiling || this._collidesPointBoxes(ent.x, ny, ent.z, radius)) {
      ent.vy *= -0.35; ent.y = clamp(ent.y, 1.1, this.map.ceiling);
    } else ent.y = ny;
    const nz = ent.z + ent.vz * dt;
    if (this._collidesPointBoxes(ent.x, ent.y, nz, radius)) ent.vz *= -0.35; else ent.z = nz;
    const lim = (this.map.playHalf || this.map.halfSize) - 1.5;
    ent.x = clamp(ent.x, -lim, lim); ent.z = clamp(ent.z, -lim, lim);
  }

  _collidesPointBoxes(x, y, z, r) {
    const boxes = this._queryGridBoxes(x - r, x + r, z - r, z + r);
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b.collidable) continue;
      if (x + r > b.minX && x - r < b.maxX && y + r > b.minY && y - r < b.maxY && z + r > b.minZ && z - r < b.maxZ) return true;
    }
    return false;
  }

  _updateDroneLockOn(dt) {
    const d = this.drone;
    const fwd = forwardFromYawPitch(d.yaw, d.pitch);
    let best = null, bestDot = 0.90;

    const consider = (t, ty) => {
      const to = v3Sub(vec3(t.x, ty, t.z), d);
      const dist = v3Len(to);
      if (dist > 145 || dist < 3) return;
      const dir = v3Scale(to, 1 / dist);
      const dot = v3Dot(fwd, dir);
      if (dot > bestDot && this._raycastWorld(d, dir, dist) >= dist - 1.5) {
        bestDot = dot; best = t;
      }
    };

    const aiList = this.mode === 'drone' ? this.enemyDrones : this.bots;
    for (const t of aiList) {
      if (t.alive && this._areHostile(d, t)) consider(t, this.mode === 'drone' ? t.y : t.y + 1.0);
    }
    for (const peer of this.net.peers.values()) {
      if (peer.smooth && peer.smooth.alive && this._areHostile(d, peer.smooth)) {
        consider(peer.smooth, peer.smooth.isDrone ? peer.smooth.y : peer.smooth.y + 1.0);
      }
    }

    if (best && best === this.lockTarget) {
      this.lockProgress = Math.min(1.0, this.lockProgress + dt * 2.4);
      this.lockBeepTimer -= dt;
      if (this.lockBeepTimer <= 0) {
        const locked = this.lockProgress >= 0.99;
        this.audio.playLockBeep(locked);
        this.lockBeepTimer = locked ? 0.22 : 0.14;
      }
    } else if (best) {
      this.lockTarget = best; this.lockProgress = 0.18; this.lockBeepTimer = 0.08;
    } else {
      this.lockTarget = null; this.lockProgress = 0;
    }
  }

  _fireDroneCannon() {
    const d = this.drone;
    const prim = this.droneCfg.primary;
    const odMult = d.overdriveTimer > 0 ? 0.72 : 1.0;
    d.cannonCooldown = prim.rate * odMult;
    d.cannonSide *= -1;
    d.muzzleFlash = 1.0;
    d.heat = Math.min(100, d.heat + prim.heatPerShot * (d.overdriveTimer > 0 ? 0.65 : 1));
    if (d.heat >= 100) d.overheated = true;
    this.shotsFired++;
    this.crosshairSpread = Math.min(this.crosshairSpread + (prim.id === 'railgun' ? 18 : 7), 28);
    this.audio.playShot(prim.sound, 0.22);

    const rayOrigin = vec3(this.camPos.x, this.camPos.y, this.camPos.z);
    const baseDir = forwardFromYawPitch(d.yaw, d.pitch);
    const dir = v3Norm({
      x: baseDir.x + (Math.random() - 0.5) * prim.spread * 2,
      y: baseDir.y + (Math.random() - 0.5) * prim.spread * 2,
      z: baseDir.z + (Math.random() - 0.5) * prim.spread * 2,
    });
    const right = rightFromYaw(d.yaw);
    const muzzle = v3Add(d, v3Add(v3Scale(right, d.cannonSide * 0.48), v3Add(v3Scale(baseDir, 0.75), vec3(0, -0.18, 0))));

    const maxRange = prim.id === 'railgun' ? 240 : 190;
    let bestDist = this._raycastWorld(rayOrigin, dir, maxRange);
    let hitTarget = null;
    let hitPeer = null;

    if (this.mode === 'drone') {
      for (const ed of this.enemyDrones) {
        if (!ed.alive) continue;
        const r = ed.radius * 1.18;
        const t = rayIntersectAABB(rayOrigin, dir, { minX: ed.x - r, maxX: ed.x + r, minY: ed.y - r * 0.85, maxY: ed.y + r * 0.85, minZ: ed.z - r, maxZ: ed.z + r }, bestDist);
        if (t !== null && t < bestDist) { bestDist = t; hitTarget = ed; hitPeer = null; }
      }
    } else {
      for (const bot of this.bots) {
        if (!bot.alive || !this._areHostile(d, bot)) continue;
        const t = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.55, maxX: bot.x + 0.55, minY: bot.y, maxY: bot.y + 2.0, minZ: bot.z - 0.55, maxZ: bot.z + 0.55 }, bestDist);
        if (t !== null && t < bestDist) { bestDist = t; hitTarget = bot; hitPeer = null; }
      }
    }

    for (const peer of this.net.peers.values()) {
      const s = peer.smooth;
      if (!s || !s.alive || !this._areHostile(d, s)) continue;
      const r = s.isDrone ? 1.25 : 0.6;
      const t = rayIntersectAABB(rayOrigin, dir, { minX: s.x - r, maxX: s.x + r, minY: s.isDrone ? s.y - r : s.y, maxY: s.isDrone ? s.y + r : s.y + 2, minZ: s.z - r, maxZ: s.z + r }, bestDist);
      if (t !== null && t < bestDist) { bestDist = t; hitPeer = peer; hitTarget = null; }
    }

    const endPt = v3Add(rayOrigin, v3Scale(dir, bestDist));
    this.tracers.push({
      x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z,
      color: prim.tracerCol, thickness: prim.tracerThick, life: prim.tracerLife, maxLife: prim.tracerLife,
    });
    if (this.net.connected) {
      this.net.send({ type: 'shoot', x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: prim.tracerCol, thickness: prim.tracerThick });
    }

    if (hitTarget || hitPeer) {
      this.shotsHit++;
      let killed = false;
      if (hitPeer) {
        killed = this._damageRemotePeer(hitPeer, prim.damage, prim.id === 'railgun', prim.short, d);
      } else if (this.mode === 'drone') {
        killed = this._damageEnemyDrone(hitTarget, prim.damage, prim.short);
      } else {
        killed = this._damageBot(hitTarget, prim.damage + 6, false, prim.short, true, null);
      }
      const isRail = prim.id === 'railgun';
      const dur = killed ? 0.30 : (isRail ? 0.24 : 0.18);
      this.hitmarker = { timer: dur, maxTimer: dur, headshot: isRail, kill: killed };
      if (isRail) this.critFlash = Math.min(1.0, this.critFlash + 0.4);
      if (killed) {
        this.killFlash = 0.72;
        this.audio.playKill(isRail);
      } else {
        this.audio.playHit(isRail);
      }
      this._spawnImpactVFX(endPt, dir, killed ? 'kill' : (isRail ? 'head' : 'body'), prim.tracerCol, isRail);
    } else if (bestDist < maxRange) {
      this._spawnImpactVFX(endPt, dir, 'wall', prim.tracerCol, prim.id === 'railgun');
    }
  }

  _firePlayerOrdnance() {
    const d = this.drone;
    const ord = this.droneCfg.ordnance;
    d.missiles--;
    this.audio.playMissileLaunch();
    const fwd = forwardFromYawPitch(d.yaw, d.pitch);
    const start = v3Add(d, v3Add(v3Scale(fwd, 1.15), vec3(0, -0.32, 0)));
    const target = ord.homing && this.lockProgress >= 0.55 ? this.lockTarget : null;
    this.missiles.push({
      x: start.x, y: start.y, z: start.z,
      vx: fwd.x * ord.speed, vy: fwd.y * ord.speed, vz: fwd.z * ord.speed,
      speed: ord.speed,
      damage: ord.damage,
      radius: ord.radius,
      stun: ord.stun || 0,
      color: ord.color,
      label: ord.short,
      target,
      fromPlayer: true,
      team: d.team,
      life: 3.4,
    });
  }

  _triggerDroneCore() {
    const d = this.drone;
    const core = this.droneCfg.core;
    if (!d.alive || d.coreCooldown > 0) return;
    d.coreCooldown = core.cooldown;

    if (core.id === 'overdrive') {
      d.overdriveTimer = core.duration;
      d.boost = 100;
      d.heat = 0;
      d.overheated = false;
      this.audio.playRingPickup();
      this.showBanner('量子过载引擎已启动！', '5 秒无限氮气 · 射速 +35% · 极速飙升', '#fbbf24', 1.8);
      return;
    }

    if (core.id === 'nanorepair') {
      d.hp = Math.min(d.maxHp, d.hp + core.heal);
      d.shieldTimer = core.duration;
      this.audio.playRingPickup();
      this.showBanner(`纳米修复 +${core.heal} HP`, '3.5 秒能量减伤护盾已展开', '#34d399', 1.8);
      return;
    }

    // Default: EMP Shockwave
    this.empFlash = 0.8;
    this.screenShake = 0.32;
    this.audio.playEMP();
    this.empWaves.push({ x: d.x, y: d.y, z: d.z, radius: 1.0, maxRadius: core.radius, life: 0.45, maxLife: 0.45 });
    if (this.net.connected) {
      this.net.send({ type: 'emp', team: d.team, x: d.x, y: d.y, z: d.z, radius: core.radius, dmg: core.damage });
    }
    this.missiles = this.missiles.filter((m) => m.fromPlayer || v3Dist(m, d) > core.radius);
    const targets = this.mode === 'drone' ? this.enemyDrones : this.bots;
    for (const t of targets) {
      if (!t.alive || !this._areHostile(d, t)) continue;
      if (v3Dist(t, d) <= core.radius) {
        if (this.mode === 'drone') { t.stunTimer = 2.6; this._damageEnemyDrone(t, core.damage, 'EMP脉冲'); }
        else this._damageBot(t, core.damage, false, 'EMP脉冲', true, null);
      }
    }
    this.showBanner('EMP 电磁脉冲释放', '周围敌方单位已受冲击', '#38bdf8', 1.3);
  }

  _damageEnemyDrone(ed, dmg, weaponLabel) {
    if (!ed.alive) return false;
    ed.hp -= dmg;
    ed.hurtFlash = 0.2;
    this.floatingTexts.push({ x: ed.x, y: ed.y + 1.4, z: ed.z, text: `-${dmg}`, color: '#38bdf8', life: 0.7 });
    if (ed.hp <= 0) {
      ed.alive = false; ed.respawnTimer = 3.6; ed.deaths++;
      this.audio.playExplosion(0.28);
      this._spawnExplosion(ed, [1.0, 0.55, 0.18], 26, 1.4);
      this._onPlayerKill(ed.name, weaponLabel, DRONE_SPECS[ed.type].score, false);
      return true;
    }
    return false;
  }

  _damagePlayer(dmg, attackerPos, attackerName, remoteAttackerId = null) {
    const isDrone = this.isPilotingDrone();
    const target = isDrone ? this.drone : this.player;
    if (!target || !target.alive || target.invuln > 0) return;

    const finalDmg = isDrone && target.shieldTimer > 0 ? Math.round(dmg * 0.5) : dmg;
    target.hp -= finalDmg;
    this.damageFlash = Math.min(1.0, this.damageFlash + 0.65);
    this.screenShake = Math.min(0.45, this.screenShake + 0.2);

    if (attackerPos) {
      const ang = Math.atan2(attackerPos.x - target.x, -(attackerPos.z - target.z));
      this.damageIndicators.push({ angle: ang - target.yaw, life: 0.9, maxLife: 0.9 });
    }

    if (target.hp <= 0) {
      target.hp = 0; target.alive = false;
      target.respawnTimer = this.isBombMode() ? 9999 : (this.mode === 'ffa' ? 2.2 : 2.6);
      this.deaths++; this.streak = 0;
      if (attackerPos && typeof attackerPos.kills === 'number') {
        attackerPos.kills++; attackerPos.score = (attackerPos.score || 0) + 100;
      }
      if (this.mode === 'tdm') {
        const enemyTeam = this.playerTeam === 'blue' ? 'red' : 'blue';
        this.teamScores[enemyTeam]++;
      }
      if (remoteAttackerId && this.net.connected) {
        this.net.send({ type: 'kill', killerId: remoteAttackerId, victimName: this.net.playerName, weaponLabel: isDrone ? '空战击坠' : '击杀' });
      }
      this.audio.playExplosion(0.32);
      this._spawnExplosion(target, [0.95, 0.32, 0.22], 22, 1.2);
      this.addKillFeed(attackerName, isDrone ? '击坠' : '击杀', 'YOU', false);

      // Bomb mode: drop C4 if player was carrying it
      if (this.isBombMode() && this.bombMatch && this.bombMatch.carrierId === 'player') {
        this._dropC4(target);
      }

      if (this.killstreakDroneTimer > 0) {
        this.killstreakDroneTimer = 0;
        this.audio.updateDroneHum(false);
        this.showBanner('战术无人机被击毁', '已切回地面突击手', '#ef4444', 2.0);
      } else if (this.isBombMode()) {
        this.showBanner(`被 ${attackerName} 击败`, '进入观战模式 · 等待下回合复活', '#ef4444', 2.6);
      } else {
        this.showBanner(`被 ${attackerName} 击败`, '即将重新部署...', '#ef4444', 2.2);
      }
    }
  }

  // ===== AI INFANTRY (TDM / BOMB / FFA) & DRONES =====
  _findBotEnemyTarget(bot, eye) {
    const candidates = [];
    const maxVision = this.isBombMode() ? 115 : 96;
    const pTarget = this.killstreakDroneTimer > 0 && this.drone && this.drone.alive ? this.drone : this.player;
    if (pTarget && pTarget.alive && this._areHostile(bot, pTarget)) {
      const ty = this.killstreakDroneTimer > 0 ? pTarget.y : pTarget.y + 1.3;
      const dist = v3Dist(eye, vec3(pTarget.x, ty, pTarget.z));
      if (dist < maxVision) candidates.push({ ent: pTarget, kind: 'player', ty, dist });
    }
    for (const other of this.bots) {
      if (other === bot || !other.alive || !this._areHostile(bot, other)) continue;
      const ty = other.y + 1.3;
      const dist = v3Dist(eye, vec3(other.x, ty, other.z));
      if (dist < maxVision) candidates.push({ ent: other, kind: 'bot', ty, dist });
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.dist - b.dist);
    const maxCheck = Math.min(candidates.length, 3);
    for (let i = 0; i < maxCheck; i++) {
      const c = candidates[i];
      const to = v3Sub(vec3(c.ent.x, c.ty, c.ent.z), eye);
      const d = Math.max(c.dist, 0.01);
      if (this._raycastWorld(eye, v3Scale(to, 1 / d), d) >= d - 0.85) {
        return c;
      }
    }
    return null;
  }

  _findNearestNavNode(x, z) {
    const nodes = this.map && this.map.navNodes;
    if (!nodes || !nodes.length) return null;
    let best = nodes[0], bestD = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  _pickNavStepToward(bot, goalPt) {
    const nodes = this.map && this.map.navNodes;
    if (!nodes || !nodes.length) return goalPt;
    if (goalPt && Math.hypot(goalPt.x - bot.x, goalPt.z - bot.z) < 28) {
      return goalPt;
    }
    let cur = (bot.navNodeId !== undefined && nodes[bot.navNodeId])
      ? nodes[bot.navNodeId]
      : this._findNearestNavNode(bot.x, bot.z);
    if (!cur) return goalPt;

    // If far from current node, walk to nearest node first
    if (Math.hypot(cur.x - bot.x, cur.z - bot.z) > 12) {
      cur = this._findNearestNavNode(bot.x, bot.z);
      bot.navNodeId = cur.id;
      return vec3(cur.x + (Math.random() - 0.5) * 4, 0, cur.z + (Math.random() - 0.5) * 4);
    }

    // Choose neighbor node progressing toward goalPt (or patrol organically without backtracking)
    const nbrs = cur.neighbors && cur.neighbors.length ? cur.neighbors : [cur.id];
    let chosen = nodes[nbrs[0]];
    if (goalPt) {
      let bestScore = Infinity;
      for (let i = 0; i < nbrs.length; i++) {
        const nb = nodes[nbrs[i]];
        const dGoal = Math.hypot(nb.x - goalPt.x, nb.z - goalPt.z);
        const backPenalty = nb.id === bot.prevNavNodeId ? 42 : 0;
        const score = dGoal + backPenalty + Math.random() * 24;
        if (score < bestScore) { bestScore = score; chosen = nb; }
      }
    } else {
      const fresh = nbrs.filter((id) => id !== bot.prevNavNodeId);
      const pickList = fresh.length ? fresh : nbrs;
      chosen = nodes[pickList[Math.floor(Math.random() * pickList.length)]];
    }
    bot.prevNavNodeId = cur.id;
    bot.navNodeId = chosen.id;
    return vec3(chosen.x + (Math.random() - 0.5) * 5, 0, chosen.z + (Math.random() - 0.5) * 5);
  }

  _pickBombObjectiveWaypoint(bot) {
    const bm = this.bombMatch;
    const sites = this.map.bombSites || [];
    if (!bm || sites.length === 0) return this._pickNavStepToward(bot, null);

    const getSite = (id) => sites.find((s) => s.id === id) || sites[0];
    let goal;
    if (bot.team === 'red') {
      if (bm.bombState === 'planted' && bm.bombPos) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 5 + Math.random() * 9;
        goal = vec3(bm.bombPos.x + Math.cos(ang) * rad, 0, bm.bombPos.z + Math.sin(ang) * rad);
      } else if (bm.bombState === 'dropped' && bm.bombPos) {
        goal = vec3(bm.bombPos.x, 0, bm.bombPos.z);
      } else {
        const site = getSite(bm.carrierId === bot.id ? bm.attackSiteId : (bot.siteGoal || bm.attackSiteId));
        const jitter = bm.carrierId === bot.id ? 2.0 : 8.0;
        goal = vec3(site.x + (Math.random() - 0.5) * jitter * 2, 0, site.z + (Math.random() - 0.5) * jitter * 2);
      }
    } else {
      if (bm.bombState === 'planted' && bm.bombPos) {
        goal = vec3(bm.bombPos.x + (Math.random() - 0.5) * 2.5, 0, bm.bombPos.z + (Math.random() - 0.5) * 2.5);
      } else {
        const site = getSite(bot.siteGoal || 'A');
        goal = vec3(site.x + (Math.random() - 0.5) * 14, 0, site.z + (Math.random() - 0.5) * 14);
      }
    }
    return this._pickNavStepToward(bot, goal);
  }

  _pickCombatPatrolGoal(bot) {
    // Steer bots organically toward active districts / enemy clusters so the 400m city always has lively engagements
    if (Math.random() < 0.62) {
      let bestEnemy = null, bestD = Infinity;
      if (this.player && this.player.alive && this._areHostile(bot, this.player)) {
        bestEnemy = this.player;
        bestD = Math.hypot(this.player.x - bot.x, this.player.z - bot.z);
      }
      for (const other of this.bots) {
        if (other === bot || !other.alive || !this._areHostile(bot, other)) continue;
        const d = Math.hypot(other.x - bot.x, other.z - bot.z);
        if (d < bestD) { bestD = d; bestEnemy = other; }
      }
      if (bestEnemy) return this._pickNavStepToward(bot, bestEnemy);
    }
    return this._pickNavStepToward(bot, null);
  }

  _updateBots(dt) {
    const bm = this.isBombMode() ? this.bombMatch : null;
    const isFrozen = bm && bm.phase === 'freeze';

    for (const bot of this.bots) {
      bot.muzzleFlash = Math.max(0, bot.muzzleFlash - dt * 12);
      bot.hurtFlash = Math.max(0, bot.hurtFlash - dt);

      if (!bot.alive) {
        if (!this.isBombMode()) {
          bot.respawnTimer -= dt;
          if (bot.respawnTimer <= 0) {
            const sp = this._pickSpawnPoint(bot.team, null);
            bot.x = sp.x + (Math.random() - 0.5) * 2.2; bot.y = sp.y; bot.z = sp.z + (Math.random() - 0.5) * 2.2;
            bot.vx = bot.vy = bot.vz = 0;
            bot.hp = INFANTRY_WEAPONS[bot.weaponId].maxHp;
            bot.alive = true;
            bot.cachedTarget = null;
            bot.navNodeId = undefined;
            bot.prevNavNodeId = undefined;
            bot.stuckTimer = 0;
          }
        }
        continue;
      }

      if (isFrozen) {
        bot.vx = 0; bot.vz = 0; bot.vy -= 27.5 * dt;
        this._moveInfantryEntity(bot, 0.42, 1.85, dt);
        continue;
      }

      bot.aiTimer -= dt; bot.jumpTimer -= dt; bot.fireCooldown -= dt; bot.losTimer -= dt;
      const eye = vec3(bot.x, bot.y + 1.55, bot.z);

      // Refresh LOS target at ~10Hz per bot for smooth 16-player performance
      if (bot.losTimer <= 0) {
        bot.losTimer = 0.09 + Math.random() * 0.05;
        bot.cachedTarget = this._findBotEnemyTarget(bot, eye);
      } else if (bot.cachedTarget && (!bot.cachedTarget.ent || !bot.cachedTarget.ent.alive)) {
        bot.cachedTarget = null;
      }

      const tgt = bot.cachedTarget;
      let performingBombAction = false;

      // Bomb Mode AI planting / defusing logic
      if (bm && (bm.phase === 'live' || bm.phase === 'planted')) {
        // AI Attacker with C4 plants when inside site and no close threat
        if (bm.phase === 'live' && bm.bombState === 'carried' && bm.carrierId === bot.id) {
          const site = (this.map.bombSites || []).find((s) => Math.hypot(bot.x - s.x, bot.z - s.z) <= s.radius - 0.5 && Math.abs((bot.y || 0) - (s.y || 0)) <= 2.4);
          if (site && (!tgt || tgt.dist > 14)) {
            performingBombAction = true;
            if (bm.botActorId !== bot.id) { bm.botActorId = bot.id; bm.botActionTimer = 0; }
            bm.botActionTimer += dt;
            if (bm.botActionTimer >= BOMB_PLANT_TIME) {
              bot.score = (bot.score || 0) + 150;
              this._onBombPlanted(site, bot, bot.name);
            }
          } else if (bm.botActorId === bot.id) {
            bm.botActorId = null; bm.botActionTimer = 0;
          }
        }
        // AI Defender defuses when near planted C4 and no immediate close attacker
        if (bm.phase === 'planted' && bm.bombState === 'planted' && bm.bombPos && bot.team === 'blue') {
          const dBomb = v3Dist(bot, bm.bombPos);
          if (dBomb <= 3.0 && (!tgt || tgt.dist > 12) && (!bm.botActorId || bm.botActorId === bot.id)) {
            performingBombAction = true;
            if (bm.botActorId !== bot.id) { bm.botActorId = bot.id; bm.botActionTimer = 0; }
            bm.botActionTimer += dt;
            if (bm.botActionTimer >= BOMB_DEFUSE_TIME) {
              bm.bombState = 'defused';
              bot.score = (bot.score || 0) + 200;
              this.addKillFeed(bot.name, '拆除 C4', `${bm.plantedSite}区解除`, false);
              this._endBombRound('blue', 'C4 已被拆除');
              return;
            }
          } else if (bm.botActorId === bot.id) {
            bm.botActorId = null; bm.botActionTimer = 0;
          }
        }
      }

      if (bot.aiTimer <= 0) {
        bot.aiTimer = 1.4 + Math.random() * 1.4;
        bot.strafeDir = Math.random() > 0.5 ? 1 : -1;
        if (!tgt && (!bot.waypoint || Math.hypot(bot.waypoint.x - bot.x, bot.waypoint.z - bot.z) < 7)) {
          bot.waypoint = this.isBombMode()
            ? this._pickBombObjectiveWaypoint(bot)
            : this._pickCombatPatrolGoal(bot);
        }
      }

      let moveX = 0, moveZ = 0;
      if (performingBombAction) {
        moveX = 0; moveZ = 0;
      } else if (tgt) {
        const te = tgt.ent;
        const distToTarget = v3Dist(eye, vec3(te.x, tgt.ty, te.z));
        bot.yaw = this._lerpAngle(bot.yaw, Math.atan2(te.x - bot.x, -(te.z - bot.z)), dt * 6.8);
        const right = rightFromYaw(bot.yaw), fwd = { x: Math.sin(bot.yaw), z: -Math.cos(bot.yaw) };
        moveX = right.x * bot.strafeDir * 0.8; moveZ = right.z * bot.strafeDir * 0.8;
        if (distToTarget > 24) { moveX += fwd.x * 0.65; moveZ += fwd.z * 0.65; }
        else if (distToTarget < 9) { moveX -= fwd.x * 0.5; moveZ -= fwd.z * 0.5; }

        if (bot.fireCooldown <= 0) {
          const w = INFANTRY_WEAPONS[bot.weaponId];
          bot.fireCooldown = Math.max(w.fireRate * 2.4, 0.34) + Math.random() * 0.25;
          bot.muzzleFlash = 1.0;
          const ty = tgt.kind === 'player' && this.killstreakDroneTimer > 0 ? te.y : te.y + 1.25;
          const aim = v3Norm({
            x: te.x - eye.x + (Math.random() - 0.5) * 2.3,
            y: ty - eye.y + (Math.random() - 0.5) * 1.3,
            z: te.z - eye.z + (Math.random() - 0.5) * 2.3,
          });
          const endPt = v3Add(eye, v3Scale(aim, Math.min(distToTarget + 2, 120)));
          const tracerCol = bot.team === 'blue' ? [0.24, 0.80, 1.0] : (bot.team === 'red' ? [1.0, 0.35, 0.22] : [1.0, 0.68, 0.22]);
          this.tracers.push({ x1: eye.x, y1: eye.y - 0.1, z1: eye.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: tracerCol, thickness: 0.032, life: 0.12, maxLife: 0.12 });

          const hitChance = clamp(0.44 - distToTarget * 0.0038 - Math.hypot(te.vx || 0, te.vz || 0) * 0.01, 0.10, 0.44);
          if (Math.random() < hitChance) {
            const dmg = w.id === 'sniper' ? 26 : (w.id === 'shotgun' ? 18 : 11);
            if (tgt.kind === 'player') {
              this._damagePlayer(dmg, bot, bot.name);
            } else {
              this._damageBot(te, dmg + 4, Math.random() < 0.16, w.short, false, bot);
            }
          }
        }
      } else {
        if (!bot.waypoint) {
          bot.waypoint = this.isBombMode() ? this._pickBombObjectiveWaypoint(bot) : this._pickCombatPatrolGoal(bot);
        }
        const dx = bot.waypoint.x - bot.x, dz = bot.waypoint.z - bot.z, dLen = Math.hypot(dx, dz);
        if (dLen < 5.5) {
          bot.waypoint = this.isBombMode()
            ? this._pickBombObjectiveWaypoint(bot)
            : this._pickCombatPatrolGoal(bot);
        } else {
          moveX = dx / dLen; moveZ = dz / dLen;
          bot.yaw = this._lerpAngle(bot.yaw, Math.atan2(dx, -dz), dt * 5.5);
        }
      }

      const botSpd = this.isBombMode() ? 8.8 : 8.4;
      bot.vx = damp(bot.vx, moveX * botSpd, 8, dt); bot.vz = damp(bot.vz, moveZ * botSpd, 8, dt);
      if (!performingBombAction && bot.jumpTimer <= 0 && bot.onGround) {
        bot.jumpTimer = 2.4 + Math.random() * 2.5;
        if (Math.random() < 0.32) bot.vy = 9.5;
      }
      bot.vy -= 27.5 * dt;
      const moveRes = this._moveInfantryEntity(bot, 0.42, 1.85, dt);

      // Anti-stuck obstacle avoidance: steer laterally around walls or pick next reachable navNode
      if (!performingBombAction && (moveRes.blockedX || moveRes.blockedZ)) {
        bot.stuckTimer = (bot.stuckTimer || 0) + dt;
        if (bot.stuckTimer > 0.35) {
          bot.stuckTimer = 0;
          bot.strafeDir = -(bot.strafeDir || 1);
          const nearest = this._findNearestNavNode(bot.x, bot.z);
          if (nearest) {
            bot.navNodeId = nearest.id;
            const nbrs = nearest.neighbors;
            const pick = nbrs && nbrs.length ? this.map.navNodes[nbrs[Math.floor(Math.random() * nbrs.length)]] : nearest;
            bot.waypoint = vec3(pick.x + (Math.random() - 0.5) * 4, 0, pick.z + (Math.random() - 0.5) * 4);
          }
        }
      } else {
        bot.stuckTimer = Math.max(0, (bot.stuckTimer || 0) - dt * 2);
      }

      const spd = Math.hypot(bot.vx, bot.vz);
      if (bot.onGround && spd > 0.5) bot.walkCycle += dt * spd * 1.1;
    }
  }

  _updateEnemyDrones(dt) {
    const p = this.drone;
    for (const ed of this.enemyDrones) {
      ed.hurtFlash = Math.max(0, ed.hurtFlash - dt);
      ed.rotorAngle += dt * 38;
      if (!ed.alive) {
        ed.respawnTimer -= dt;
        if (ed.respawnTimer <= 0) {
          const sp = this.map.droneSpawns[Math.floor(Math.random() * this.map.droneSpawns.length)];
          ed.x = sp.x + (Math.random() - 0.5) * 10; ed.y = sp.y + (Math.random() - 0.5) * 4; ed.z = sp.z + (Math.random() - 0.5) * 10;
          ed.vx = ed.vy = ed.vz = 0; ed.hp = DRONE_SPECS[ed.type].hp; ed.stunTimer = 0; ed.alive = true;
        }
        continue;
      }
      if (ed.stunTimer > 0) {
        ed.stunTimer -= dt; ed.vx *= Math.exp(-3 * dt); ed.vy = damp(ed.vy, -2.5, 4, dt); ed.vz *= Math.exp(-3 * dt);
        ed.roll = Math.sin(this.time * 24) * 0.45; this._moveDroneEntity(ed, ed.radius, dt); continue;
      }
      const spec = DRONE_SPECS[ed.type];
      ed.aiTimer -= dt; ed.fireCooldown -= dt;
      let targetVel = vec3(0, 0, 0);
      if (p && p.alive) {
        const toP = v3Sub(p, ed), dist = v3Len(toP), dir = dist > 0.1 ? v3Scale(toP, 1 / dist) : vec3(0, 0, -1);
        ed.yaw = this._lerpAngle(ed.yaw, Math.atan2(dir.x, -dir.z), dt * 4.5);
        ed.pitch = damp(ed.pitch, clamp(Math.asin(clamp(dir.y, -0.9, 0.9)), -0.7, 0.7), 5, dt);
        if (ed.type === 'interceptor') {
          targetVel = v3Scale(dir, spec.speed);
          if (dist < 2.4) {
            this._damagePlayer(spec.damage, ed, ed.name);
            ed.alive = false; ed.respawnTimer = 4.2;
            this.audio.playExplosion(0.35); this._spawnExplosion(ed, [1.0, 0.22, 0.40], 24, 1.5); continue;
          }
        } else {
          const idealDist = ed.type === 'gunship' ? 28 : 20, right = rightFromYaw(ed.yaw);
          const radial = dist > idealDist + 5 ? 0.8 : (dist < idealDist - 5 ? -0.7 : 0.05);
          const vert = clamp((clamp(p.y + (ed.type === 'gunship' ? 4.5 : 1.5), 6, this.map.ceiling - 5) - ed.y) * 0.45, -1, 1);
          targetVel = v3Scale(v3Norm({ x: dir.x * radial + right.x * ed.orbitDir * 0.85, y: vert, z: dir.z * radial + right.z * ed.orbitDir * 0.85 }), spec.speed);
          if (ed.aiTimer <= 0) { ed.aiTimer = 2.0 + Math.random() * 2.0; ed.orbitDir *= -1; }
          if (ed.fireCooldown <= 0 && dist < 72 && this._raycastWorld(ed, dir, dist) >= dist - 1.5) {
            ed.fireCooldown = spec.fireRate + Math.random() * 0.35;
            const aim = v3Norm({ x: dir.x + (Math.random() - 0.5) * 0.14, y: dir.y + (Math.random() - 0.5) * 0.14, z: dir.z + (Math.random() - 0.5) * 0.14 });
            const endPt = v3Add(ed, v3Scale(aim, dist));
            this.tracers.push({ x1: ed.x, y1: ed.y - 0.2, z1: ed.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: [1.0, 0.30, 0.18], thickness: 0.045, life: 0.14, maxLife: 0.14 });
            if (Math.random() < clamp(0.36 - dist * 0.003 - v3Len(vec3(p.vx, p.vy, p.vz)) * 0.006, 0.08, 0.34)) {
              this._damagePlayer(spec.damage, ed, ed.name);
            }
          }
        }
      }
      ed.vx = damp(ed.vx, targetVel.x, 3.5, dt); ed.vy = damp(ed.vy, targetVel.y, 3.5, dt); ed.vz = damp(ed.vz, targetVel.z, 3.5, dt);
      ed.roll = damp(ed.roll, -ed.orbitDir * 0.24, 5, dt);
      this._moveDroneEntity(ed, ed.radius, dt);
    }
  }

  // ===== MISSILES & VFX =====
  _updateMissiles(dt) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt;
      if (m.target && m.target.alive) {
        const ty = m.target.isDrone !== undefined ? (m.target.isDrone ? m.target.y : m.target.y + 1) : (this.mode === 'drone' ? m.target.y : m.target.y + 1);
        const desired = v3Norm(v3Sub(vec3(m.target.x, ty, m.target.z), m));
        const cur = v3Norm(vec3(m.vx, m.vy, m.vz));
        const steered = v3Norm(v3Add(v3Scale(cur, 1 - dt * 5.2), v3Scale(desired, dt * 5.2)));
        m.vx = steered.x * m.speed; m.vy = steered.y * m.speed; m.vz = steered.z * m.speed;
      }
      m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt;
      this.particles.push({
        x: m.x, y: m.y, z: m.z, vx: (Math.random() - 0.5) * 1.5, vy: (Math.random() - 0.5) * 1.5, vz: (Math.random() - 0.5) * 1.5,
        size: 0.28, color: m.color || [0.95, 0.82, 0.55], life: 0.35, maxLife: 0.35, emissive: 0.65,
      });

      let hit = m.life <= 0 || m.y <= 0.3 || this._collidesPointBoxes(m.x, m.y, m.z, 0.45, this.map.boxes);
      const enemies = this.mode === 'drone' ? this.enemyDrones : this.bots;
      if (!hit && m.fromPlayer) {
        for (const e of enemies) {
          if (!e.alive || !this._areHostile(m, e)) continue;
          const ey = this.mode === 'drone' ? e.y : e.y + 1.0;
          if (v3Dist(m, vec3(e.x, ey, e.z)) < (e.radius || 1.1) + 1.2) { hit = true; break; }
        }
        for (const peer of this.net.peers.values()) {
          const s = peer.smooth;
          if (s && s.alive && this._areHostile(m, s) && v3Dist(m, vec3(s.x, s.isDrone ? s.y : s.y + 1, s.z)) < 1.8) { hit = true; break; }
        }
      }

      if (hit) {
        this.audio.playExplosion(0.32);
        this._spawnExplosion(m, m.color || [1.0, 0.58, 0.16], 28, m.stun > 0 ? 2.1 : 1.7);
        if (m.stun > 0) this.empWaves.push({ x: m.x, y: m.y, z: m.z, radius: 1, maxRadius: m.radius, life: 0.38, maxLife: 0.38 });
        this.screenShake = Math.min(0.4, this.screenShake + 0.18);
        let anyHit = false, anyKill = false;
        for (const e of enemies) {
          if (!e.alive || !this._areHostile(m, e)) continue;
          const ey = this.mode === 'drone' ? e.y : e.y + 1.0;
          const d = v3Dist(m, vec3(e.x, ey, e.z));
          if (d <= m.radius) {
            anyHit = true;
            if (m.stun > 0 && this.mode === 'drone') e.stunTimer = Math.max(e.stunTimer || 0, m.stun);
            const dmg = Math.round(m.damage * (1 - d / (m.radius * 1.35)));
            if (this.mode === 'drone' ? this._damageEnemyDrone(e, dmg, m.label) : this._damageBot(e, dmg, false, m.label, true, null)) anyKill = true;
          }
        }
        for (const peer of this.net.peers.values()) {
          const s = peer.smooth;
          if (!s || !s.alive || !this._areHostile(m, s)) continue;
          const d = v3Dist(m, vec3(s.x, s.isDrone ? s.y : s.y + 1, s.z));
          if (d <= m.radius) {
            anyHit = true;
            const dmg = Math.round(m.damage * (1 - d / (m.radius * 1.35)));
            if (this._damageRemotePeer(peer, dmg, false, m.label, m)) anyKill = true;
          }
        }
        if (anyHit) {
          this.hitmarker = { timer: 0.28, maxTimer: 0.28, headshot: false, kill: anyKill };
          if (anyKill) { this.killFlash = 0.78; this.audio.playKill(false); }
          else this.audio.playHit(false);
        }
        this.missiles.splice(i, 1);
      }
    }
  }

  _updateEffects(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) { this.tracers[i].life -= dt; if (this.tracers[i].life <= 0) this.tracers.splice(i, 1); }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i]; pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt; pt.vy -= (pt.gravity || 0) * dt;
      if (pt.drag) {
        const d = Math.max(0, 1 - pt.drag * dt);
        pt.vx *= d; pt.vz *= d;
      }
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.impactBursts.length - 1; i >= 0; i--) {
      const b = this.impactBursts[i];
      b.life -= dt;
      const p = clamp(1 - b.life / b.maxLife, 0, 1);
      // Fast ease-out expansion for crisp impact shock-rings
      b.radius = lerp(b.startRadius, b.maxRadius, 1 - (1 - p) * (1 - p));
      if (b.life <= 0) this.impactBursts.splice(i, 1);
    }
    for (let i = this.bulletMarks.length - 1; i >= 0; i--) {
      this.bulletMarks[i].life -= dt;
      if (this.bulletMarks[i].life <= 0) this.bulletMarks.splice(i, 1);
    }
    for (let i = this.empWaves.length - 1; i >= 0; i--) {
      const w = this.empWaves[i]; w.life -= dt; w.radius = lerp(w.maxRadius, 1, Math.max(0, w.life / w.maxLife));
      if (w.life <= 0) this.empWaves.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      const vy = ft.vy !== undefined ? ft.vy : 1.6;
      ft.y += vy * dt;
      if (ft.vy !== undefined) ft.vy = Math.max(0.45, ft.vy - 2.6 * dt);
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
    for (let i = this.damageIndicators.length - 1; i >= 0; i--) { this.damageIndicators[i].life -= dt; if (this.damageIndicators[i].life <= 0) this.damageIndicators.splice(i, 1); }
    let fc = false;
    for (let i = this.killFeed.length - 1; i >= 0; i--) { this.killFeed[i].time -= dt; if (this.killFeed[i].time <= 0) { this.killFeed.splice(i, 1); fc = true; } }
    if (fc) this._updateKillFeedDOM();
  }

  _spawnImpactVFX(pos, dir, kind, accentCol = [1.0, 0.88, 0.52], isHeavy = false) {
    // Pull impact point slightly back along incoming ray to avoid z-fighting inside surfaces
    const ix = pos.x - dir.x * 0.06;
    const iy = pos.y - dir.y * 0.06;
    const iz = pos.z - dir.z * 0.06;
    const scale = isHeavy ? 1.45 : 1.0;

    if (kind === 'wall') {
      // Persistent dark scorch / bullet hole mark with brief hot glowing ember
      this.bulletMarks.push({
        x: ix, y: iy, z: iz,
        size: isHeavy ? 0.24 : 0.14,
        life: 6.5, maxLife: 6.5,
        hotLife: isHeavy ? 0.55 : 0.28,
      });
      if (this.bulletMarks.length > 42) this.bulletMarks.shift();

      // Small bright flash on wall strike
      this.impactBursts.push({
        x: ix, y: iy, z: iz,
        color: [1.0, 0.94, 0.72],
        coreSize: 0.24 * scale,
        startRadius: 0.10, maxRadius: (isHeavy ? 0.85 : 0.42),
        radius: 0.10, hasRing: isHeavy,
        life: isHeavy ? 0.18 : 0.11, maxLife: isHeavy ? 0.18 : 0.11,
      });

      // Ricochet sparks spraying back from the wall
      const sparkCount = isHeavy ? 10 : 5;
      for (let i = 0; i < sparkCount; i++) {
        const sp = (4.5 + Math.random() * 8.5) * scale;
        this.particles.push({
          x: ix, y: iy, z: iz,
          vx: (-dir.x * 0.55 + (Math.random() - 0.5) * 1.1) * sp,
          vy: (-dir.y * 0.35 + Math.random() * 0.85 + 0.15) * sp,
          vz: (-dir.z * 0.55 + (Math.random() - 0.5) * 1.1) * sp,
          size: (0.08 + Math.random() * 0.07) * scale,
          color: i % 2 === 0 ? [1.0, 0.92, 0.55] : [1.0, 0.62, 0.22],
          life: 0.18 + Math.random() * 0.18, maxLife: 0.36, gravity: 22, emissive: 1.0,
        });
      }
      // Concrete / dust puff chunks
      const dustCount = isHeavy ? 7 : 4;
      for (let i = 0; i < dustCount; i++) {
        const sp = (1.6 + Math.random() * 3.4) * scale;
        this.particles.push({
          x: ix, y: iy, z: iz,
          vx: (-dir.x * 0.4 + (Math.random() - 0.5) * 1.2) * sp,
          vy: (0.4 + Math.random() * 0.9) * sp,
          vz: (-dir.z * 0.4 + (Math.random() - 0.5) * 1.2) * sp,
          size: (0.14 + Math.random() * 0.14) * scale,
          color: [0.76, 0.74, 0.70],
          life: 0.30 + Math.random() * 0.25, maxLife: 0.55, gravity: 8, drag: 3.5, emissive: 0.08,
        });
      }
      return;
    }

    if (kind === 'body') {
      this.impactBursts.push({
        x: ix, y: iy, z: iz,
        color: isHeavy ? [1.0, 0.90, 0.45] : accentCol,
        coreSize: 0.36 * scale,
        startRadius: 0.16, maxRadius: isHeavy ? 1.25 : 0.72,
        radius: 0.16, hasRing: true,
        life: isHeavy ? 0.22 : 0.15, maxLife: isHeavy ? 0.22 : 0.15,
      });
      const count = isHeavy ? 14 : 10;
      for (let i = 0; i < count; i++) {
        const sp = (5 + Math.random() * 9.5) * scale;
        const back = i < count * 0.5 ? -0.45 : 0.35;
        this.particles.push({
          x: ix, y: iy, z: iz,
          vx: (dir.x * back + (Math.random() - 0.5) * 1.35) * sp,
          vy: (Math.random() * 0.9 + 0.15) * sp,
          vz: (dir.z * back + (Math.random() - 0.5) * 1.35) * sp,
          size: (0.11 + Math.random() * 0.09) * scale,
          color: i % 3 === 0 ? [1.0, 0.96, 0.76] : accentCol,
          life: 0.22 + Math.random() * 0.18, maxLife: 0.40, gravity: 18, emissive: 0.95,
        });
      }
      return;
    }

    if (kind === 'head') {
      // Golden crit burst + crisp shockwave ring
      this.impactBursts.push({
        x: ix, y: iy, z: iz,
        color: [1.0, 0.84, 0.22],
        coreSize: 0.50 * scale,
        startRadius: 0.20, maxRadius: 1.55 * scale,
        radius: 0.20, hasRing: true,
        life: 0.26, maxLife: 0.26,
      });
      const count = isHeavy ? 20 : 16;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (5.5 + Math.random() * 10.5) * scale;
        this.particles.push({
          x: ix, y: iy, z: iz,
          vx: Math.cos(a) * sp * 0.85,
          vy: (0.45 + Math.random() * 1.05) * sp,
          vz: Math.sin(a) * sp * 0.85,
          size: (0.13 + Math.random() * 0.10) * scale,
          color: i % 2 === 0 ? [1.0, 0.95, 0.45] : [1.0, 0.62, 0.14],
          life: 0.26 + Math.random() * 0.24, maxLife: 0.50, gravity: 18, emissive: 1.0,
        });
      }
      return;
    }

    // kind === 'kill': dramatic armor-shatter voxel explosion + double 3D shockwave ring!
    this.impactBursts.push({
      x: ix, y: iy, z: iz,
      color: [1.0, 0.92, 0.55],
      coreSize: 0.68 * scale,
      startRadius: 0.24, maxRadius: 2.25 * scale,
      radius: 0.24, hasRing: true,
      life: 0.32, maxLife: 0.32,
    });
    this.impactBursts.push({
      x: ix, y: iy, z: iz,
      color: accentCol,
      coreSize: 0.36 * scale,
      startRadius: 0.16, maxRadius: 1.65 * scale,
      radius: 0.16, hasRing: true,
      life: 0.26, maxLife: 0.26,
    });
    const debrisCount = isHeavy ? 26 : 20;
    for (let i = 0; i < debrisCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.25) * Math.PI * 0.8;
      const sp = (4.5 + Math.random() * 11.5) * scale;
      this.particles.push({
        x: ix, y: iy, z: iz,
        vx: Math.cos(a) * Math.cos(b) * sp + dir.x * (isHeavy ? 4.2 : 1.8),
        vy: Math.abs(Math.sin(b)) * sp + 2.8,
        vz: Math.sin(a) * Math.cos(b) * sp + dir.z * (isHeavy ? 4.2 : 1.8),
        size: (0.15 + Math.random() * 0.16) * (i % 4 === 0 ? 1.25 : 1.0),
        color: i % 3 === 0 ? [1.0, 0.90, 0.36] : (i % 3 === 1 ? accentCol : [0.22, 0.26, 0.32]),
        life: 0.38 + Math.random() * 0.34, maxLife: 0.72, gravity: 20, emissive: i % 3 === 2 ? 0.15 : 0.92,
      });
    }
  }

  _spawnSparks(pos, color, count) {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: pos.x, y: pos.y, z: pos.z, vx: (Math.random() - 0.5) * 9, vy: Math.random() * 6 + 1, vz: (Math.random() - 0.5) * 9,
        size: 0.14 + Math.random() * 0.1, color, life: 0.25 + Math.random() * 0.2, maxLife: 0.45, gravity: 18, emissive: 0.9,
      });
    }
  }

  _spawnExplosion(pos, color, count, scale = 1) {
    for (let i = 0; i < count; i++) {
      const sp = (4 + Math.random() * 14) * scale, a = Math.random() * Math.PI * 2, b = (Math.random() - 0.35) * Math.PI;
      this.particles.push({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * Math.cos(b) * sp, vy: Math.sin(b) * sp + 2.5, vz: Math.sin(a) * Math.cos(b) * sp,
        size: (0.22 + Math.random() * 0.32) * scale, color: i % 3 === 0 ? [1.0, 0.9, 0.35] : color,
        life: 0.4 + Math.random() * 0.38, maxLife: 0.78, gravity: 14, emissive: 0.95,
      });
    }
  }

  // ===== CAMERA =====
  _updateCamera(dt) {
    const shakeX = (Math.random() - 0.5) * this.screenShake * 0.22;
    const shakeY = (Math.random() - 0.5) * this.screenShake * 0.22;

    if (this.isPilotingDrone()) {
      const d = this.drone, fwd = forwardFromYawPitch(d.yaw, d.pitch), spd = Math.hypot(d.vx, d.vy, d.vz);
      this.currentFov = damp(this.currentFov, 78 + clamp(spd * 0.42, 0, 22) + (d.overdriveTimer > 0 ? 7 : 0), 8, dt);
      this.camYaw = d.yaw; this.camPitch = d.pitch;
      this.camRoll = d.roll * (this.perspective === 'fps' ? 0.85 : 0.4);
      if (this.perspective === 'fps') {
        this.camPos = vec3(d.x + fwd.x * 0.42 + shakeX, d.y + fwd.y * 0.42 + 0.08 + shakeY, d.z + fwd.z * 0.42);
      } else {
        const backDist = 4.6 * this.droneCfg.frame.scale;
        const desired = vec3(d.x - fwd.x * backDist, d.y - fwd.y * backDist + 1.35, d.z - fwd.z * backDist);
        const dir = v3Sub(desired, d), dist = v3Len(dir);
        const safe = Math.max(1.2, this._raycastWorld(d, v3Scale(dir, 1 / Math.max(dist, 0.01)), dist) - 0.45);
        this.camPos = v3Add(d, v3Scale(dir, safe / Math.max(dist, 0.01)));
        this.camPos.x += shakeX; this.camPos.y += shakeY;
      }
      return;
    }

    // Spectator Camera when eliminated in Bomb Mode
    if (this.isBombMode() && this.player && !this.player.alive) {
      const spec = this._getSpectateTarget();
      if (spec) {
        const head = vec3(spec.x, spec.y + 1.75, spec.z);
        const fwd = forwardFromYawPitch(spec.yaw, -0.15);
        const right = rightFromYaw(spec.yaw);
        const desired = vec3(head.x - fwd.x * 4.5 + right.x * 0.8, head.y + 1.1, head.z - fwd.z * 4.5 + right.z * 0.8);
        const ray = v3Sub(desired, head), dist = v3Len(ray);
        const safe = Math.max(1.1, this._raycastWorld(head, v3Scale(ray, 1 / Math.max(dist, 0.01)), dist) - 0.35);
        this.camPos = v3Add(head, v3Scale(ray, safe / Math.max(dist, 0.01)));
        this.camYaw = this._lerpAngle(this.camYaw, spec.yaw, dt * 8);
        this.camPitch = damp(this.camPitch, -0.16, 8, dt);
        this.camRoll = damp(this.camRoll, 0, 8, dt);
        this.currentFov = damp(this.currentFov, 76, 8, dt);
        return;
      } else if (this.bombMatch && this.bombMatch.bombPos) {
        const bp = this.bombMatch.bombPos;
        const ang = this.time * 0.65;
        this.camPos = vec3(bp.x + Math.sin(ang) * 9, bp.y + 5.5, bp.z + Math.cos(ang) * 9);
        this.camYaw = Math.atan2(bp.x - this.camPos.x, -(bp.z - this.camPos.z));
        this.camPitch = -0.45;
        this.camRoll = 0;
        this.currentFov = 74;
        return;
      }
    }

    const p = this.player, w = INFANTRY_WEAPONS[p.weaponId], spd = Math.hypot(p.vx, p.vz);
    const targetFov = clamp(
      lerp(this.fovBase + (p.sliding ? 9 : clamp((spd - 12) * 0.8, 0, 10)), w.adsFov, p.adsAmount) + (this.fovPunch || 0),
      18, 110
    );
    this.currentFov = damp(this.currentFov, targetFov, w.adsSpeed || 14, dt);
    this.camYaw = p.yaw;
    this.camPitch = clamp(p.pitch + (p.recoilOffset || 0), -1.48, 1.48);
    this.camRoll = damp(this.camRoll, p.sliding ? -0.07 : 0, 10, dt);

    const headPos = vec3(p.x, p.y + p.eyeHeight, p.z);
    if (this.perspective === 'fps') {
      const bob = p.onGround && !p.sliding && spd > 1 ? Math.sin(p.walkCycle) * 0.045 * lerp(1, 0.2, p.adsAmount) : 0;
      this.camPos = vec3(headPos.x + shakeX, headPos.y + bob + shakeY, headPos.z);
    } else {
      const fwd = forwardFromYawPitch(p.yaw, this.camPitch), right = rightFromYaw(p.yaw);
      const backDist = lerp(4.1, 2.4, p.adsAmount), shoulder = lerp(0.88, 0.64, p.adsAmount);
      const desired = vec3(headPos.x - fwd.x * backDist + right.x * shoulder, Math.max(p.y + 0.65, headPos.y - fwd.y * backDist + 0.55), headPos.z - fwd.z * backDist + right.z * shoulder);
      const ray = v3Sub(desired, headPos), dist = v3Len(ray);
      const safe = Math.max(0.85, this._raycastWorld(headPos, v3Scale(ray, 1 / Math.max(dist, 0.01)), dist) - 0.35);
      this.tpsCamDist = safe;
      this.camPos = v3Add(headPos, v3Scale(ray, safe / Math.max(dist, 0.01)));
      if (safe < 1.8) { this.camPos.x += right.x * 0.28; this.camPos.z += right.z * 0.28; this.camPos.y += 0.22; }
      this.camPos.x += shakeX; this.camPos.y += shakeY;
    }
  }

  _raycastWorld(origin, dir, maxDist) {
    const grid = this.map && this.map.grid;
    if (!grid) {
      let best = maxDist;
      for (const b of this.map.boxes) {
        if (!b.collidable) continue;
        const t = rayIntersectAABB(origin, dir, b, best);
        if (t !== null && t < best) best = t;
      }
      return best;
    }

    const cs = grid.cellSize;
    const mb = grid.minBound;
    const cols = grid.cols;
    const rows = grid.rows;
    const cells = grid.cells;
    let cx = Math.floor((origin.x - mb) / cs);
    let cz = Math.floor((origin.z - mb) / cs);
    if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
    if (cz < 0) cz = 0; else if (cz >= rows) cz = rows - 1;

    const dx = dir.x, dz = dir.z;
    const stepX = dx >= 0 ? 1 : -1;
    const stepZ = dz >= 0 ? 1 : -1;
    const tDeltaX = Math.abs(dx) > 1e-7 ? Math.abs(cs / dx) : 1e30;
    const tDeltaZ = Math.abs(dz) > 1e-7 ? Math.abs(cs / dz) : 1e30;
    let tMaxX = Math.abs(dx) > 1e-7 ? ((mb + (cx + (stepX > 0 ? 1 : 0)) * cs) - origin.x) / dx : 1e30;
    let tMaxZ = Math.abs(dz) > 1e-7 ? ((mb + (cz + (stepZ > 0 ? 1 : 0)) * cs) - origin.z) / dz : 1e30;
    if (tMaxX < 0) tMaxX = 0;
    if (tMaxZ < 0) tMaxZ = 0;

    let best = maxDist;
    const stamp = ++this._queryStamp;
    const maxSteps = cols + rows + 4;

    for (let step = 0; step < maxSteps; step++) {
      const list = cells[cz * cols + cx];
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b._stamp === stamp) continue;
        b._stamp = stamp;
        const t = rayIntersectAABB(origin, dir, b, best);
        if (t !== null && t < best) best = t;
      }
      if (tMaxX < tMaxZ) {
        if (tMaxX > best) break;
        cx += stepX;
        tMaxX += tDeltaX;
        if (cx < 0 || cx >= cols) break;
      } else {
        if (tMaxZ > best) break;
        cz += stepZ;
        tMaxZ += tDeltaZ;
        if (cz < 0 || cz >= rows) break;
      }
    }
    return best;
  }

  _lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * clamp(t, 0, 1);
  }

  // ===== 3D SCENE RENDERING =====
  _renderScene(width, height, aspect) {
    const r = this.renderer;
    r.beginFrame();

    const fwd = forwardFromYawPitch(this.camYaw, this.camPitch);
    const right = rightFromYaw(this.camYaw);
    const up = { x: -right.x * Math.sin(this.camRoll), y: Math.cos(this.camRoll), z: -right.z * Math.sin(this.camRoll) };
    const viewProj = mat4Multiply(mat4Perspective(this.currentFov * DEG2RAD, aspect, 0.12, 620), mat4LookAt(this.camPos, v3Add(this.camPos, fwd), up));
    this.lastViewProj.set(viewProj);

    // Built-in 3D Map Editor Mode: render editor overlays (grid, gizmos, zones, collider wireframes) and finish frame!
    if (this.state === 'editor') {
      this.mapEditor.render3DOverlays(r);
      r.render(viewProj, this.camPos, this.map, this.camPitch, null);
      return;
    }

    // Live 3D Drone Garage Showcase when in Garage tab!
    if (this.state === 'menu' && this.lobbyTab === 'garage') {
      const hoverY = 15.6 + Math.sin(this.time * 2.4) * 0.18;
      r.pushBox(0, 14.3, 0, 3.2, 0.16, 3.2, 0.12, 0.18, 0.26, 0.9, TEX.METAL, 0.2, this.time * 0.4, 0, 0);
      r.pushBox(0, 14.42, 0, 2.5, 0.06, 2.5, this.droneCfg.paint.accent[0], this.droneCfg.paint.accent[1], this.droneCfg.paint.accent[2], 0.55, TEX.SOLID, 1.0, -this.time * 0.6, 0, 0);
      this._drawCustomDrone({
        x: 0, y: hoverY, z: 0,
        yaw: this.time * 0.75, pitch: 0.06, roll: Math.sin(this.time * 1.4) * 0.09,
        rotorAngle: this.time * 38, muzzleFlash: 0, shieldTimer: this.droneLoadout.core === 'nanorepair' ? 1 : 0,
        overdriveTimer: this.droneLoadout.core === 'overdrive' ? 1 : 0,
      }, this.droneCfg, true);
    }

    // Dynamic Custom Map Objects (Moving Platforms, Gates, Checkpoint & Trigger Beacons)
    if (this.map.platforms && this.map.platforms.length) {
      for (const pl of this.map.platforms) {
        r.pushBox(pl.x, pl.y + pl.h * 0.5, pl.z, pl.w, pl.h, pl.d, pl.color[0], pl.color[1], pl.color[2], 1.0, pl.tex, 0.22);
      }
    }
    if (this.map.gates && this.map.gates.length) {
      for (const g of this.map.gates) {
        r.pushBox(g.x, g.y + g.h * 0.5, g.z, g.w, g.h, g.d, g.color[0], g.color[1], g.color[2], 1.0, g.tex, g.openProgress > 0.2 ? 0.45 : 0.12);
      }
    }
    if (this.map.checkpoints && this.map.checkpoints.length) {
      const pulse = 0.55 + 0.45 * Math.sin(this.time * 4.5);
      for (const cp of this.map.checkpoints) {
        const active = this.activeCheckpoint && this.activeCheckpoint.id === cp.id;
        const c = active ? [0.16, 0.96, 0.62] : cp.color;
        r.pushBox(cp.x, cp.y + 1.4, cp.z, 0.35, 2.8, 0.35, c[0], c[1], c[2], 0.55 + pulse * 0.3, TEX.SOLID, 0.95);
      }
    }
    if (this.map.triggers && this.map.triggers.length) {
      for (const tr of this.map.triggers) {
        r.pushBox(tr.x, tr.y + 0.08, tr.z, tr.w, 0.12, tr.d, tr.color[0], tr.color[1], tr.color[2], 0.22, TEX.SOLID, 0.8);
      }
    }

    // Boost Rings (Drone Mode & Lobby Flyover)
    if (this.mode === 'drone' || (this.state === 'menu' && this.lobbyTab !== 'garage')) {
      for (const ring of this.map.boostRings) {
        const active = ring.cooldown <= 0;
        const col = active ? [0.15, 0.92, 0.98] : [0.45, 0.50, 0.55];
        const rot = this.time * (active ? 1.2 : 0.25);
        for (let s = 0; s < 10; s++) {
          const a = (s / 10) * Math.PI * 2 + rot;
          r.pushBox(ring.x + Math.cos(a) * ring.radius, ring.y + Math.sin(a) * ring.radius, ring.z, 0.65, 0.65, 0.45, col[0], col[1], col[2], active ? 0.92 : 0.3, TEX.SOLID, active ? 0.9 : 0.1, 0, 0, a);
        }
      }
    }

    // Bomb Sites A & B + C4 3D Models in Bomb Mode
    if (this.state !== 'menu' && this.isBombMode() && this.map.bombSites) {
      const bm = this.bombMatch;
      for (const site of this.map.bombSites) {
        const isPlantedHere = bm && bm.bombState === 'planted' && bm.plantedSite === site.id;
        const pulse = 0.55 + 0.45 * Math.sin(this.time * (isPlantedHere ? 9 : 3));
        const col = isPlantedHere ? [1.0, 0.20, 0.18] : (site.id === 'A' ? [0.98, 0.74, 0.16] : [0.96, 0.46, 0.18]);
        const rad = site.radius * 0.85;
        // Glowing hazard border perimeter on floor
        r.pushBox(site.x, site.y + 0.06, site.z - rad, rad * 2, 0.08, 0.35, col[0], col[1], col[2], 0.75, TEX.HAZARD, 0.65);
        r.pushBox(site.x, site.y + 0.06, site.z + rad, rad * 2, 0.08, 0.35, col[0], col[1], col[2], 0.75, TEX.HAZARD, 0.65);
        r.pushBox(site.x - rad, site.y + 0.06, site.z, 0.35, 0.08, rad * 2, col[0], col[1], col[2], 0.75, TEX.HAZARD, 0.65);
        r.pushBox(site.x + rad, site.y + 0.06, site.z, 0.35, 0.08, rad * 2, col[0], col[1], col[2], 0.75, TEX.HAZARD, 0.65);
        // Subtle floor fill + corner beacons
        r.pushBox(site.x, site.y + 0.03, site.z, rad * 1.9, 0.04, rad * 1.9, col[0], col[1], col[2], 0.16, TEX.SOLID, 0.5);
        [[-rad, -rad], [rad, -rad], [-rad, rad], [rad, rad]].forEach(([cx, cz]) => {
          r.pushBox(site.x + cx, site.y + 1.1, site.z + cz, 0.24, 2.2, 0.24, col[0], col[1], col[2], 0.5 + pulse * 0.35, TEX.SOLID, 0.9);
        });
      }

      // Render Dropped or Planted C4 Charge in 3D!
      if (bm && bm.bombPos && (bm.bombState === 'dropped' || bm.bombState === 'planted')) {
        const bp = bm.bombPos;
        const isPlanted = bm.bombState === 'planted';
        const blinkFreq = isPlanted ? (bm.bombTimer <= 5 ? 24 : (bm.bombTimer <= 12 ? 12 : 6)) : 4;
        const ledOn = Math.sin(this.time * blinkFreq) > 0;
        const rot = isPlanted ? 0 : this.time * 1.8;
        const by = bp.y + (isPlanted ? 0.16 : 0.32 + Math.sin(this.time * 3.5) * 0.08);
        // C4 explosive brick + straps + blinking LED beacon
        r.pushBox(bp.x, by, bp.z, 0.56, 0.24, 0.38, 0.24, 0.28, 0.22, 1.0, TEX.METAL, 0.1, rot, 0, 0);
        r.pushBox(bp.x, by + 0.14, bp.z, 0.28, 0.08, 0.22, 0.95, 0.74, 0.16, 1.0, TEX.SOLID, 0.45, rot, 0, 0);
        if (ledOn) {
          const ledCol = isPlanted ? [1.0, 0.16, 0.14] : [1.0, 0.85, 0.16];
          r.pushBox(bp.x, by + 0.22, bp.z, 0.18, 0.14, 0.18, ledCol[0], ledCol[1], ledCol[2], 1.0, TEX.SOLID, 1.0, rot, 0, 0);
          r.pushBox(bp.x, by + 0.95, bp.z, 0.12, 1.5, 0.12, ledCol[0], ledCol[1], ledCol[2], 0.38, TEX.SOLID, 1.0);
        }
      }
    }

    // Infantry Mode Entities (TDM / Bomb / FFA)
    if (this.state !== 'menu' && this.isInfantryMode()) {
      if (this.player.alive && (this.perspective === 'tps' || this.killstreakDroneTimer > 0)) this._drawSoldier(this.player, 'player');
      for (const bot of this.bots) if (bot.alive) this._drawSoldier(bot, 'bot');
      if (this.killstreakDroneTimer > 0 && this.drone.alive && this.perspective === 'tps') this._drawCustomDrone(this.drone, this.droneCfg, true);
    }

    // Drone Mode Entities
    if (this.state !== 'menu' && this.mode === 'drone') {
      if (this.drone.alive && this.perspective === 'tps') this._drawCustomDrone(this.drone, this.droneCfg, true);
      for (const ed of this.enemyDrones) {
        if (ed.alive) {
          const spec = DRONE_SPECS[ed.type];
          const c = ed.hurtFlash > 0 ? [1, 1, 1] : (ed.stunTimer > 0 ? [0.3, 0.85, 1.0] : spec.color);
          this._drawBasicDrone(ed, c, ed.type === 'gunship' ? 1.35 : (ed.type === 'interceptor' ? 0.85 : 1.0));
        }
      }
    }

    // Remote Online Players (Soldiers or Customized Drones!)
    if (this.state !== 'menu') {
      for (const peer of this.net.peers.values()) {
        const s = peer.smooth;
        if (!s || !s.alive) continue;
        if (s.isDrone) {
          const peerCfg = computeDroneConfig(s.droneLoadout);
          this._drawCustomDrone({ ...s, shieldTimer: s.shield ? 1 : 0 }, peerCfg, false);
        } else {
          this._drawSoldier(s, 'peer');
        }
      }
    }

    // Missiles, Tracers, Particles, EMP Waves
    for (const m of this.missiles) {
      const yaw = Math.atan2(m.vx, -m.vz), pitch = Math.atan2(m.vy, Math.hypot(m.vx, m.vz));
      r.pushBox(m.x, m.y, m.z, 0.22, 0.22, 0.95, 0.95, 0.95, 0.98, 1.0, TEX.SOLID, 0.3, yaw, pitch, 0);
      r.pushBox(m.x - m.vx * 0.015, m.y - m.vy * 0.015, m.z - m.vz * 0.015, 0.3, 0.3, 0.35, m.color[0], m.color[1], m.color[2], 0.9, TEX.SOLID, 1.0);
    }
    for (const tr of this.tracers) {
      r.pushBeam(tr.x1, tr.y1, tr.z1, tr.x2, tr.y2, tr.z2, tr.thickness, tr.color[0], tr.color[1], tr.color[2], clamp(tr.life / tr.maxLife, 0, 1), 1.0);
    }
    for (const pt of this.particles) {
      const a = clamp(pt.life / pt.maxLife, 0, 1), s = pt.size * (0.4 + 0.6 * a);
      r.pushBox(pt.x, pt.y, pt.z, s, s, s, pt.color[0], pt.color[1], pt.color[2], a, TEX.SOLID, pt.emissive || 0.7);
    }
    for (const bm of this.bulletMarks) {
      const a = clamp(bm.life / Math.min(bm.maxLife, 1.5), 0, 1) * 0.85;
      r.pushBox(bm.x, bm.y, bm.z, bm.size, bm.size, bm.size, 0.06, 0.07, 0.09, a, TEX.SOLID, 0.05);
      const age = bm.maxLife - bm.life;
      if (age < bm.hotLife) {
        const ha = clamp(1 - age / bm.hotLife, 0, 1);
        const hs = bm.size * 0.65;
        r.pushBox(bm.x, bm.y, bm.z, hs, hs, hs, 1.0, 0.52, 0.14, ha, TEX.SOLID, 1.0);
      }
    }
    for (const b of this.impactBursts) {
      const a = clamp(b.life / b.maxLife, 0, 1);
      // Bright impact flash core (shrinks fast)
      const cs = b.coreSize * (0.35 + 0.85 * a);
      r.pushBox(b.x, b.y, b.z, cs, cs, cs, 1.0, 0.98, 0.88, a * 0.92, TEX.SOLID, 1.0, this.time * 9, this.time * 6, 0);
      // Expanding 3D shockwave ring around impact point
      if (b.hasRing) {
        const segs = 8;
        const thick = Math.max(0.05, b.coreSize * 0.24 * a);
        const segLen = (b.radius * Math.PI * 2 / segs) * 0.85;
        for (let s = 0; s < segs; s++) {
          const ang = (s / segs) * Math.PI * 2 + (1 - a) * 0.8;
          const rx = b.x + Math.cos(ang) * b.radius;
          const rz = b.z + Math.sin(ang) * b.radius;
          r.pushBox(rx, b.y, rz, thick, thick, segLen, b.color[0], b.color[1], b.color[2], a * 0.78, TEX.SOLID, 1.0, -ang, 0, 0);
        }
      }
    }
    for (const w of this.empWaves) {
      const a = clamp(w.life / w.maxLife, 0, 1) * 0.42;
      r.pushBox(w.x, w.y, w.z, w.radius * 2, w.radius * 0.35, w.radius * 2, 0.2, 0.88, 1.0, a, TEX.SOLID, 1.0, this.time * 4, 0, 0);
      r.pushBox(w.x, w.y, w.z, w.radius * 1.6, w.radius * 1.6, w.radius * 1.6, 0.15, 0.75, 1.0, a * 0.45, TEX.SOLID, 1.0, 0, this.time * 3, 0);
    }

    let vmProj = null;
    if (this.state === 'playing' && !this.isPilotingDrone() && this.perspective === 'fps' && this.player.alive) {
      const w = INFANTRY_WEAPONS[this.player.weaponId];
      if (!(w.scope && this.player.adsAmount > 0.65)) {
        this._drawFPSViewmodel(this.player, w);
        vmProj = mat4Perspective(65 * DEG2RAD, aspect, 0.04, 15);
      }
    }

    r.render(viewProj, this.camPos, this.map, this.camPitch, vmProj);
  }

  _drawSoldier(ent, kind) {
    const r = this.renderer;
    const w = INFANTRY_WEAPONS[ent.weaponId || 'ar'] || INFANTRY_WEAPONS.ar;
    const hurt = (ent.hurtFlash || 0) > 0;

    let bodyCol, trimCol;
    if (hurt) {
      bodyCol = [1, 1, 1];
      trimCol = [1, 1, 1];
    } else if (this.isTeamMode()) {
      const isBlue = ent.team === 'blue';
      bodyCol = isBlue ? [0.16, 0.46, 0.78] : [0.78, 0.22, 0.20];
      trimCol = isBlue ? [0.22, 0.88, 1.0] : [1.0, 0.62, 0.18];
    } else {
      bodyCol = kind === 'player' ? [0.18, 0.46, 0.74] : (kind === 'peer' ? [0.15, 0.62, 0.48] : [0.78, 0.28, 0.24]);
      trimCol = kind === 'player' ? [0.20, 0.86, 0.98] : (kind === 'peer' ? [0.25, 0.98, 0.65] : [1.0, 0.70, 0.20]);
    }

    const legSwing = Math.sin(ent.walkCycle || 0) * 0.55;
    const crouchOff = ent.crouching ? -0.35 : 0;
    const right = rightFromYaw(ent.yaw), fwd = { x: Math.sin(ent.yaw), z: -Math.cos(ent.yaw) };

    r.pushBox(ent.x, Math.max(0.03, ent.y + 0.03), ent.z, 0.92, 0.04, 0.92, 0.05, 0.05, 0.07, 0.34, TEX.SOLID, 0);
    const lx = right.x * 0.18, lz = right.z * 0.18;
    r.pushBox(ent.x - lx, ent.y + 0.36 + crouchOff * 0.3, ent.z - lz, 0.26, 0.72, 0.28, 0.18, 0.20, 0.24, 1, TEX.SOLID, 0, ent.yaw, legSwing, 0);
    r.pushBox(ent.x + lx, ent.y + 0.36 + crouchOff * 0.3, ent.z + lz, 0.26, 0.72, 0.28, 0.18, 0.20, 0.24, 1, TEX.SOLID, 0, ent.yaw, -legSwing, 0);

    const ty = ent.y + 1.05 + crouchOff;
    r.pushBox(ent.x, ty, ent.z, 0.66, 0.72, 0.38, bodyCol[0], bodyCol[1], bodyCol[2], 1, TEX.CONCRETE, 0, ent.yaw, 0, 0);
    r.pushBox(ent.x + fwd.x * 0.19, ty + 0.08, ent.z + fwd.z * 0.19, 0.42, 0.30, 0.08, trimCol[0], trimCol[1], trimCol[2], 1, TEX.SOLID, 0.35, ent.yaw, 0, 0);

    // Draw visible C4 backpack on the C4 carrier's back in Bomb Mode
    if (this.isBombMode() && this.bombMatch && this.bombMatch.bombState === 'carried' && this.bombMatch.carrierId === ent.id) {
      r.pushBox(ent.x - fwd.x * 0.26, ty + 0.04, ent.z - fwd.z * 0.26, 0.34, 0.40, 0.18, 0.96, 0.74, 0.16, 1, TEX.HAZARD, 0.5, ent.yaw, 0, 0);
    }

    const hideHead = kind === 'player' && this.perspective === 'tps' && this.killstreakDroneTimer <= 0 && (this.tpsCamDist || 4) < 1.35;
    if (!hideHead) {
      const hy = ent.y + 1.66 + crouchOff;
      r.pushBox(ent.x, hy, ent.z, 0.48, 0.48, 0.48, 0.92, 0.78, 0.66, 1, TEX.SOLID, 0, ent.yaw, ent.pitch * 0.4, 0);
      r.pushBox(ent.x, hy + 0.14, ent.z, 0.52, 0.26, 0.52, 0.20, 0.24, 0.28, 1, TEX.METAL, 0, ent.yaw, ent.pitch * 0.4, 0);
      r.pushBox(ent.x + fwd.x * 0.23, hy + 0.02, ent.z + fwd.z * 0.23, 0.40, 0.14, 0.08, trimCol[0], trimCol[1], trimCol[2], 1, TEX.SOLID, 0.85, ent.yaw, ent.pitch * 0.4, 0);
    }

    const wx = ent.x + right.x * 0.38 + fwd.x * 0.38, wy = ty + 0.12, wz = ent.z + right.z * 0.38 + fwd.z * 0.38;
    r.pushBox(wx, wy, wz, 0.14, 0.18, w.bodyLen, w.color[0], w.color[1], w.color[2], 1, TEX.METAL, 0, ent.yaw, ent.pitch, 0);
    r.pushBox(wx + fwd.x * 0.35, wy + 0.02, wz + fwd.z * 0.35, 0.08, 0.08, w.barrelLen * 0.7, 0.15, 0.17, 0.2, 1, TEX.SOLID, 0, ent.yaw, ent.pitch, 0);
    if (ent.muzzleFlash > 0.1) r.pushBox(wx + fwd.x * 0.72, wy + 0.02, wz + fwd.z * 0.72, 0.26, 0.26, 0.26, 1.0, 0.85, 0.3, 0.9, TEX.SOLID, 1.0);
  }

  _drawCustomDrone(d, cfg, isLocal) {
    const r = this.renderer;
    const f = cfg.frame, p = cfg.paint, prim = cfg.primary, ord = cfg.ordnance;
    const sc = f.scale, yaw = d.yaw, pitch = d.tiltPitch || d.pitch * 0.35, roll = d.roll || 0;
    const ac = d.hurtFlash > 0 ? [1, 1, 1] : p.accent;
    const bc = d.hurtFlash > 0 ? [1, 1, 1] : p.body;

    r.pushBox(d.x, d.y, d.z, f.bodyW, 0.26 * sc, f.bodyL, bc[0], bc[1], bc[2], 1, TEX.METAL, 0, yaw, pitch, roll);
    if (f.id === 'titan') {
      r.pushBox(d.x, d.y + 0.05, d.z, f.bodyW * 1.24, 0.22, f.bodyL * 0.65, bc[0] * 1.25, bc[1] * 1.25, bc[2] * 1.25, 1, TEX.CONCRETE, 0, yaw, pitch, roll);
    }
    r.pushBox(d.x, d.y + 0.14 * sc, d.z, f.bodyW * 0.62, 0.13 * sc, f.bodyL * 0.58, ac[0], ac[1], ac[2], 1, TEX.SOLID, 0.95, yaw, pitch, roll);

    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    [0.25, 0.75, 1.25, 1.75].forEach((m, i) => {
      const a = Math.PI * m, lx = Math.cos(a) * f.armDist, lz = Math.sin(a) * f.armDist;
      const wx = d.x + cy * lx - sy * lz, wz = d.z + sy * lx + cy * lz, wy = d.y + 0.04 * sc;
      r.pushBox((d.x + wx) * 0.5, wy, (d.z + wz) * 0.5, 0.14 * sc, 0.10 * sc, f.armDist * 1.15, 0.24, 0.28, 0.34, 1, TEX.SOLID, 0, yaw + (i % 2 === 0 ? 0.78 : -0.78), 0, 0);
      r.pushBox(wx, wy + 0.08 * sc, wz, 0.22 * sc, 0.18 * sc, 0.22 * sc, ac[0], ac[1], ac[2], 1, TEX.SOLID, 0.85, yaw, 0, 0);
      const spin = (d.rotorAngle || 0) * (i % 2 === 0 ? 1 : -1) + i;
      r.pushBox(wx, wy + 0.20 * sc, wz, 0.98 * sc, 0.03 * sc, 0.14 * sc, 0.88, 0.95, 1.0, 0.58, TEX.SOLID, 0.65, spin, 0, 0);
      r.pushBox(wx, wy + 0.20 * sc, wz, 0.14 * sc, 0.03 * sc, 0.98 * sc, 0.88, 0.95, 1.0, 0.58, TEX.SOLID, 0.65, spin, 0, 0);
    });

    const fwd = forwardFromYawPitch(yaw, 0), rt = rightFromYaw(yaw);
    if (prim.id === 'railgun') {
      r.pushBox(d.x + fwd.x * 0.82 * sc, d.y - 0.16 * sc, d.z + fwd.z * 0.82 * sc, 0.16 * sc, 0.16 * sc, 1.15 * sc, 0.18, 0.22, 0.28, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, 0);
      r.pushBox(d.x + fwd.x * 0.92 * sc, d.y - 0.16 * sc, d.z + fwd.z * 0.92 * sc, 0.08 * sc, 0.06 * sc, 1.05 * sc, 0.45, 0.88, 1.0, 1, TEX.SOLID, 1.0, yaw, d.pitch * 0.4, 0);
    } else if (prim.id === 'gatling') {
      r.pushBox(d.x + fwd.x * 0.65 * sc, d.y - 0.18 * sc, d.z + fwd.z * 0.65 * sc, 0.30 * sc, 0.26 * sc, 0.72 * sc, 0.24, 0.24, 0.26, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, this.time * 10);
      r.pushBox(d.x + fwd.x * 0.88 * sc, d.y - 0.18 * sc, d.z + fwd.z * 0.88 * sc, 0.22 * sc, 0.22 * sc, 0.14 * sc, 1.0, 0.68, 0.18, 1, TEX.SOLID, 0.85, yaw, d.pitch * 0.4, 0);
    } else {
      [-0.28, 0.28].forEach((side) => {
        r.pushBox(d.x + fwd.x * 0.56 * sc + rt.x * side * sc, d.y - 0.15 * sc, d.z + fwd.z * 0.56 * sc + rt.z * side * sc, 0.12 * sc, 0.12 * sc, 0.56 * sc, 0.18, 0.22, 0.28, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, 0);
      });
    }

    [-0.48, 0.48].forEach((side) => {
      const podLen = ord.id === 'swarm' ? 0.58 : 0.42;
      r.pushBox(d.x + rt.x * side * sc, d.y - 0.14 * sc, d.z + rt.z * side * sc, 0.18 * sc, 0.16 * sc, podLen * sc, ord.color[0], ord.color[1], ord.color[2], 1, TEX.SOLID, 0.55, yaw, pitch, roll);
    });

    if ((d.shieldTimer || 0) > 0) {
      r.pushBox(d.x, d.y, d.z, 2.2 * sc, 1.3 * sc, 2.2 * sc, 0.20, 0.96, 0.68, 0.22, TEX.SOLID, 0.95, this.time * 2, 0, 0);
    }
    if ((d.overdriveTimer || 0) > 0) {
      r.pushBox(d.x - fwd.x * 0.72 * sc, d.y, d.z - fwd.z * 0.72 * sc, 0.45 * sc, 0.30 * sc, 0.55 * sc, 1.0, 0.78, 0.18, 0.78, TEX.SOLID, 1.0, yaw, pitch, roll);
    }
    if (isLocal && (d.muzzleFlash || 0) > 0.1) {
      r.pushBox(d.x + fwd.x * 0.95 * sc, d.y - 0.14 * sc, d.z + fwd.z * 0.95 * sc, 0.30, 0.30, 0.30, prim.tracerCol[0], prim.tracerCol[1], prim.tracerCol[2], 0.9, TEX.SOLID, 1.0);
    }
  }

  _drawBasicDrone(d, accentCol, scale = 1.0) {
    const r = this.renderer, yaw = d.yaw, pitch = d.pitch * 0.35, roll = d.roll || 0;
    r.pushBox(d.x, d.y, d.z, 0.82 * scale, 0.26 * scale, 1.05 * scale, 0.18, 0.21, 0.26, 1, TEX.METAL, 0, yaw, pitch, roll);
    r.pushBox(d.x, d.y + 0.14 * scale, d.z, 0.50 * scale, 0.12 * scale, 0.62 * scale, accentCol[0], accentCol[1], accentCol[2], 1, TEX.SOLID, 0.95, yaw, pitch, roll);
    const ad = 0.82 * scale, cy = Math.cos(yaw), sy = Math.sin(yaw);
    [0.25, 0.75, 1.25, 1.75].forEach((m, i) => {
      const a = Math.PI * m, lx = Math.cos(a) * ad, lz = Math.sin(a) * ad;
      const wx = d.x + cy * lx - sy * lz, wz = d.z + sy * lx + cy * lz, wy = d.y + 0.04 * scale;
      r.pushBox((d.x + wx) * 0.5, wy, (d.z + wz) * 0.5, 0.14 * scale, 0.10 * scale, ad * 1.15, 0.24, 0.28, 0.34, 1, TEX.SOLID, 0, yaw + (i % 2 === 0 ? 0.78 : -0.78), 0, 0);
      r.pushBox(wx, wy + 0.08 * scale, wz, 0.22 * scale, 0.18 * scale, 0.22 * scale, accentCol[0], accentCol[1], accentCol[2], 1, TEX.SOLID, 0.8, yaw, 0, 0);
      const spin = d.rotorAngle * (i % 2 === 0 ? 1 : -1) + i;
      r.pushBox(wx, wy + 0.20 * scale, wz, 0.96 * scale, 0.03 * scale, 0.14 * scale, 0.88, 0.95, 1.0, 0.58, TEX.SOLID, 0.65, spin, 0, 0);
      r.pushBox(wx, wy + 0.20 * scale, wz, 0.14 * scale, 0.03 * scale, 0.96 * scale, 0.88, 0.95, 1.0, 0.58, TEX.SOLID, 0.65, spin, 0, 0);
    });
  }

  _drawFPSViewmodel(p, w) {
    const r = this.renderer, spd = Math.hypot(p.vx, p.vz);
    const bobX = p.onGround && !p.sliding && spd > 1 ? Math.cos(p.walkCycle * 0.5) * 0.022 * lerp(1, 0.15, p.adsAmount) : 0;
    const bobY = p.onGround && !p.sliding && spd > 1 ? Math.abs(Math.sin(p.walkCycle * 0.5)) * 0.024 * lerp(1, 0.15, p.adsAmount) : 0;
    const reloadDip = p.reloading ? Math.sin((1 - p.reloadTimer / w.reloadTime) * Math.PI) * 0.35 : 0;

    // Bolt-action cycling animation for sniper rifle (tilt rifle + slide bolt handle)
    let boltTilt = 0, boltDip = 0, boltSlide = 0, boltLift = 0;
    if (w.boltAction && p.boltTimer > 0 && p.boltDuration > 0) {
      const prog = clamp(1 - p.boltTimer / p.boltDuration, 0, 1);
      if (prog > 0.16 && prog < 0.96) {
        const bp = (prog - 0.16) / 0.80; // 0..1 across bolt cycle
        const env = Math.sin(bp * Math.PI);
        boltTilt = env * 0.30;
        boltDip = env * 0.055;
        // Pull back quickly then lock forward
        boltSlide = bp < 0.5 ? (bp * 2) * 0.11 : ((1 - bp) * 2) * 0.11;
        boltLift = Math.sin(bp * Math.PI) * 0.032;
      }
    }

    const kickZ = p.recoilKick * (w.scope ? 0.17 : 0.12);
    const kickPitch = p.recoilKick * (w.scope ? 0.24 : 0.18) + boltDip * 1.4;
    const gx = lerp(0.30, 0.0, p.adsAmount) + bobX - boltDip * 0.5;
    const gy = lerp(-0.27, -0.17, p.adsAmount) - bobY - reloadDip - boltDip;
    const gz = lerp(-0.62, -0.46, p.adsAmount) + kickZ;

    r.pushViewmodelBox(gx, gy, gz, 0.13, 0.16, w.bodyLen, w.color[0], w.color[1], w.color[2], 1, TEX.METAL, 0, 0, kickPitch, boltTilt);
    r.pushViewmodelBox(gx, gy + 0.09, gz - 0.04, 0.06, 0.035, w.bodyLen * 0.78, w.accent[0], w.accent[1], w.accent[2], 1, TEX.SOLID, 0.65, 0, kickPitch, boltTilt);
    r.pushViewmodelBox(gx, gy + 0.025, gz - w.bodyLen * 0.5 - w.barrelLen * 0.35, 0.065, 0.065, w.barrelLen * 0.75, 0.16, 0.18, 0.21, 1, TEX.METAL, 0, 0, kickPitch, boltTilt);
    r.pushViewmodelBox(gx, gy - 0.13, gz - 0.05, 0.07, 0.18, 0.11, 0.14, 0.16, 0.19, 1, TEX.SOLID, 0, 0, kickPitch + 0.15, boltTilt);
    if (w.scope) {
      // Tactical sniper optics tube, objective bell, muzzle brake & animated silver bolt handle
      r.pushViewmodelBox(gx, gy + 0.135, gz - 0.05, 0.072, 0.072, 0.34, 0.12, 0.15, 0.19, 1, TEX.METAL, 0, 0, kickPitch, boltTilt);
      r.pushViewmodelBox(gx, gy + 0.135, gz - 0.23, 0.092, 0.092, 0.08, 0.15, 0.18, 0.22, 1, TEX.METAL, 0, 0, kickPitch, boltTilt);
      r.pushViewmodelBox(gx, gy + 0.135, gz + 0.125, 0.055, 0.055, 0.015, 0.15, 0.75, 0.95, 0.85, TEX.SOLID, 0.9, 0, kickPitch, boltTilt);
      // Heavy muzzle brake
      r.pushViewmodelBox(gx, gy + 0.025, gz - w.bodyLen * 0.5 - w.barrelLen * 0.73, 0.095, 0.085, 0.11, 0.22, 0.24, 0.28, 1, TEX.METAL, 0, 0, kickPitch, boltTilt);
      // Animated bolt handle on right side of receiver
      r.pushViewmodelBox(gx + 0.09, gy + 0.045 + boltLift, gz + 0.06 + boltSlide, 0.075, 0.024, 0.024, 0.82, 0.86, 0.92, 1, TEX.METAL, 0.25, 0, kickPitch, boltTilt);
      r.pushViewmodelBox(gx + 0.13, gy + 0.042 + boltLift, gz + 0.06 + boltSlide, 0.032, 0.032, 0.032, 0.92, 0.94, 0.98, 1, TEX.SOLID, 0.35, 0, kickPitch, boltTilt);
    } else {
      r.pushViewmodelBox(gx, gy + 0.115, gz + 0.08, 0.05, 0.045, 0.08, 0.18, 0.22, 0.26, 1, TEX.SOLID, 0, 0, kickPitch, 0);
    }
    if (p.muzzleFlash > 0.22) {
      const mfz = gz - w.bodyLen * 0.5 - w.barrelLen * 0.78, s = (w.scope ? 0.30 : 0.20) * p.muzzleFlash;
      r.pushViewmodelBox(gx, gy + 0.025, mfz, s, 0.04, 0.04, 1.0, 0.90, 0.35, 0.92, TEX.SOLID, 1.0, 0, 0, this.time * 35);
      r.pushViewmodelBox(gx, gy + 0.025, mfz, 0.04, s, 0.04, 1.0, 0.95, 0.55, 0.92, TEX.SOLID, 1.0, 0, 0, this.time * 35);
    }
  }

  // ===== 2D HUD RENDERING =====
  _renderHUD(w, h) {
    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, w, h);
    if (this.state !== 'playing') return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2), cx = w * 0.5, cy = h * 0.5;
    if (this.damageFlash > 0.01) {
      const g = ctx.createRadialGradient(cx, cy, h * 0.22, cx, cy, h * 0.72);
      g.addColorStop(0, 'rgba(239,68,68,0)'); g.addColorStop(1, `rgba(239,68,68,${this.damageFlash * 0.48})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    if (this.critFlash > 0.01) {
      const g = ctx.createRadialGradient(cx, cy, h * 0.34, cx, cy, h * 0.78);
      g.addColorStop(0, 'rgba(251,191,36,0)'); g.addColorStop(1, `rgba(251,191,36,${this.critFlash * 0.22})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    if (this.killFlash > 0.01) {
      const g = ctx.createRadialGradient(cx, cy, h * 0.36, cx, cy, h * 0.78);
      g.addColorStop(0, 'rgba(248,113,113,0)'); g.addColorStop(1, `rgba(248,113,113,${this.killFlash * 0.26})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    if (this.empFlash > 0.01) { ctx.fillStyle = `rgba(34,211,238,${this.empFlash * 0.18})`; ctx.fillRect(0, 0, w, h); }

    const isSniperScoped = !this.isPilotingDrone() && this.perspective === 'fps' &&
      this.player && this.player.alive && INFANTRY_WEAPONS[this.player.weaponId].scope && this.player.adsAmount > 0.65;
    if (isSniperScoped) this._drawSniperScope(ctx, w, h, dpr);
    if (this.isPilotingDrone()) this._drawFPVAvionics(ctx, w, h, dpr);
    if (this.isInfantryMode()) this._drawEnemyBars(ctx, w, h, dpr);
    if (this.isBombMode()) this._drawBombMarkers(ctx, w, h, dpr);

    // Floating damage numbers with crisp pop-in animation
    ctx.save();
    ctx.textAlign = 'center';
    for (const ft of this.floatingTexts) {
      const sc = projectToScreen(ft, this.lastViewProj, w, h);
      if (!sc || !sc.inView) continue;
      const maxL = ft.maxLife || 0.75;
      const age = clamp(1 - ft.life / maxL, 0, 1);
      const pop = age < 0.14 ? lerp(1.45, 1.0, age / 0.14) : 1.0;
      const fontSize = Math.round(15 * (ft.scale || 1.0) * pop * dpr);
      ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
      ctx.globalAlpha = clamp(ft.life * 1.8, 0, 1);
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(15,23,42,0.85)';
      ctx.strokeText(ft.text, sc.x, sc.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, sc.x, sc.y);
    }
    ctx.restore();

    for (const ind of this.damageIndicators) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ind.angle);
      ctx.strokeStyle = `rgba(239,68,68,${clamp(ind.life / ind.maxLife, 0, 1) * 0.9})`;
      ctx.lineWidth = 6 * dpr;
      ctx.beginPath(); ctx.arc(0, 0, 95 * dpr, -Math.PI * 0.5 - 0.36, -Math.PI * 0.5 + 0.36); ctx.stroke();
      ctx.restore();
    }

    if (!isSniperScoped && (this.isPilotingDrone() || (this.player && this.player.alive))) {
      this._drawCrosshair(ctx, cx, cy, dpr);
    }
    // Always draw hitmarker on top (including while scoped in with sniper!)
    if (this.hitmarker.timer > 0) {
      this._drawHitmarker(ctx, cx, cy, dpr);
    }

    if (this.banner.timer > 0) {
      ctx.save(); ctx.globalAlpha = clamp(this.banner.timer * 2.5, 0, 1); ctx.textAlign = 'center';
      ctx.font = `800 ${24 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(15,23,42,0.72)'; ctx.fillText(this.banner.text, cx + 2, h * 0.24 + 2);
      ctx.fillStyle = this.banner.color; ctx.fillText(this.banner.text, cx, h * 0.24);
      if (this.banner.sub) { ctx.font = `600 ${13 * dpr}px system-ui, sans-serif`; ctx.fillStyle = '#f8fafc'; ctx.fillText(this.banner.sub, cx, h * 0.24 + 24 * dpr); }
      ctx.restore();
    }

    if (this.parkourRunning || this.parkourBest !== null) {
      ctx.save();
      ctx.textAlign = 'center';
      const label = this.parkourRunning
        ? `⏱ 跑酷计时  ${this.parkourTimer.toFixed(2)}s`
        : `🏁 最佳用时  ${this.parkourBest.toFixed(2)}s`;
      const bw = 188 * dpr, bh = 28 * dpr, bx = cx - bw * 0.5, by = 78 * dpr;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = this.parkourRunning ? '#22d3ee' : '#fbbf24';
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.font = `800 ${13 * dpr}px monospace`;
      ctx.fillStyle = this.parkourRunning ? '#38bdf8' : '#fbbf24';
      ctx.fillText(label, cx, by + 18.5 * dpr);
      ctx.restore();
    }

    if (this.playtestReturnToEditor) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `700 ${11 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
      ctx.fillText('🛠 编辑器试玩中 · 按 [F4] 或 [Esc] 随时返回地图编辑器', cx, h - 14 * dpr);
      ctx.restore();
    }

    this._drawMinimap(ctx, dpr);
  }

  _drawBombMarkers(ctx, w, h, dpr) {
    const bm = this.bombMatch;
    if (!bm || !this.map.bombSites) return;
    ctx.save();
    ctx.textAlign = 'center';

    for (const site of this.map.bombSites) {
      const sc = projectToScreen(vec3(site.x, site.y + 3.0, site.z), this.lastViewProj, w, h);
      if (!sc || !sc.inView) continue;
      const dist = Math.round(v3Dist(this.camPos, site));
      const plantedHere = bm.bombState === 'planted' && bm.plantedSite === site.id;
      const col = plantedHere ? '#ef4444' : '#fbbf24';
      const r = 14 * dpr;
      ctx.fillStyle = plantedHere ? 'rgba(127,29,29,0.85)' : 'rgba(15,23,42,0.75)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = `900 ${13 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = col;
      ctx.fillText(site.id, sc.x, sc.y + 4.5 * dpr);
      ctx.font = `700 ${10 * dpr}px monospace`;
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${dist}m`, sc.x, sc.y + r + 12 * dpr);
    }

    if (bm.bombPos && (bm.bombState === 'dropped' || bm.bombState === 'planted')) {
      const sc = projectToScreen(vec3(bm.bombPos.x, bm.bombPos.y + 1.6, bm.bombPos.z), this.lastViewProj, w, h);
      if (sc && sc.inView) {
        const dist = Math.round(v3Dist(this.camPos, bm.bombPos));
        const isPlanted = bm.bombState === 'planted';
        const label = isPlanted ? `C4 ${bm.bombTimer.toFixed(1)}s` : 'C4 掉落';
        ctx.font = `800 ${11 * dpr}px monospace`;
        const tw = 74 * dpr, th = 20 * dpr;
        ctx.fillStyle = isPlanted ? 'rgba(185,28,28,0.9)' : 'rgba(180,83,9,0.88)';
        ctx.fillRect(sc.x - tw * 0.5, sc.y - th * 0.5, tw, th);
        ctx.strokeStyle = isPlanted ? '#fca5a5' : '#fde68a';
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeRect(sc.x - tw * 0.5, sc.y - th * 0.5, tw, th);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, sc.x, sc.y + 4 * dpr);
        ctx.font = `700 ${9.5 * dpr}px monospace`;
        ctx.fillStyle = '#fde68a';
        ctx.fillText(`${dist}m`, sc.x, sc.y + th * 0.5 + 11 * dpr);
      }
    }
    ctx.restore();
  }

  _drawSniperScope(ctx, w, h, dpr) {
    const p = this.player;
    const kickPx = (p && p.scopeKick ? p.scopeKick : 0) * 18 * dpr;
    const cx = w * 0.5;
    const cy = h * 0.5 - kickPx;
    const rad = Math.min(w, h) * 0.44;

    ctx.save();
    // Outer blackout mask
    ctx.fillStyle = 'rgba(5,8,14,0.97)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(cx, cy, rad, 0, Math.PI * 2, true);
    ctx.fill();

    // Clip inside optical lens for vignette & crisp reticle
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.clip();

    // Subtle glass rim vignette
    const vig = ctx.createRadialGradient(cx, cy, rad * 0.62, cx, cy, rad);
    vig.addColorStop(0, 'rgba(15,23,42,0)');
    vig.addColorStop(0.84, 'rgba(8,12,20,0.22)');
    vig.addColorStop(1, 'rgba(4,7,12,0.88)');
    ctx.fillStyle = vig;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

    // Fine precision center hairlines
    ctx.strokeStyle = 'rgba(15,23,42,0.92)';
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - rad, cy); ctx.lineTo(cx + rad, cy);
    ctx.moveTo(cx, cy - rad); ctx.lineTo(cx, cy + rad);
    ctx.stroke();

    // Thick tactical outer duplex posts (left, right, bottom)
    ctx.strokeStyle = 'rgba(8,12,20,0.96)';
    ctx.lineWidth = 4.2 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - rad, cy); ctx.lineTo(cx - rad * 0.42, cy);
    ctx.moveTo(cx + rad * 0.42, cy); ctx.lineTo(cx + rad, cy);
    ctx.moveTo(cx, cy + rad * 0.42); ctx.lineTo(cx, cy + rad);
    ctx.stroke();

    // Mil-dot stadia ticks along horizontal and vertical axes
    const step = rad * 0.085;
    ctx.strokeStyle = 'rgba(15,23,42,0.92)';
    ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath();
    for (let i = 1; i <= 4; i++) {
      const off = step * i;
      const tickH = (i % 2 === 0 ? 7 : 4.5) * dpr;
      ctx.moveTo(cx - off, cy - tickH); ctx.lineTo(cx - off, cy + tickH);
      ctx.moveTo(cx + off, cy - tickH); ctx.lineTo(cx + off, cy + tickH);
      ctx.moveTo(cx - tickH, cy - off); ctx.lineTo(cx + tickH, cy - off);
      // Lower ballistic drop chevrons/bars
      const dropW = (5 + i * 3.2) * dpr;
      ctx.moveTo(cx - dropW, cy + off); ctx.lineTo(cx + dropW, cy + off);
    }
    ctx.stroke();

    // Subtle illuminated red dot glow + crisp pinpoint center
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 9 * dpr);
    glow.addColorStop(0, 'rgba(239,68,68,0.85)');
    glow.addColorStop(0.5, 'rgba(239,68,68,0.22)');
    glow.addColorStop(1, 'rgba(239,68,68,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, 9 * dpr, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ff3b3b';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2 * dpr, 0, Math.PI * 2);
    ctx.fill();

    // Tactical scope telemetry readout near bottom edge of lens
    const cycling = p && (p.boltTimer > 0 || p.fireCooldown > 0.05);
    ctx.font = `700 ${10 * dpr}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = cycling ? 'rgba(251,191,36,0.9)' : 'rgba(56,235,210,0.85)';
    ctx.fillText(cycling ? 'CYCLING BOLT' : '6.0x  READY', cx, cy + rad * 0.78);
    ctx.restore();

    // Machined metallic scope ring bevel
    ctx.strokeStyle = 'rgba(148,163,184,0.28)';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  _drawFPVAvionics(ctx, w, h, dpr) {
    const d = this.drone;
    if (!d) return;
    const cx = w * 0.5, cy = h * 0.5, hudCol = 'rgba(56,235,210,0.85)';
    ctx.save();
    ctx.strokeStyle = 'rgba(56,235,210,0.45)'; ctx.lineWidth = 2 * dpr;
    const pad = 28 * dpr, bl = 26 * dpr;
    [[pad, pad, 1, 1], [w - pad, pad, -1, 1], [pad, h - pad, 1, -1], [w - pad, h - pad, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.beginPath(); ctx.moveTo(x, y + sy * bl); ctx.lineTo(x, y); ctx.lineTo(x + sx * bl, y); ctx.stroke();
    });

    if (this.perspective === 'fps') {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-d.roll);
      const pitchPx = d.pitch * RAD2DEG * 4.2 * dpr;
      ctx.strokeStyle = 'rgba(56,235,210,0.55)'; ctx.lineWidth = 1.6 * dpr;
      ctx.font = `600 ${11 * dpr}px monospace`; ctx.fillStyle = hudCol;
      ctx.beginPath(); ctx.moveTo(-110 * dpr, pitchPx); ctx.lineTo(-42 * dpr, pitchPx); ctx.moveTo(42 * dpr, pitchPx); ctx.lineTo(110 * dpr, pitchPx); ctx.stroke();
      [-30, -15, 15, 30].forEach((deg) => {
        const y = pitchPx - deg * 4.2 * dpr; if (Math.abs(y) > h * 0.3) return;
        ctx.beginPath(); ctx.moveTo(-58 * dpr, y); ctx.lineTo(-32 * dpr, y); ctx.moveTo(32 * dpr, y); ctx.lineTo(58 * dpr, y); ctx.stroke();
        ctx.fillText(`${deg > 0 ? '+' : ''}${deg}`, 64 * dpr, y + 4 * dpr);
      });
      ctx.restore();
    }

    const headingDeg = ((d.yaw * RAD2DEG) % 360 + 360) % 360, tapeW = 240 * dpr, tapeY = 84 * dpr;
    ctx.fillStyle = 'rgba(15,23,42,0.45)'; ctx.fillRect(cx - tapeW * 0.5, tapeY - 12 * dpr, tapeW, 24 * dpr);
    ctx.strokeStyle = hudCol; ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath(); ctx.moveTo(cx - tapeW * 0.5, tapeY + 12 * dpr); ctx.lineTo(cx + tapeW * 0.5, tapeY + 12 * dpr); ctx.stroke();
    ctx.font = `700 ${11 * dpr}px monospace`; ctx.textAlign = 'center';
    const cardinals = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (let deg = 0; deg < 360; deg += 15) {
      const diff = ((deg - headingDeg + 540) % 360) - 180;
      if (Math.abs(diff) > 55) continue;
      ctx.fillStyle = cardinals[deg] ? '#38bdf8' : hudCol;
      ctx.fillText(cardinals[deg] || `${deg}`, cx + (diff / 55) * (tapeW * 0.48), tapeY + 4 * dpr);
    }

    const spd = Math.round(Math.hypot(d.vx, d.vy, d.vz) * 3.6), alt = Math.round(d.y);
    ctx.font = `700 ${12 * dpr}px monospace`; ctx.fillStyle = hudCol;
    ctx.textAlign = 'right'; ctx.fillText(`SPD ${String(spd).padStart(3, '0')} KM/H`, cx - 145 * dpr, cy + 4 * dpr);
    ctx.textAlign = 'left'; ctx.fillText(`ALT ${String(alt).padStart(2, '0')} M`, cx + 145 * dpr, cy + 4 * dpr);

    const drawBracket = (t, name, ty, isPeer) => {
      const sc = projectToScreen(vec3(t.x, ty, t.z), this.lastViewProj, w, h);
      if (!sc || !sc.inView) return;
      const dist = Math.round(v3Dist(d, vec3(t.x, ty, t.z)));
      const isLock = t === this.lockTarget, locked = isLock && this.lockProgress >= 0.99;
      const size = clamp((240 / Math.max(dist, 6)) * dpr, 16 * dpr, 44 * dpr);
      ctx.save(); ctx.translate(sc.x, sc.y); if (isLock) ctx.rotate(this.lockProgress * Math.PI * 0.25);
      ctx.strokeStyle = locked ? '#ef4444' : (isLock ? '#fbbf24' : (isPeer ? '#34d399' : 'rgba(248,113,113,0.72)'));
      ctx.lineWidth = (isLock ? 2.5 : 1.6) * dpr;
      ctx.strokeRect(-size * 0.5, -size * 0.5, size, size);
      ctx.restore();
      ctx.font = `700 ${10.5 * dpr}px monospace`; ctx.textAlign = 'center';
      ctx.fillStyle = locked ? '#ef4444' : (isPeer ? '#34d399' : '#f8fafc');
      ctx.fillText(`${name} ${dist}m`, sc.x, sc.y - size * 0.5 - 6 * dpr);
      if (locked) { ctx.fillStyle = '#ef4444'; ctx.fillText('LOCKED [RMB]', sc.x, sc.y + size * 0.5 + 14 * dpr); }
      const bw = 36 * dpr, bh = 4 * dpr;
      ctx.fillStyle = 'rgba(15,23,42,0.7)'; ctx.fillRect(sc.x - bw * 0.5, sc.y - size * 0.5 - 20 * dpr, bw, bh);
      ctx.fillStyle = isPeer ? '#34d399' : '#ef4444';
      ctx.fillRect(sc.x - bw * 0.5, sc.y - size * 0.5 - 20 * dpr, bw * clamp(t.hp / Math.max(t.maxHp, 1), 0, 1), bh);
    };

    for (const t of (this.mode === 'drone' ? this.enemyDrones : this.bots)) {
      if (t.alive && this._areHostile(d, t)) drawBracket(t, t.name, this.mode === 'drone' ? t.y : t.y + 1, false);
    }
    for (const peer of this.net.peers.values()) {
      if (peer.smooth && peer.smooth.alive && this._areHostile(d, peer.smooth)) {
        drawBracket(peer.smooth, `[P] ${peer.name}`, peer.smooth.isDrone ? peer.smooth.y : peer.smooth.y + 1, true);
      }
    }
    ctx.restore();
  }

  _drawEnemyBars(ctx, w, h, dpr) {
    const drawTag = (ent, name, col, isAlly = false) => {
      const targetPt = vec3(ent.x, ent.y + 1.55, ent.z);
      const to = v3Sub(targetPt, this.camPos), dist = v3Len(to);
      if (dist < 0.8 || dist > (isAlly ? 75 : 58)) return;
      if (!isAlly && this._raycastWorld(this.camPos, v3Scale(to, 1 / dist), dist) < dist - 0.8) return;
      const sc = projectToScreen(vec3(ent.x, ent.y + 2.24, ent.z), this.lastViewProj, w, h);
      if (!sc || !sc.inView) return;
      const bw = 42 * dpr, bh = 5 * dpr;
      ctx.fillStyle = 'rgba(15,23,42,0.72)'; ctx.fillRect(sc.x - bw * 0.5, sc.y, bw, bh);
      ctx.fillStyle = col; ctx.fillRect(sc.x - bw * 0.5, sc.y, bw * clamp(ent.hp / Math.max(ent.maxHp, 1), 0, 1), bh);
      ctx.font = `700 ${10 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.fillStyle = isAlly ? '#7dd3fc' : '#f8fafc';
      ctx.fillText(name, sc.x, sc.y - 4 * dpr);
    };

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const ally = this.isTeamMode() && this.player && bot.team === this.player.team;
      const c4Tag = (this.isBombMode() && this.bombMatch && this.bombMatch.carrierId === bot.id && ally) ? ' [C4]' : '';
      drawTag(bot, ally ? `[友] ${bot.name}${c4Tag}` : bot.name, ally ? '#38bdf8' : '#ef4444', ally);
    }
    for (const peer of this.net.peers.values()) {
      if (peer.smooth && peer.smooth.alive) {
        const ally = this.isTeamMode() && this.player && peer.smooth.team === this.player.team;
        drawTag(peer.smooth, ally ? `[友] ${peer.name}` : `[P] ${peer.name}`, ally ? '#38bdf8' : '#34d399', ally);
      }
    }
  }

  _drawCrosshair(ctx, cx, cy, dpr) {
    const gap = (6 + this.crosshairSpread * 0.45) * dpr, len = 9 * dpr;
    const col = this.isPilotingDrone() ? '#2dd4bf' : '#ffffff';
    const lines = () => {
      ctx.beginPath();
      ctx.moveTo(cx - gap - len, cy); ctx.lineTo(cx - gap, cy);
      ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + gap + len, cy);
      ctx.moveTo(cx, cy - gap - len); ctx.lineTo(cx, cy - gap);
      ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + gap + len);
      ctx.stroke();
    };
    ctx.save();
    ctx.strokeStyle = 'rgba(15,23,42,0.75)'; ctx.lineWidth = 4 * dpr; lines();
    ctx.strokeStyle = col; ctx.lineWidth = 2 * dpr; lines();
    ctx.fillStyle = col; ctx.fillRect(cx - 1.5 * dpr, cy - 1.5 * dpr, 3 * dpr, 3 * dpr);
    ctx.restore();
  }

  _drawHitmarker(ctx, cx, cy, dpr) {
    const hm = this.hitmarker;
    if (!hm || hm.timer <= 0) return;
    const maxT = hm.maxTimer || 0.22;
    const t = clamp(hm.timer / maxT, 0, 1); // 1 -> 0
    const prog = 1 - t; // 0 -> 1
    // Fast initial punch-out then tighten
    const pop = prog < 0.22 ? lerp(1.55, 1.0, prog / 0.22) : 1.0;
    const a = clamp(t * 1.45, 0, 1);

    const isKill = !!hm.kill;
    const isHead = !!hm.headshot;
    const inner = (isKill ? 6.5 : 4.5) * dpr * pop;
    const outer = (isKill ? 17.5 : (isHead ? 15.0 : 12.0)) * dpr * pop;
    const strokeCol = isKill
      ? `rgba(248,68,68,${a})`
      : (isHead ? `rgba(251,191,36,${a})` : `rgba(255,255,255,${a})`);

    const drawX = () => {
      ctx.beginPath();
      ctx.moveTo(cx - outer, cy - outer); ctx.lineTo(cx - inner, cy - inner);
      ctx.moveTo(cx + outer, cy - outer); ctx.lineTo(cx + inner, cy - inner);
      ctx.moveTo(cx - outer, cy + outer); ctx.lineTo(cx - inner, cy + inner);
      ctx.moveTo(cx + outer, cy + outer); ctx.lineTo(cx + inner, cy + inner);
      ctx.stroke();
    };

    ctx.save();
    ctx.lineCap = 'round';
    // Dark outline so hitmarker pops clearly over bright scope or flashes
    ctx.strokeStyle = `rgba(8,12,20,${a * 0.85})`;
    ctx.lineWidth = (isKill ? 5.6 : 4.4) * dpr;
    drawX();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = (isKill ? 3.2 : (isHead ? 2.8 : 2.4)) * dpr;
    drawX();

    // Expanding shock-ring on headshot or kill!
    if (isKill) {
      const ringR = lerp(8, 28, 1 - (1 - prog) * (1 - prog)) * dpr;
      ctx.strokeStyle = `rgba(248,113,113,${a * 0.82})`;
      ctx.lineWidth = 2.2 * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
    } else if (isHead) {
      const ringR = lerp(7, 20, 1 - (1 - prog) * (1 - prog)) * dpr;
      ctx.strokeStyle = `rgba(251,191,36,${a * 0.78})`;
      ctx.lineWidth = 1.8 * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawMinimap(ctx, dpr) {
    const size = 158 * dpr;
    const ox = 16 * dpr;
    const oy = 16 * dpr;
    const halfMap = this.map.playHalf || this.map.halfSize;
    const spanMap = halfMap * 2;
    const active = this.isPilotingDrone() ? this.drone : (this.player && this.player.alive ? this.player : this._getSpectateTarget());
    const cxWorld = active ? active.x : 0;
    const czWorld = active ? active.z : 0;

    // Player-centered 220m x 220m tactical radar view (high detail on a 400m x 400m city!)
    const radarRange = 110; // half-width in meters (220m total span)
    const scale = size / (radarRange * 2);
    const toMX = (x) => ox + size * 0.5 + (x - cxWorld) * scale;
    const toMZ = (z) => oy + size * 0.5 + (z - czWorld) * scale;
    const clampR = (mx, mz) => ({
      x: clamp(mx, ox + 8 * dpr, ox + size - 8 * dpr),
      z: clamp(mz, oy + 8 * dpr, oy + size - 8 * dpr),
    });

    ctx.save();
    ctx.fillStyle = 'rgba(10,16,28,0.86)';
    ctx.fillRect(ox, oy, size, size);

    // Clip to radar viewport and blit pre-baked static map blueprint (zero per-frame box loop!)
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, size, size);
    ctx.clip();

    if (this.minimapCanvas) {
      const cacheSize = this.minimapCanvas.width;
      const dx = ox + size * 0.5 - (cxWorld + halfMap) * scale;
      const dz = oy + size * 0.5 - (czWorld + halfMap) * scale;
      ctx.drawImage(this.minimapCanvas, 0, 0, cacheSize, cacheSize, dx, dz, spanMap * scale, spanMap * scale);
    }

    // Subtle radar range ring
    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.arc(ox + size * 0.5, oy + size * 0.5, size * 0.28, 0, Math.PI * 2);
    ctx.stroke();

    if (this.mode === 'drone') {
      for (const ring of this.map.boostRings) {
        if (ring.cooldown > 0) continue;
        const rx = toMX(ring.x), rz = toMZ(ring.z);
        if (rx < ox - 6 || rx > ox + size + 6 || rz < oy - 6 || rz > oy + size + 6) continue;
        ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath(); ctx.arc(rx, rz, 3.5 * dpr, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // Bomb Sites A & B + C4 (clamped to radar edge if off-radar so players always know direction!)
    if (this.isBombMode() && this.map.bombSites) {
      ctx.font = `900 ${10 * dpr}px monospace`;
      ctx.textAlign = 'center';
      for (const site of this.map.bombSites) {
        const pt = clampR(toMX(site.x), toMZ(site.z));
        ctx.fillStyle = 'rgba(245,158,11,0.34)';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.3 * dpr;
        ctx.fillRect(pt.x - 7 * dpr, pt.z - 7 * dpr, 14 * dpr, 14 * dpr);
        ctx.strokeRect(pt.x - 7 * dpr, pt.z - 7 * dpr, 14 * dpr, 14 * dpr);
        ctx.fillStyle = '#fde68a';
        ctx.fillText(site.id, pt.x, pt.z + 3.5 * dpr);
      }
      const bm = this.bombMatch;
      if (bm && bm.bombPos && (bm.bombState === 'dropped' || bm.bombState === 'planted')) {
        const pt = clampR(toMX(bm.bombPos.x), toMZ(bm.bombPos.z));
        ctx.fillStyle = bm.bombState === 'planted' ? (Math.sin(this.time * 12) > 0 ? '#ef4444' : '#fbbf24') : '#fbbf24';
        ctx.beginPath(); ctx.arc(pt.x, pt.z, 4.5 * dpr, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Bots & Drones (allies clamped softly to edge; enemies shown within radar range)
    for (const e of (this.mode === 'drone' ? this.enemyDrones : this.bots)) {
      if (!e.alive) continue;
      const ally = this.isTeamMode() && this.player && e.team === this.player.team;
      let mx = toMX(e.x), mz = toMZ(e.z);
      if (mx < ox || mx > ox + size || mz < oy || mz > oy + size) {
        if (!ally) continue;
        const c = clampR(mx, mz);
        mx = c.x; mz = c.z;
      }
      ctx.fillStyle = ally ? '#38bdf8' : '#ef4444';
      ctx.beginPath(); ctx.arc(mx, mz, (ally ? 3.5 : 3.2) * dpr, 0, Math.PI * 2); ctx.fill();
    }
    for (const peer of this.net.peers.values()) {
      if (!peer.smooth || !peer.smooth.alive) continue;
      const ally = this.isTeamMode() && this.player && peer.smooth.team === this.player.team;
      const mx = toMX(peer.smooth.x), mz = toMZ(peer.smooth.z);
      if (mx < ox || mx > ox + size || mz < oy || mz > oy + size) continue;
      ctx.fillStyle = ally ? '#38bdf8' : '#34d399';
      ctx.beginPath(); ctx.arc(mx, mz, 3.8 * dpr, 0, Math.PI * 2); ctx.fill();
    }

    // Active player centered arrow & FOV cone
    if (active && active.alive) {
      const px = ox + size * 0.5, pz = oy + size * 0.5;
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath(); ctx.moveTo(px, pz);
      ctx.arc(px, pz, 24 * dpr, active.yaw - Math.PI * 0.5 - 0.52, active.yaw - Math.PI * 0.5 + 0.52);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(px, pz, 4.2 * dpr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Radar border + N compass label
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeRect(ox, oy, size, size);
    ctx.font = `800 ${9.5 * dpr}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(248,250,252,0.75)';
    ctx.fillText('N', ox + size * 0.5, oy + 11 * dpr);

    // Current District Zone Readout right below minimap
    const distZone = this._getDistrictAt(cxWorld, czWorld);
    if (distZone) {
      const by = oy + size + 5 * dpr;
      const bh = 22 * dpr;
      ctx.fillStyle = 'rgba(15,23,42,0.82)';
      ctx.fillRect(ox, by, size, bh);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1 * dpr;
      ctx.strokeRect(ox, by, size, bh);
      ctx.fillStyle = distZone.color || '#38bdf8';
      ctx.fillRect(ox, by, 3.5 * dpr, bh);
      ctx.font = `700 ${11 * dpr}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${distZone.name}`, ox + 9 * dpr, by + 14.5 * dpr);
      ctx.font = `600 ${9 * dpr}px monospace`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`${Math.round(cxWorld)},${Math.round(czWorld)}`, ox + size - 6 * dpr, by + 14.5 * dpr);
    }
    ctx.restore();
  }

  _getFfaRank() {
    let rank = 1;
    for (const b of this.bots) {
      if (b.kills > this.kills || (b.kills === this.kills && (b.score || 0) > this.score)) rank++;
    }
    for (const peer of this.net.peers.values()) {
      if ((peer.kills || 0) > this.kills) rank++;
    }
    return rank;
  }

  // ===== DOM HUD & OVERLAYS =====
  _updateDOMHUD() {
    const isTeam = this.isTeamMode();
    const isBomb = this.isBombMode();
    const bm = this.bombMatch;

    this.dom.hudTeamBar?.classList.toggle('hidden', !isTeam);
    this.dom.hudTeamDivider?.classList.toggle('hidden', !isTeam);

    if (this.mode === 'tdm') {
      this.dom.hudBlueLabel.textContent = this.playerTeam === 'blue' ? '蓝队(你)' : '蓝队';
      this.dom.hudRedLabel.textContent = this.playerTeam === 'red' ? '红队(你)' : '红队';
      this.dom.hudBlueScore.textContent = `${this.teamScores.blue}`;
      this.dom.hudRedScore.textContent = `${this.teamScores.red}`;
      this.dom.hudTeamMeta.textContent = `目标 ${this.teamKillLimit}`;
    } else if (isBomb && bm) {
      const aliveB = this._getAliveByTeam('blue').length;
      const aliveR = this._getAliveByTeam('red').length;
      this.dom.hudBlueLabel.textContent = this.playerTeam === 'blue' ? `防守(你)·活${aliveB}` : `防守·活${aliveB}`;
      this.dom.hudRedLabel.textContent = this.playerTeam === 'red' ? `进攻(你)·活${aliveR}` : `进攻·活${aliveR}`;
      this.dom.hudBlueScore.textContent = `${bm.blueRounds}`;
      this.dom.hudRedScore.textContent = `${bm.redRounds}`;
      this.dom.hudTeamMeta.textContent = `R${bm.round} · 抢${bm.winRounds}`;
    }

    // Timer display
    if (isBomb && bm) {
      const tVal = bm.phase === 'planted' ? bm.bombTimer : bm.phaseTimer;
      const mins = Math.floor(tVal / 60), secs = Math.floor(tVal % 60);
      if (this.dom.hudTimerLabel) this.dom.hudTimerLabel.textContent = bm.phase === 'planted' ? 'C4 倒计时' : (bm.phase === 'freeze' ? '准备' : 'ROUND');
      this.dom.hudTimer.textContent = bm.phase === 'planted'
        ? `${tVal.toFixed(1)}s`
        : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      this.dom.hudTimer.style.color = bm.phase === 'planted' ? '#f87171' : '#ffffff';
    } else {
      const mins = Math.floor(this.matchTime / 60), secs = Math.floor(this.matchTime % 60);
      if (this.dom.hudTimerLabel) this.dom.hudTimerLabel.textContent = 'TIME';
      this.dom.hudTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      this.dom.hudTimer.style.color = '#ffffff';
    }

    if (this.mode === 'ffa') {
      if (this.dom.hudScoreLabel) this.dom.hudScoreLabel.textContent = `排名 #${this._getFfaRank()}/${this.playerCount}`;
      this.dom.hudScore.textContent = `${this.kills} / ${this.ffaKillLimit}`;
    } else {
      if (this.dom.hudScoreLabel) this.dom.hudScoreLabel.textContent = 'SCORE';
      this.dom.hudScore.textContent = `${this.score}`;
    }
    this.dom.hudKD.textContent = `${this.kills} / ${this.deaths}`;

    const isDrone = this.isPilotingDrone();
    this.dom.hudModeChip.textContent = isDrone
      ? `${this.droneCfg.frame.name} · ${this.perspective.toUpperCase()}`
      : `${this.getModeLabel()} · ${this.perspective.toUpperCase()}`;

    // Bomb HUD bar, action progress bar & spectate banner
    if (this.dom.bombHudBar) {
      this.dom.bombHudBar.classList.toggle('hidden', !isBomb);
      if (isBomb && bm) {
        const planted = bm.bombState === 'planted';
        this.dom.bombHudBar.classList.toggle('planted', planted);
        if (bm.phase === 'freeze') {
          this.dom.bombStatusText.textContent = `第 ${bm.round} 回合准备中 (${Math.ceil(bm.phaseTimer)}s) · 按 1-4 可切换武器`;
        } else if (planted) {
          this.dom.bombStatusText.textContent = `⚠ C4 已安放于 ${bm.plantedSite} 区！剩余 ${bm.bombTimer.toFixed(1)}s · 防守方接近长按 [E] 拆除`;
        } else if (bm.bombState === 'dropped') {
          this.dom.bombStatusText.textContent = 'C4 已掉落！进攻方可前往拾取';
        } else if (bm.carrierId === 'player') {
          const inSite = this.player && this.player.alive && (this.map.bombSites || []).find((s) => Math.hypot(this.player.x - s.x, this.player.z - s.z) <= s.radius && Math.abs((this.player.y || 0) - (s.y || 0)) <= 2.4);
          this.dom.bombStatusText.textContent = inSite
            ? `已进入 ${inSite.id} 爆破点！停稳并长按 [E] 安放 C4`
            : '你正携带 C4 · 前往地图 A / B 点安放';
        } else {
          this.dom.bombStatusText.textContent = this.playerTeam === 'red'
            ? '队友正携带 C4 · 掩护其进入 A / B 点安放'
            : '防守 A / B 爆破点 · 阻止敌方安放 C4';
        }
      }
    }

    if (this.dom.bombActionWrap) {
      const showAction = isBomb && bm && bm.actionType && bm.actionProgress > 0;
      this.dom.bombActionWrap.classList.toggle('hidden', !showAction);
      if (showAction) {
        this.dom.bombActionLabel.textContent = bm.actionType === 'plant'
          ? `正在安放 C4 [${bm.actionSite?.id || ''}区] ... ${Math.round(bm.actionProgress * 100)}%`
          : `正在拆除 C4 ... ${Math.round(bm.actionProgress * 100)}%`;
        this.dom.bombActionFill.style.width = `${Math.round(bm.actionProgress * 100)}%`;
      }
    }

    if (this.dom.spectateBanner) {
      const spectating = isBomb && this.player && !this.player.alive;
      this.dom.spectateBanner.classList.toggle('hidden', !spectating);
      if (spectating) {
        const spec = this._getSpectateTarget();
        this.dom.spectateTitle.textContent = spec ? `观战队友：${spec.name} (HP ${Math.ceil(spec.hp)})` : '本回合已阵亡 · 观战战场中';
      }
    }

    if (isDrone && this.drone) {
      const d = this.drone, cfg = this.droneCfg;
      this.dom.hpFill.style.width = `${clamp((d.hp / d.maxHp) * 100, 0, 100)}%`;
      this.dom.hpText.textContent = `${Math.ceil(d.hp)}`;
      this.dom.subBarLabel.textContent = this.killstreakDroneTimer > 0
        ? `无人机剩余 ${Math.ceil(this.killstreakDroneTimer)}s`
        : (d.overdriveTimer > 0 ? `量子过载剩余 ${d.overdriveTimer.toFixed(1)}s` : (d.shieldTimer > 0 ? `纳米护盾 ${d.shieldTimer.toFixed(1)}s` : '氮气 BOOST'));
      this.dom.subBarFill.style.width = `${d.overdriveTimer > 0 ? 100 : d.boost}%`;
      this.dom.speedVal.textContent = `${Math.round(Math.hypot(d.vx, d.vy, d.vz) * 3.6)} KM/H`;
      this.dom.weaponName.textContent = d.overheated ? '武器过热冷却中...' : `${cfg.primary.name} + ${cfg.ordnance.short}`;
      this.dom.ammoMain.textContent = d.overheated ? 'COOL' : `${Math.round(100 - d.heat)}%`;
      this.dom.ammoSub.textContent = `${cfg.ordnance.short} ${d.missiles}/${cfg.ordnance.maxAmmo} · ${cfg.core.name.slice(0, 4)} ${d.coreCooldown > 0 ? Math.ceil(d.coreCooldown) + 's' : '[E]'}`;
    } else if (this.player) {
      const p = this.player, w = INFANTRY_WEAPONS[p.weaponId];
      this.dom.hpFill.style.width = `${clamp((p.hp / p.maxHp) * 100, 0, 100)}%`;
      this.dom.hpText.textContent = `${Math.ceil(p.hp)}`;
      if (isBomb && bm) {
        this.dom.subBarLabel.textContent = bm.carrierId === 'player'
          ? '携带 C4 · 到 A/B 点长按 E 安放'
          : (this.playerTeam === 'blue' ? '防守任务 · 阻止爆破 / E 拆包' : '掩护 C4 携带者进攻包点');
        this.dom.subBarFill.style.width = bm.carrierId === 'player' ? '100%' : '50%';
      } else {
        this.dom.subBarLabel.textContent = this.droneStreakReady ? '连杀奖励：按 Q 召唤改装无人机！' : `无人机连杀充能 (${this.streak % 3}/3)`;
        this.dom.subBarFill.style.width = `${this.droneStreakReady ? 100 : ((this.streak % 3) / 3) * 100}%`;
      }
      this.dom.speedVal.textContent = `${Math.round(Math.hypot(p.vx, p.vz) * 10)} SPD`;
      this.dom.weaponName.textContent = w.name;
      this.dom.ammoMain.textContent = p.reloading ? '换弹中' : `${p.ammo}`;
      this.dom.ammoSub.textContent = `/ ${w.magSize}  [1-4 切枪 · V 视角]`;
    }
  }

  _updateKillFeedDOM() {
    this.dom.killFeed.innerHTML = this.killFeed.map((item) => `
      <div class="kf-row ${item.isPlayer ? 'kf-you' : ''}">
        <span class="kf-k">${item.killer}</span>
        <span class="kf-w">[${item.weaponLabel}]</span>
        <span class="kf-v">${item.victim}</span>
      </div>
    `).join('');
  }

  _updateControlBadge() {
    if (!this.dom.controlBadge) return;
    this.dom.controlBadge.textContent = this.pointerLocked
      ? '鼠标已锁定 (ESC 暂停 · V 切FPS/TPS · TAB 战绩榜)'
      : '光标自由转向模式 (点击画面锁定鼠标 · 方向键/边缘可360°转向 · V切视角)';
    this.dom.controlBadge.classList.toggle('fallback', !this.pointerLocked);
  }

  _syncMenuUI() {
    this.dom.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === this.mode));
    this.dom.mapBtns.forEach((b) => b.classList.toggle('active', b.dataset.map === this.mapId));
    this.dom.perspBtns.forEach((b) => b.classList.toggle('active', b.dataset.persp === this.perspective));
    this.dom.weaponBtns.forEach((b) => b.classList.toggle('active', b.dataset.weapon === this.weaponId));

    const isTeam = this.isTeamMode();
    (this.dom.countBtns || []).forEach((b) => {
      const c = parseInt(b.dataset.count, 10);
      b.classList.toggle('active', c === this.playerCount);
      b.textContent = isTeam ? `${c / 2}v${c / 2}` : `${c}人`;
    });

    if (this.dom.countHint) {
      const half = Math.floor(this.playerCount / 2);
      if (this.mode === 'tdm') this.dom.countHint.textContent = `(红蓝均分 ${half}v${half} · 共${this.playerCount}人)`;
      else if (this.mode === 'bomb') this.dom.countHint.textContent = `(爆破对抗 ${half}v${half} · 共${this.playerCount}人)`;
      else if (this.mode === 'ffa') this.dom.countHint.textContent = `(全员混战 · 共${this.playerCount}人)`;
      else this.dom.countHint.textContent = `(空战对抗 · 含${this.playerCount - 1}架敌机)`;
    }

    if (this.dom.teamSelectWrap) {
      this.dom.teamSelectWrap.classList.toggle('hidden', !isTeam);
      (this.dom.teamBtns || []).forEach((b) => b.classList.toggle('active', b.dataset.team === this.playerTeam));
      if (this.mode === 'bomb') {
        if (this.dom.teamBlueTitle) this.dom.teamBlueTitle.textContent = '防守方 · 保卫者 (CT)';
        if (this.dom.teamBlueDesc) this.dom.teamBlueDesc.textContent = '守卫 A/B 点 · 长按 E 拆除 C4';
        if (this.dom.teamRedTitle) this.dom.teamRedTitle.textContent = '进攻方 · 潜伏者 (T)';
        if (this.dom.teamRedDesc) this.dom.teamRedDesc.textContent = '携带 C4 · 进入包点长按 E 安放';
      } else {
        if (this.dom.teamBlueTitle) this.dom.teamBlueTitle.textContent = '蓝队 BLUE';
        if (this.dom.teamBlueDesc) this.dom.teamBlueDesc.textContent = '突击阵营 · 北侧出生';
        if (this.dom.teamRedTitle) this.dom.teamRedTitle.textContent = '红队 RED';
        if (this.dom.teamRedDesc) this.dom.teamRedDesc.textContent = '突袭阵营 · 南侧出生';
      }
    }

    if (this.dom.loadoutSection) {
      const showInfantry = this.isInfantryMode();
      this.dom.loadoutSection.style.opacity = showInfantry ? '1' : '0.45';
      this.dom.loadoutSection.style.pointerEvents = showInfantry ? 'auto' : 'none';
    }
  }

  _updateOverlayVisibility() {
    this.dom.menuOverlay.classList.toggle('hidden', this.state !== 'menu');
    this.dom.pauseOverlay.classList.toggle('hidden', this.state !== 'paused');
    this.dom.gameoverOverlay.classList.toggle('hidden', this.state !== 'gameover');
    this.dom.hudLayer.classList.toggle('hidden', this.state !== 'playing');
    document.getElementById('editor-overlay')?.classList.toggle('hidden', this.state !== 'editor');
    document.getElementById('btn-return-editor')?.classList.toggle('hidden', !this.playtestReturnToEditor);
    this.dom.scoreboardModal.classList.add('hidden');
    this._updateControlBadge();
    this._onPeerChange();
  }

  _renderScoreboard() {
    if (this.dom.scoreboardTitle) {
      this.dom.scoreboardTitle.textContent = `${this.getModeLabel()} · 实时战绩榜 (${this.playerCount}人局 · 按住 TAB 查看)`;
    }

    if (this.isTeamMode()) {
      const bm = this.bombMatch;
      const blueRows = [];
      const redRows = [];
      const pushRow = (r) => (r.team === 'blue' ? blueRows : redRows).push(r);

      pushRow({
        team: this.playerTeam,
        name: `${this.net.playerName} (你)`,
        kills: this.kills,
        deaths: this.deaths,
        score: this.score,
        alive: this.player ? this.player.alive : true,
        hasC4: !!(bm && bm.bombState === 'carried' && bm.carrierId === 'player'),
        cls: 'sb-you',
      });

      for (const peer of this.net.peers.values()) {
        const pt = peer.smooth?.team || peer.state?.team || 'red';
        pushRow({
          team: pt,
          name: `[在线] ${peer.name}`,
          kills: peer.kills || 0,
          deaths: peer.deaths || 0,
          score: peer.score || 0,
          alive: peer.smooth ? peer.smooth.alive : true,
          hasC4: false,
          cls: 'sb-peer',
        });
      }

      for (const b of this.bots) {
        pushRow({
          team: b.team,
          name: b.name,
          kills: b.kills,
          deaths: b.deaths,
          score: b.score || 0,
          alive: b.alive,
          hasC4: !!(bm && bm.bombState === 'carried' && bm.carrierId === b.id),
          cls: b.team === 'blue' ? 'sb-blue' : 'sb-red',
        });
      }

      blueRows.sort((a, b) => b.kills - a.kills || b.score - a.score);
      redRows.sort((a, b) => b.kills - a.kills || b.score - a.score);

      const blueHeader = this.isBombMode()
        ? `防守方 · 保卫者 (胜 ${bm ? bm.blueRounds : 0} 局)`
        : `蓝队 BLUE (团队击杀 ${this.teamScores.blue})`;
      const redHeader = this.isBombMode()
        ? `进攻方 · 潜伏者 (胜 ${bm ? bm.redRounds : 0} 局)`
        : `红队 RED (团队击杀 ${this.teamScores.red})`;

      const renderTeam = (rows, tag) => rows.map((r) => `
        <tr class="${r.cls} ${this.isBombMode() && !r.alive ? 'sb-dead' : ''}">
          <td>${tag}${this.isBombMode() ? (r.alive ? ' · 存活' : ' · 阵亡') : ''}</td>
          <td>${r.name}${r.hasC4 ? '<span class="c4-badge">C4</span>' : ''}</td>
          <td>${r.kills}</td><td>${r.deaths}</td><td>${r.score}</td>
        </tr>
      `).join('');

      this.dom.scoreboardBody.innerHTML = `
        <tr class="sb-section sb-sec-blue"><td colspan="5">${blueHeader}</td></tr>
        ${renderTeam(blueRows, '蓝')}
        <tr class="sb-section sb-sec-red"><td colspan="5">${redHeader}</td></tr>
        ${renderTeam(redRows, '红')}
      `;
      return;
    }

    // FFA & Drone ranked scoreboard
    const rows = [{ name: `${this.net.playerName} (你)`, score: this.score, kills: this.kills, deaths: this.deaths, cls: 'sb-you' }];
    for (const peer of this.net.peers.values()) {
      rows.push({ name: `[在线] ${peer.name}`, score: peer.score || 0, kills: peer.kills || 0, deaths: peer.deaths || 0, cls: 'sb-peer' });
    }
    for (const e of (this.mode === 'drone' ? this.enemyDrones : this.bots)) {
      rows.push({ name: e.name, score: e.score || 0, kills: e.kills, deaths: e.deaths, cls: '' });
    }
    rows.sort((a, b) => (this.mode === 'ffa' ? (b.kills - a.kills || b.score - a.score) : (b.score - a.score)));
    this.dom.scoreboardBody.innerHTML = rows.map((r, i) => `
      <tr class="${r.cls}"><td>#${i + 1}</td><td>${r.name}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.score}</td></tr>
    `).join('');
  }

  _finishMatch() {
    this.state = 'gameover';
    this.audio.updateDroneHum(false);
    if (document.pointerLockElement) document.exitPointerLock();
    const acc = this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0;
    const kd = this.deaths > 0 ? (this.kills / this.deaths).toFixed(2) : this.kills.toFixed(2);
    this.dom.endScore.textContent = `${this.score}`;
    this.dom.endKills.textContent = `${this.kills}`;
    this.dom.endKD.textContent = kd;
    this.dom.endAcc.textContent = `${acc}%`;
    this.dom.endStreak.textContent = `${this.bestStreak}`;

    let title = 'MATCH COMPLETE · 对局结束';
    let sub = '';

    if (this.mode === 'tdm') {
      const myScore = this.teamScores[this.playerTeam];
      const oppScore = this.teamScores[this.playerTeam === 'blue' ? 'red' : 'blue'];
      if (myScore > oppScore) title = 'VICTORY · 团队胜利!';
      else if (myScore < oppScore) title = 'DEFEAT · 遗憾落败';
      else title = 'DRAW · 势均力敌平局';
      sub = `最终比分：蓝队 ${this.teamScores.blue} : ${this.teamScores.red} 红队 (${this.playerCount}人团队竞技)`;
    } else if (this.mode === 'bomb' && this.bombMatch) {
      const bm = this.bombMatch;
      const myR = this.playerTeam === 'blue' ? bm.blueRounds : bm.redRounds;
      const oppR = this.playerTeam === 'blue' ? bm.redRounds : bm.blueRounds;
      title = myR >= oppR ? 'VICTORY · 爆破胜利!' : 'DEFEAT · 爆破落败';
      sub = `最终回合比：防守方 ${bm.blueRounds} : ${bm.redRounds} 进攻方 (${this.playerCount}人爆破模式)`;
    } else if (this.mode === 'ffa') {
      const rank = this._getFfaRank();
      title = rank === 1 ? 'CHAMPION · 个人竞技冠军!' : `RANK #${rank} · 个人竞技结束`;
      sub = `最终排名：第 ${rank} 名 / 共 ${this.playerCount} 人 · 个人击杀 ${this.kills}`;
    } else {
      title = this.score >= SCORE_LIMIT ? 'VICTORY · 制空霸主!' : 'MATCH COMPLETE · 空战结束';
      sub = `FPV 无人机空战 (${this.playerCount}机规模)`;
    }

    this.dom.endTitle.textContent = title;
    if (this.dom.endSub) this.dom.endSub.textContent = sub;
    this._updateOverlayVisibility();
  }
}
