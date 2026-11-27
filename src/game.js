import {
  DEG2RAD, RAD2DEG, clamp, lerp, damp,
  vec3, v3Add, v3Sub, v3Scale, v3Dot, v3Len, v3Dist, v3Norm,
  mat4Perspective, mat4LookAt, mat4Multiply, projectToScreen,
  rayIntersectAABB, forwardFromYawPitch, rightFromYaw,
} from './math.js';
import { SoundEngine } from './audio.js';
import { VoxelRenderer } from './renderer.js';
import { buildMap, TEX } from './maps.js';
import {
  INFANTRY_WEAPONS, WEAPON_ORDER, DRONE_SPECS,
  DEFAULT_DRONE_LOADOUT, computeDroneConfig,
} from './weapons.js';
import { NetworkManager } from './network.js';

const BOT_NAMES = ['VIPER', 'KRAKEN', 'PHANTOM', 'ECHO-7', 'NOVA', 'BLITZ', 'GHOST'];
const MATCH_DURATION = 180;
const SCORE_LIMIT = 2500;
const STORAGE_KEY = 'voxel_strike_drone_loadout_v2';

export class VoxelStrikeGame {
  constructor(dom) {
    this.dom = dom;
    this.renderer = new VoxelRenderer(dom.glCanvas);
    this.hudCanvas = dom.hudCanvas;
    this.hudCtx = dom.hudCanvas.getContext('2d');
    this.audio = new SoundEngine();

    // Configurable settings
    this.mode = 'classic';       // 'classic' | 'drone'
    this.mapId = 'sandstorm';    // 'sandstorm' | 'skyline' | 'cargo' | 'canyon'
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
    this.state = 'menu';         // 'menu' | 'playing' | 'paused' | 'gameover'
    this.pointerLocked = false;
    this.pointerLockFailed = false;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.mouseNormX = 0;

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
    this.hitmarker = { timer: 0, headshot: false, kill: false };
    this.screenShake = 0;
    this.damageFlash = 0;
    this.empFlash = 0;
    this.crosshairSpread = 0;

    this.lockTarget = null;
    this.lockProgress = 0;
    this.lockBeepTimer = 0;
    this.lastViewProj = new Float32Array(16);

    this.loadMap(this.mapId);
    this._bindEvents();
    this._syncMenuUI();
    this._syncGarageUI();

    this._lastTs = performance.now();
    requestAnimationFrame((ts) => this._loop(ts));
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
    this.map = buildMap(mapId);
    this.renderer.buildStaticWorld(this.map.boxes);
  }

  startMatch() {
    this.audio.init();
    this.loadMap(this.mapId);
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

    this.tracers = [];
    this.missiles = [];
    this.particles = [];
    this.empWaves = [];
    this.floatingTexts = [];
    this.damageIndicators = [];
    this.killFeed = [];
    this.banner.timer = 0;
    this.damageFlash = 0;
    this.empFlash = 0;
    this.screenShake = 0;

    this._spawnPlayer();
    this._spawnPlayerDrone(true);

    this.bots = [];
    this.enemyDrones = [];

    const spawnAI = !this.net.connected || this.fillBotsOnline;
    if (spawnAI) {
      if (this.mode === 'classic') {
        const count = this.net.connected ? 4 : 7;
        for (let i = 0; i < count; i++) this.bots.push(this._createBot(i));
      } else {
        const types = this.net.connected
          ? ['scout', 'gunship', 'interceptor', 'scout']
          : ['scout', 'scout', 'gunship', 'interceptor', 'scout', 'gunship', 'interceptor'];
        for (let i = 0; i < types.length; i++) this.enemyDrones.push(this._createEnemyDrone(i, types[i]));
      }
    }

    if (this.mode === 'classic') {
      this.showBanner(
        this.net.connected ? `联机经典对战 · 房间 ${this.net.roomId}` : '经典对战开始',
        '按 V 切FPS/TPS · SHIFT 滑铲跳 · 3连杀按 Q 召唤改装无人机',
        '#38bdf8',
        3.4
      );
    } else {
      const cfg = this.droneCfg;
      this.showBanner(
        `FPV 空战 · ${cfg.frame.name}`,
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

  _spawnPlayer() {
    const sp = this.map.infantrySpawns[Math.floor(Math.random() * this.map.infantrySpawns.length)];
    const w = INFANTRY_WEAPONS[this.weaponId];
    this.player = {
      x: sp.x, y: sp.y, z: sp.z,
      vx: 0, vy: 0, vz: 0,
      yaw: sp.yaw, pitch: 0,
      hp: w.maxHp, maxHp: w.maxHp,
      alive: true, respawnTimer: 0,
      onGround: false, crouching: false, sliding: false,
      slideTimer: 0, slideCooldown: 0, eyeHeight: 1.65, walkCycle: 0,
      weaponId: this.weaponId, ammo: w.magSize,
      reloading: false, reloadTimer: 0, fireCooldown: 0,
      recoilKick: 0, muzzleFlash: 0, adsAmount: 0, invuln: 1.2,
    };
  }

  _spawnPlayerDrone(resetPos = true) {
    const sp = this.map.droneSpawns[Math.floor(Math.random() * this.map.droneSpawns.length)];
    const cfg = computeDroneConfig(this.droneLoadout);
    this.droneCfg = cfg;
    this.drone = {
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

  _createBot(idx) {
    const sp = this.map.infantrySpawns[idx % this.map.infantrySpawns.length];
    const wId = WEAPON_ORDER[idx % WEAPON_ORDER.length];
    const w = INFANTRY_WEAPONS[wId];
    return {
      id: `bot_${idx}`, name: BOT_NAMES[idx % BOT_NAMES.length],
      x: sp.x + (Math.random() - 0.5) * 4, y: sp.y, z: sp.z + (Math.random() - 0.5) * 4,
      vx: 0, vy: 0, vz: 0, yaw: sp.yaw, pitch: 0,
      hp: w.maxHp, maxHp: w.maxHp, weaponId: wId, alive: true, respawnTimer: 0,
      onGround: false, walkCycle: Math.random() * 10,
      fireCooldown: 0.6 + Math.random() * 0.8, strafeDir: Math.random() > 0.5 ? 1 : -1,
      aiTimer: 0.5 + Math.random() * 1.5, jumpTimer: 1 + Math.random() * 2,
      muzzleFlash: 0, hurtFlash: 0, score: 0, kills: 0, deaths: 0,
      waypoint: vec3((Math.random() - 0.5) * 65, 0, (Math.random() - 0.5) * 65),
    };
  }

  _createEnemyDrone(idx, type) {
    const sp = this.map.droneSpawns[idx % this.map.droneSpawns.length];
    const spec = DRONE_SPECS[type];
    return {
      id: `edrone_${idx}`, name: `${spec.label}-${idx + 1}`, type,
      x: sp.x + (Math.random() - 0.5) * 10, y: sp.y + (Math.random() - 0.5) * 4, z: sp.z + (Math.random() - 0.5) * 10,
      vx: 0, vy: 0, vz: 0, yaw: Math.random() * Math.PI * 2, pitch: 0, roll: 0, rotorAngle: Math.random() * 6,
      hp: spec.hp, maxHp: spec.hp, radius: spec.radius, alive: true, respawnTimer: 0, stunTimer: 0,
      fireCooldown: 0.8 + Math.random() * 1.2, aiTimer: 0.5 + Math.random() * 2,
      orbitDir: Math.random() > 0.5 ? 1 : -1, hurtFlash: 0, score: 0, kills: 0, deaths: 0,
    };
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
      if (active && active.alive && v3Dist(active, msg) <= (msg.radius || 15)) {
        this._damagePlayer(msg.dmg || 35, msg, msg.fromName || 'RIVAL');
      }
    } else if (msg.type === 'hit') {
      if (msg.targetId === this.net.localId) {
        this._damagePlayer(msg.dmg || 20, msg.attackerPos, msg.fromName || 'RIVAL', msg.from);
      }
    } else if (msg.type === 'kill') {
      const peer = this.net.peers.get(msg.from);
      if (peer) { peer.kills = (peer.kills || 0) + 1; peer.score = (peer.score || 0) + 150; }
      this.addKillFeed(msg.fromName || 'RIVAL', msg.weaponLabel || '击杀', msg.victimName || 'PILOT', false);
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

      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.state === 'playing') this.pauseGame();
        else if (this.state === 'paused') this.resumeGame();
        return;
      }
      if (this.state !== 'playing') return;

      if (e.code === 'KeyV') this.togglePerspective();
      else if (e.code === 'KeyR' && !this.isPilotingDrone()) this._startReload();
      else if (e.code === 'Digit1' && this.mode === 'classic') this.switchWeapon('ar');
      else if (e.code === 'Digit2' && this.mode === 'classic') this.switchWeapon('sniper');
      else if (e.code === 'Digit3' && this.mode === 'classic') this.switchWeapon('smg');
      else if (e.code === 'Digit4' && this.mode === 'classic') this.switchWeapon('shotgun');
      else if (e.code === 'KeyQ') {
        if (this.mode === 'classic') this._toggleKillstreakDrone();
        else this.toggleFlightStyle();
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
      const adsSlow = !this.isPilotingDrone() && this.player ? lerp(1, 0.42, this.player.adsAmount) : 1;
      const sens = this.sensitivity * adsSlow;
      this._applyLookDelta(dx * sens, -dy * sens);
    });

    this.dom.glCanvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing') return;
      this.audio.init();
      if (!this.pointerLocked && !this.pointerLockFailed) this.requestLock();
      if (e.button === 0) { this.mouse.left = true; this.mouse.justLeft = true; }
      else if (e.button === 2) { this.mouse.right = true; this.mouse.justRight = true; }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    this.dom.glCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

    const bind = (el, fn) => el && el.addEventListener('click', fn);
    bind(this.dom.btnStart, () => this.startMatch());
    bind(this.dom.btnResume, () => this.resumeGame());
    bind(this.dom.btnRestart, () => this.startMatch());
    bind(this.dom.btnToMenu, () => this.returnToMenu());
    bind(this.dom.btnPlayAgain, () => this.startMatch());
    bind(this.dom.btnEndMenu, () => this.returnToMenu());
    bind(this.dom.btnTogglePersp, () => this.togglePerspective());
    bind(this.dom.btnSwitchModePause, () => {
      this.mode = this.mode === 'classic' ? 'drone' : 'classic';
      this._syncMenuUI();
      this.startMatch();
    });
    bind(this.dom.btnLaunchDrone, () => {
      this.mode = 'drone';
      this._syncMenuUI();
      this.startMatch();
    });

    // Lobby Tabs
    (this.dom.tabBtns || []).forEach((b) => {
      b.addEventListener('click', () => {
        this.lobbyTab = b.dataset.tab;
        this._syncLobbyTabs();
      });
    });

    // Mode, Map, Perspective, Weapon selectors
    this.dom.modeBtns.forEach((b) => b.addEventListener('click', () => {
      this.mode = b.dataset.mode;
      if (this.mode === 'drone' && this.mapId === 'sandstorm') this.loadMap('skyline');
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
    } else if (this.state === 'menu') {
      if (this.lobbyTab === 'garage') {
        // Close-up 3D showcase camera focused on the player's customized drone!
        const showcaseCenter = vec3(0, 15.5, 0);
        const angle = this.time * 0.55;
        this.camPos = vec3(Math.sin(angle) * 4.4, 16.7, Math.cos(angle) * 4.4);
        // Offset aim slightly right so the 3D drone sits cleanly on the left side next to the garage panel
        this.camYaw = Math.atan2(showcaseCenter.x - this.camPos.x, -(showcaseCenter.z - this.camPos.z)) + 0.34;
        this.camPitch = -0.22;
        this.camRoll = 0;
        this.currentFov = 58;
      } else {
        const angle = this.time * 0.22;
        const dist = 42;
        this.camPos = vec3(Math.sin(angle) * dist, 18 + Math.sin(this.time * 0.5) * 3, Math.cos(angle) * dist);
        this.camYaw = angle + Math.PI;
        this.camPitch = -0.32;
        this.camRoll = 0;
        this.currentFov = 70;
      }
    }

    this._renderScene(width, height, aspect);
    this._renderHUD(width, height);

    this.mouse.justLeft = false;
    this.mouse.justRight = false;
    requestAnimationFrame((t) => this._loop(t));
  }

  _updatePlaying(dt) {
    this.matchTime -= dt;
    if (this.matchTime <= 0 || this.score >= SCORE_LIMIT) {
      this.matchTime = Math.max(0, this.matchTime);
      this._finishMatch();
      return;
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

    if (this.mode === 'classic') this._updateBots(dt);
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
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) this._spawnPlayer();
      return;
    }

    const w = INFANTRY_WEAPONS[p.weaponId];
    p.invuln = Math.max(0, p.invuln - dt);
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    p.slideCooldown = Math.max(0, p.slideCooldown - dt);
    p.muzzleFlash = Math.max(0, p.muzzleFlash - dt * 14);
    p.recoilKick = damp(p.recoilKick, 0, 16, dt);

    if (p.reloading) {
      p.reloadTimer -= dt;
      if (p.reloadTimer <= 0) { p.reloading = false; p.ammo = w.magSize; }
    }

    const wantsAds = (this.mouse.right || this.keys['KeyX']) && !p.reloading;
    p.adsAmount = damp(p.adsAmount, wantsAds ? 1 : 0, 14, dt);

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

    if (wantsCrouch && p.onGround && !p.sliding && p.slideCooldown <= 0 && horizSpeed > 6.5) {
      p.sliding = true; p.slideTimer = 0.55; p.slideCooldown = 0.72;
      const dirX = mLen > 0.01 ? moveX : p.vx / horizSpeed;
      const dirZ = mLen > 0.01 ? moveZ : p.vz / horizSpeed;
      const boost = Math.min(horizSpeed + 7.2, 23.5);
      p.vx = dirX * boost; p.vz = dirZ * boost;
      this.audio.playSlide();
    }

    if (p.sliding) {
      p.slideTimer -= dt;
      if (p.slideTimer <= 0 || !wantsCrouch || !p.onGround) p.sliding = false;
    }
    p.crouching = wantsCrouch;

    const baseMaxSpeed = 12.6 * w.speedMult * lerp(1, 0.65, p.adsAmount);
    if (p.sliding) {
      const drag = Math.exp(-1.7 * dt); p.vx *= drag; p.vz *= drag;
    } else if (p.onGround) {
      const targetSpeed = p.crouching ? baseMaxSpeed * 0.62 : baseMaxSpeed;
      const tx = moveX * targetSpeed, tz = moveZ * targetSpeed;
      if (horizSpeed > targetSpeed && mLen > 0.01) {
        p.vx = damp(p.vx, tx, 4.2, dt); p.vz = damp(p.vz, tz, 4.2, dt);
      } else {
        const f = clamp(58 * dt * 0.22, 0, 1);
        p.vx = lerp(p.vx, tx, f); p.vz = lerp(p.vz, tz, f);
      }
    } else {
      p.vx += moveX * 18 * dt; p.vz += moveZ * 18 * dt;
      const airSpd = Math.hypot(p.vx, p.vz);
      const cap = Math.max(baseMaxSpeed * 1.75, 22);
      if (airSpd > cap) { p.vx = (p.vx / airSpd) * cap; p.vz = (p.vz / airSpd) * cap; }
    }

    if (this.keys['Space'] && p.onGround) {
      p.vy = 10.6; p.onGround = false;
      if (p.sliding) { p.vx *= 1.12; p.vz *= 1.12; p.sliding = false; }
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

    const wantsFire = w.auto ? (this.mouse.left || this.keys['KeyG']) : (this.mouse.justLeft || this.keys['KeyG']);
    if (wantsFire && p.fireCooldown <= 0 && !p.reloading) {
      if (p.ammo > 0) this._fireInfantryWeapon();
      else this._startReload();
    }
  }

  _moveInfantryEntity(ent, radius, height, dt) {
    const boxes = this.map.boxes;
    const stepHeight = 0.62;

    const nextX = ent.x + ent.vx * dt;
    let blockedX = false;
    for (const b of boxes) {
      if (!b.collidable) continue;
      if (nextX + radius > b.minX && nextX - radius < b.maxX && ent.z + radius > b.minZ && ent.z - radius < b.maxZ && ent.y + height > b.minY + 0.02 && ent.y < b.maxY - 0.02) {
        if (b.maxY - ent.y <= stepHeight && ent.vy <= 1.5) ent.y = b.maxY;
        else { blockedX = true; break; }
      }
    }
    if (!blockedX) ent.x = nextX; else ent.vx = 0;

    const nextZ = ent.z + ent.vz * dt;
    let blockedZ = false;
    for (const b of boxes) {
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
    for (const b of boxes) {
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
    const lim = this.map.halfSize - 1.8;
    ent.x = clamp(ent.x, -lim, lim); ent.z = clamp(ent.z, -lim, lim);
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
    p.recoilKick = Math.min(p.recoilKick + 0.35, 1.0);
    p.pitch = clamp(p.pitch + w.recoil * lerp(1, 0.55, p.adsAmount), -1.48, 1.48);
    this.screenShake = Math.min(this.screenShake + w.recoil * 6, 0.35);
    this.crosshairSpread = Math.min(this.crosshairSpread + 14, 36);
    this.shotsFired++;
    this.audio.playShot(w.id, 0.26);

    if (w.jumpImpulse && !p.onGround && p.pitch < -0.5) {
      const fwd = forwardFromYawPitch(p.yaw, p.pitch);
      p.vx -= fwd.x * w.jumpImpulse; p.vy -= fwd.y * w.jumpImpulse * 1.4; p.vz -= fwd.z * w.jumpImpulse;
    }

    const rayOrigin = vec3(this.camPos.x, this.camPos.y, this.camPos.z);
    const baseDir = forwardFromYawPitch(p.yaw, p.pitch);
    const right = rightFromYaw(p.yaw);
    const muzzle = this.perspective === 'fps'
      ? v3Add(v3Add(rayOrigin, v3Scale(baseDir, 0.75)), v3Add(v3Scale(right, lerp(0.24, 0.0, p.adsAmount)), vec3(0, -0.14, 0)))
      : v3Add(vec3(p.x, p.y + p.eyeHeight - 0.22, p.z), v3Add(v3Scale(baseDir, 0.8), v3Scale(right, 0.32)));

    const spread = lerp(w.spread, w.adsSpread, p.adsAmount) + (p.onGround ? 0 : 0.012);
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

      // Hit AI Bots
      for (const bot of this.bots) {
        if (!bot.alive) continue;
        const th = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.32, maxX: bot.x + 0.32, minY: bot.y + 1.38, maxY: bot.y + 1.96, minZ: bot.z - 0.32, maxZ: bot.z + 0.32 }, bestDist);
        if (th !== null && th < bestDist) { bestDist = th; hitBot = bot; hitPeer = null; isHead = true; }
        const tb = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.44, maxX: bot.x + 0.44, minY: bot.y, maxY: bot.y + 1.4, minZ: bot.z - 0.44, maxZ: bot.z + 0.44 }, bestDist);
        if (tb !== null && tb < bestDist) { bestDist = tb; hitBot = bot; hitPeer = null; isHead = false; }
      }

      // Hit Remote Online Players!
      for (const peer of this.net.peers.values()) {
        const s = peer.smooth;
        if (!s || !s.alive) continue;
        if (s.isDrone) {
          const td = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 1.1, maxX: s.x + 1.1, minY: s.y - 0.9, maxY: s.y + 0.9, minZ: s.z - 1.1, maxZ: s.z + 1.1 }, bestDist);
          if (td !== null && td < bestDist) { bestDist = td; hitPeer = peer; hitBot = null; isHead = false; }
        } else {
          const th = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 0.35, maxX: s.x + 0.35, minY: s.y + 1.38, maxY: s.y + 1.98, minZ: s.z - 0.35, maxZ: s.z + 0.35 }, bestDist);
          if (th !== null && th < bestDist) { bestDist = th; hitPeer = peer; hitBot = null; isHead = true; }
          const tb = rayIntersectAABB(rayOrigin, dir, { minX: s.x - 0.48, maxX: s.x + 0.48, minY: s.y, maxY: s.y + 1.4, minZ: s.z - 0.48, maxZ: s.z + 0.48 }, bestDist);
          if (tb !== null && tb < bestDist) { bestDist = tb; hitPeer = peer; hitBot = null; isHead = false; }
        }
      }

      const endPt = v3Add(rayOrigin, v3Scale(dir, bestDist));
      const tracerCol = w.id === 'sniper' ? [1.0, 0.92, 0.55] : [1.0, 0.85, 0.40];
      this.tracers.push({
        x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z,
        color: tracerCol, thickness: w.id === 'sniper' ? 0.055 : 0.028,
        life: w.id === 'sniper' ? 0.28 : 0.11, maxLife: w.id === 'sniper' ? 0.28 : 0.11,
      });
      if (pel === 0 && this.net.connected) {
        this.net.send({ type: 'shoot', x1: muzzle.x, y1: muzzle.y, z1: muzzle.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: tracerCol });
      }

      if (hitBot) {
        anyHit = true; if (isHead) anyHeadshot = true;
        const dmg = Math.round(w.damage * (isHead ? w.headMult : 1));
        if (this._damageBot(hitBot, dmg, isHead, w.short, true)) anyKill = true;
        this._spawnSparks(endPt, isHead ? [1.0, 0.85, 0.2] : [1.0, 0.35, 0.25], isHead ? 10 : 5);
      } else if (hitPeer) {
        anyHit = true; if (isHead) anyHeadshot = true;
        const dmg = Math.round(w.damage * (isHead ? w.headMult : 1));
        if (this._damageRemotePeer(hitPeer, dmg, isHead, w.short, p)) anyKill = true;
        this._spawnSparks(endPt, isHead ? [1.0, 0.85, 0.2] : [0.25, 0.95, 0.65], 8);
      } else if (wallDist < w.range) {
        this._spawnSparks(endPt, [0.95, 0.88, 0.72], 4);
      }
    }

    if (anyHit) {
      this.shotsHit++;
      this.hitmarker = { timer: 0.22, headshot: anyHeadshot, kill: anyKill };
      if (anyKill) this.audio.playKill(); else this.audio.playHit(anyHeadshot);
    }
    if (p.ammo <= 0) this._startReload();
  }

  _damageRemotePeer(peer, dmg, isHead, weaponLabel, attackerPos) {
    const s = peer.smooth;
    if (!s || !s.alive) return false;
    s.hurtFlash = 0.2;
    this.floatingTexts.push({
      x: s.x, y: s.y + (s.isDrone ? 1.3 : 2.1), z: s.z,
      text: isHead ? `暴击 -${dmg}` : `-${dmg}`,
      color: isHead ? '#fbbf24' : '#34d399',
      life: 0.75,
    });
    this.net.send({
      type: 'hit',
      targetId: peer.id,
      dmg,
      headshot: isHead,
      weaponLabel,
      attackerPos: { x: attackerPos.x, y: attackerPos.y, z: attackerPos.z },
    });
    if (s.hp - dmg <= 0) {
      peer.deaths = (peer.deaths || 0) + 1;
      this._onPlayerKill(peer.name, weaponLabel, isHead ? 180 : 140, isHead);
      return true;
    }
    return false;
  }

  _damageBot(bot, dmg, isHead, weaponLabel, byPlayer) {
    if (!bot.alive) return false;
    bot.hp -= dmg;
    bot.hurtFlash = 0.18;
    if (byPlayer) {
      this.floatingTexts.push({
        x: bot.x + (Math.random() - 0.5) * 0.4, y: bot.y + (isHead ? 2.15 : 1.55), z: bot.z,
        text: isHead ? `暴击 -${dmg}` : `-${dmg}`, color: isHead ? '#fbbf24' : '#f8fafc', life: 0.75,
      });
    }
    if (bot.hp <= 0) {
      bot.alive = false; bot.respawnTimer = 3.2; bot.deaths++;
      this._spawnExplosion(vec3(bot.x, bot.y + 1.0, bot.z), [0.95, 0.35, 0.22], 16, 0.9);
      if (byPlayer) this._onPlayerKill(bot.name, weaponLabel, isHead ? 150 : 100, isHead);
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
    this.addKillFeed('YOU', isHead ? `${weaponLabel} ⌖` : weaponLabel, victimName, true);

    if (this.mode === 'classic' && this.streak > 0 && this.streak % 3 === 0 && this.killstreakDroneTimer <= 0) {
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

    // Ordnance recharge
    if (d.missiles < cfg.ordnance.maxAmmo) {
      d.missileRechargeTimer += dt;
      if (d.missileRechargeTimer >= cfg.ordnance.recharge) {
        d.missileRechargeTimer = 0;
        d.missiles++;
      }
    }

    // Heat cool down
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

    // Boost Rings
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
    const boxes = this.map.boxes;
    const nx = ent.x + ent.vx * dt;
    if (this._collidesPointBoxes(nx, ent.y, ent.z, radius, boxes)) ent.vx *= -0.35; else ent.x = nx;
    const ny = ent.y + ent.vy * dt;
    if (ny < 1.1 || ny > this.map.ceiling || this._collidesPointBoxes(ent.x, ny, ent.z, radius, boxes)) {
      ent.vy *= -0.35; ent.y = clamp(ent.y, 1.1, this.map.ceiling);
    } else ent.y = ny;
    const nz = ent.z + ent.vz * dt;
    if (this._collidesPointBoxes(ent.x, ent.y, nz, radius, boxes)) ent.vz *= -0.35; else ent.z = nz;
    const lim = this.map.halfSize - 2.0;
    ent.x = clamp(ent.x, -lim, lim); ent.z = clamp(ent.z, -lim, lim);
  }

  _collidesPointBoxes(x, y, z, r, boxes) {
    for (const b of boxes) {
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
    for (const t of aiList) if (t.alive) consider(t, this.mode === 'drone' ? t.y : t.y + 1.0);
    for (const peer of this.net.peers.values()) {
      if (peer.smooth && peer.smooth.alive) consider(peer.smooth, peer.smooth.isDrone ? peer.smooth.y : peer.smooth.y + 1.0);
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
        if (!bot.alive) continue;
        const t = rayIntersectAABB(rayOrigin, dir, { minX: bot.x - 0.55, maxX: bot.x + 0.55, minY: bot.y, maxY: bot.y + 2.0, minZ: bot.z - 0.55, maxZ: bot.z + 0.55 }, bestDist);
        if (t !== null && t < bestDist) { bestDist = t; hitTarget = bot; hitPeer = null; }
      }
    }

    for (const peer of this.net.peers.values()) {
      const s = peer.smooth;
      if (!s || !s.alive) continue;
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
        killed = this._damageBot(hitTarget, prim.damage + 6, false, prim.short, true);
      }
      this.hitmarker = { timer: 0.18, headshot: prim.id === 'railgun', kill: killed };
      if (killed) this.audio.playKill(); else this.audio.playHit(prim.id === 'railgun');
      this._spawnSparks(endPt, prim.tracerCol, 7);
    } else if (bestDist < maxRange) {
      this._spawnSparks(endPt, [0.9, 0.85, 0.7], 4);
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
      this.net.send({ type: 'emp', x: d.x, y: d.y, z: d.z, radius: core.radius, dmg: core.damage });
    }
    this.missiles = this.missiles.filter((m) => m.fromPlayer || v3Dist(m, d) > core.radius);
    const targets = this.mode === 'drone' ? this.enemyDrones : this.bots;
    for (const t of targets) {
      if (!t.alive) continue;
      if (v3Dist(t, d) <= core.radius) {
        if (this.mode === 'drone') { t.stunTimer = 2.6; this._damageEnemyDrone(t, core.damage, 'EMP脉冲'); }
        else this._damageBot(t, core.damage, false, 'EMP脉冲', true);
      }
    }
    this.showBanner('EMP 电磁脉冲释放', '周围敌机已瘫痪', '#38bdf8', 1.3);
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
      target.hp = 0; target.alive = false; target.respawnTimer = 2.6;
      this.deaths++; this.streak = 0;
      if (attackerPos && typeof attackerPos.kills === 'number') {
        attackerPos.kills++; attackerPos.score = (attackerPos.score || 0) + 100;
      }
      if (remoteAttackerId && this.net.connected) {
        this.net.send({ type: 'kill', killerId: remoteAttackerId, victimName: this.net.playerName, weaponLabel: isDrone ? '空战击坠' : '击杀' });
      }
      this.audio.playExplosion(0.32);
      this._spawnExplosion(target, [0.95, 0.32, 0.22], 22, 1.2);
      this.addKillFeed(attackerName, isDrone ? '击坠' : '击杀', 'YOU', false);

      if (this.killstreakDroneTimer > 0) {
        this.killstreakDroneTimer = 0;
        this.audio.updateDroneHum(false);
        this.showBanner('战术无人机被击毁', '已切回地面突击手', '#ef4444', 2.0);
      } else {
        this.showBanner(`被 ${attackerName} 击败`, '2.5 秒后重新部署...', '#ef4444', 2.4);
      }
    }
  }

  // ===== AI INFANTRY & DRONES =====
  _updateBots(dt) {
    const pTarget = this.killstreakDroneTimer > 0 && this.drone.alive ? this.drone : this.player;
    for (const bot of this.bots) {
      bot.muzzleFlash = Math.max(0, bot.muzzleFlash - dt * 12);
      bot.hurtFlash = Math.max(0, bot.hurtFlash - dt);
      if (!bot.alive) {
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) {
          const sp = this.map.infantrySpawns[Math.floor(Math.random() * this.map.infantrySpawns.length)];
          bot.x = sp.x + (Math.random() - 0.5) * 3; bot.y = sp.y; bot.z = sp.z + (Math.random() - 0.5) * 3;
          bot.vx = bot.vy = bot.vz = 0; bot.hp = INFANTRY_WEAPONS[bot.weaponId].maxHp; bot.alive = true;
        }
        continue;
      }
      bot.aiTimer -= dt; bot.jumpTimer -= dt; bot.fireCooldown -= dt;
      const eye = vec3(bot.x, bot.y + 1.55, bot.z);
      let seesPlayer = false, distToPlayer = 999;
      if (pTarget && pTarget.alive) {
        const ty = this.killstreakDroneTimer > 0 ? pTarget.y : pTarget.y + 1.3;
        const toP = v3Sub(vec3(pTarget.x, ty, pTarget.z), eye);
        distToPlayer = v3Len(toP);
        if (distToPlayer < 65 && this._raycastWorld(eye, v3Scale(toP, 1 / Math.max(distToPlayer, 0.01)), distToPlayer) >= distToPlayer - 0.8) {
          seesPlayer = true;
        }
      }
      if (bot.aiTimer <= 0) {
        bot.aiTimer = 1.1 + Math.random() * 1.4;
        bot.strafeDir = Math.random() > 0.5 ? 1 : -1;
        if (!seesPlayer) bot.waypoint = vec3((Math.random() - 0.5) * 76, 0, (Math.random() - 0.5) * 76);
      }
      let moveX = 0, moveZ = 0;
      if (seesPlayer) {
        bot.yaw = this._lerpAngle(bot.yaw, Math.atan2(pTarget.x - bot.x, -(pTarget.z - bot.z)), dt * 6.5);
        const right = rightFromYaw(bot.yaw), fwd = { x: Math.sin(bot.yaw), z: -Math.cos(bot.yaw) };
        moveX = right.x * bot.strafeDir * 0.8; moveZ = right.z * bot.strafeDir * 0.8;
        if (distToPlayer > 22) { moveX += fwd.x * 0.6; moveZ += fwd.z * 0.6; }
        else if (distToPlayer < 9) { moveX -= fwd.x * 0.5; moveZ -= fwd.z * 0.5; }
        if (bot.fireCooldown <= 0) {
          const w = INFANTRY_WEAPONS[bot.weaponId];
          bot.fireCooldown = Math.max(w.fireRate * 2.4, 0.32) + Math.random() * 0.25;
          bot.muzzleFlash = 1.0;
          const ty = this.killstreakDroneTimer > 0 ? pTarget.y : pTarget.y + 1.25;
          const aim = v3Norm({ x: pTarget.x - eye.x + (Math.random() - 0.5) * 2.4, y: ty - eye.y + (Math.random() - 0.5) * 1.4, z: pTarget.z - eye.z + (Math.random() - 0.5) * 2.4 });
          const endPt = v3Add(eye, v3Scale(aim, Math.min(distToPlayer + 2, 70)));
          this.tracers.push({ x1: eye.x, y1: eye.y - 0.1, z1: eye.z, x2: endPt.x, y2: endPt.y, z2: endPt.z, color: [1.0, 0.35, 0.22], thickness: 0.032, life: 0.12, maxLife: 0.12 });
          if (Math.random() < clamp(0.46 - distToPlayer * 0.0055 - Math.hypot(pTarget.vx, pTarget.vz) * 0.01, 0.12, 0.45)) {
            this._damagePlayer(w.id === 'sniper' ? 24 : (w.id === 'shotgun' ? 16 : 9), bot, bot.name);
          }
        }
      } else {
        const dx = bot.waypoint.x - bot.x, dz = bot.waypoint.z - bot.z, dLen = Math.hypot(dx, dz);
        if (dLen < 3.5) bot.waypoint = vec3((Math.random() - 0.5) * 76, 0, (Math.random() - 0.5) * 76);
        else { moveX = dx / dLen; moveZ = dz / dLen; bot.yaw = this._lerpAngle(bot.yaw, Math.atan2(dx, -dz), dt * 5); }
      }
      bot.vx = damp(bot.vx, moveX * 7.4, 8, dt); bot.vz = damp(bot.vz, moveZ * 7.4, 8, dt);
      if (bot.jumpTimer <= 0 && bot.onGround) { bot.jumpTimer = 2.0 + Math.random() * 2.5; if (Math.random() < 0.45) bot.vy = 9.5; }
      bot.vy -= 27.5 * dt;
      this._moveInfantryEntity(bot, 0.42, 1.85, dt);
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
          if (!e.alive) continue;
          const ey = this.mode === 'drone' ? e.y : e.y + 1.0;
          if (v3Dist(m, vec3(e.x, ey, e.z)) < (e.radius || 1.1) + 1.2) { hit = true; break; }
        }
        for (const peer of this.net.peers.values()) {
          const s = peer.smooth;
          if (s && s.alive && v3Dist(m, vec3(s.x, s.isDrone ? s.y : s.y + 1, s.z)) < 1.8) { hit = true; break; }
        }
      }

      if (hit) {
        this.audio.playExplosion(0.32);
        this._spawnExplosion(m, m.color || [1.0, 0.58, 0.16], 28, m.stun > 0 ? 2.1 : 1.7);
        if (m.stun > 0) this.empWaves.push({ x: m.x, y: m.y, z: m.z, radius: 1, maxRadius: m.radius, life: 0.38, maxLife: 0.38 });
        this.screenShake = Math.min(0.4, this.screenShake + 0.18);
        let anyHit = false, anyKill = false;
        for (const e of enemies) {
          if (!e.alive) continue;
          const ey = this.mode === 'drone' ? e.y : e.y + 1.0;
          const d = v3Dist(m, vec3(e.x, ey, e.z));
          if (d <= m.radius) {
            anyHit = true;
            if (m.stun > 0 && this.mode === 'drone') e.stunTimer = Math.max(e.stunTimer || 0, m.stun);
            const dmg = Math.round(m.damage * (1 - d / (m.radius * 1.35)));
            if (this.mode === 'drone' ? this._damageEnemyDrone(e, dmg, m.label) : this._damageBot(e, dmg, false, m.label, true)) anyKill = true;
          }
        }
        for (const peer of this.net.peers.values()) {
          const s = peer.smooth;
          if (!s || !s.alive) continue;
          const d = v3Dist(m, vec3(s.x, s.isDrone ? s.y : s.y + 1, s.z));
          if (d <= m.radius) {
            anyHit = true;
            const dmg = Math.round(m.damage * (1 - d / (m.radius * 1.35)));
            if (this._damageRemotePeer(peer, dmg, false, m.label, m)) anyKill = true;
          }
        }
        if (anyHit) {
          this.hitmarker = { timer: 0.28, headshot: false, kill: anyKill };
          if (anyKill) this.audio.playKill(); else this.audio.playHit(false);
        }
        this.missiles.splice(i, 1);
      }
    }
  }

  _updateEffects(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) { this.tracers[i].life -= dt; if (this.tracers[i].life <= 0) this.tracers.splice(i, 1); }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i]; pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt; pt.vy -= (pt.gravity || 0) * dt;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.empWaves.length - 1; i >= 0; i--) {
      const w = this.empWaves[i]; w.life -= dt; w.radius = lerp(w.maxRadius, 1, Math.max(0, w.life / w.maxLife));
      if (w.life <= 0) this.empWaves.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) { this.floatingTexts[i].life -= dt; this.floatingTexts[i].y += 1.6 * dt; if (this.floatingTexts[i].life <= 0) this.floatingTexts.splice(i, 1); }
    for (let i = this.damageIndicators.length - 1; i >= 0; i--) { this.damageIndicators[i].life -= dt; if (this.damageIndicators[i].life <= 0) this.damageIndicators.splice(i, 1); }
    let fc = false;
    for (let i = this.killFeed.length - 1; i >= 0; i--) { this.killFeed[i].time -= dt; if (this.killFeed[i].time <= 0) { this.killFeed.splice(i, 1); fc = true; } }
    if (fc) this._updateKillFeedDOM();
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

    const p = this.player, w = INFANTRY_WEAPONS[p.weaponId], spd = Math.hypot(p.vx, p.vz);
    this.currentFov = damp(this.currentFov, lerp(this.fovBase + (p.sliding ? 9 : clamp((spd - 12) * 0.8, 0, 10)), w.adsFov, p.adsAmount), 14, dt);
    this.camYaw = p.yaw; this.camPitch = p.pitch;
    this.camRoll = damp(this.camRoll, p.sliding ? -0.07 : 0, 10, dt);

    const headPos = vec3(p.x, p.y + p.eyeHeight, p.z);
    if (this.perspective === 'fps') {
      const bob = p.onGround && !p.sliding && spd > 1 ? Math.sin(p.walkCycle) * 0.045 * lerp(1, 0.2, p.adsAmount) : 0;
      this.camPos = vec3(headPos.x + shakeX, headPos.y + bob + shakeY, headPos.z);
    } else {
      const fwd = forwardFromYawPitch(p.yaw, p.pitch), right = rightFromYaw(p.yaw);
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
    let best = maxDist;
    for (const b of this.map.boxes) {
      if (!b.collidable) continue;
      const t = rayIntersectAABB(origin, dir, b, best);
      if (t !== null && t < best) best = t;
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
    const viewProj = mat4Multiply(mat4Perspective(this.currentFov * DEG2RAD, aspect, 0.12, 320), mat4LookAt(this.camPos, v3Add(this.camPos, fwd), up));
    this.lastViewProj.set(viewProj);

    // Live 3D Drone Garage Showcase when in Garage tab!
    if (this.state === 'menu' && this.lobbyTab === 'garage') {
      const hoverY = 15.6 + Math.sin(this.time * 2.4) * 0.18;
      // Glowing holographic turntable pedestal
      r.pushBox(0, 14.3, 0, 3.2, 0.16, 3.2, 0.12, 0.18, 0.26, 0.9, TEX.METAL, 0.2, this.time * 0.4, 0, 0);
      r.pushBox(0, 14.42, 0, 2.5, 0.06, 2.5, this.droneCfg.paint.accent[0], this.droneCfg.paint.accent[1], this.droneCfg.paint.accent[2], 0.55, TEX.SOLID, 1.0, -this.time * 0.6, 0, 0);
      this._drawCustomDrone({
        x: 0, y: hoverY, z: 0,
        yaw: this.time * 0.75, pitch: 0.06, roll: Math.sin(this.time * 1.4) * 0.09,
        rotorAngle: this.time * 38, muzzleFlash: 0, shieldTimer: this.droneLoadout.core === 'nanorepair' ? 1 : 0,
        overdriveTimer: this.droneLoadout.core === 'overdrive' ? 1 : 0,
      }, this.droneCfg, true);
    }

    // Boost Rings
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

    // Classic Mode Entities
    if (this.state !== 'menu' && this.mode === 'classic') {
      if (this.player.alive && (this.perspective === 'tps' || this.killstreakDroneTimer > 0)) this._drawSoldier(this.player, 'player');
      for (const bot of this.bots) if (bot.alive) this._drawSoldier(bot, 'enemy');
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
    for (const w of this.empWaves) {
      const a = clamp(w.life / w.maxLife, 0, 1) * 0.42;
      r.pushBox(w.x, w.y, w.z, w.radius * 2, w.radius * 0.35, w.radius * 2, 0.2, 0.88, 1.0, a, TEX.SOLID, 1.0, this.time * 4, 0, 0);
      r.pushBox(w.x, w.y, w.z, w.radius * 1.6, w.radius * 1.6, w.radius * 1.6, 0.15, 0.75, 1.0, a * 0.45, TEX.SOLID, 1.0, 0, this.time * 3, 0);
    }

    let vmProj = null;
    if (this.state === 'playing' && !this.isPilotingDrone() && this.perspective === 'fps' && this.player.alive) {
      const w = INFANTRY_WEAPONS[this.player.weaponId];
      if (!(w.scope && this.player.adsAmount > 0.72)) {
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
    const bodyCol = hurt ? [1, 1, 1] : (kind === 'player' ? [0.18, 0.46, 0.74] : (kind === 'peer' ? [0.15, 0.62, 0.48] : [0.78, 0.24, 0.20]));
    const trimCol = hurt ? [1, 1, 1] : (kind === 'player' ? [0.20, 0.86, 0.98] : (kind === 'peer' ? [0.25, 0.98, 0.65] : [1.0, 0.62, 0.18]));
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

  // Draws customized player / remote peer / garage showcase drone reflecting EVERY mod slot visually!
  _drawCustomDrone(d, cfg, isLocal) {
    const r = this.renderer;
    const f = cfg.frame, p = cfg.paint, prim = cfg.primary, ord = cfg.ordnance;
    const sc = f.scale, yaw = d.yaw, pitch = d.tiltPitch || d.pitch * 0.35, roll = d.roll || 0;
    const ac = d.hurtFlash > 0 ? [1, 1, 1] : p.accent;
    const bc = d.hurtFlash > 0 ? [1, 1, 1] : p.body;

    // Main Chassis (scales by Viper / Hornet / Titan!)
    r.pushBox(d.x, d.y, d.z, f.bodyW, 0.26 * sc, f.bodyL, bc[0], bc[1], bc[2], 1, TEX.METAL, 0, yaw, pitch, roll);
    // Heavy armor side plates for Titan
    if (f.id === 'titan') {
      r.pushBox(d.x, d.y + 0.05, d.z, f.bodyW * 1.24, 0.22, f.bodyL * 0.65, bc[0] * 1.25, bc[1] * 1.25, bc[2] * 1.25, 1, TEX.CONCRETE, 0, yaw, pitch, roll);
    }
    // Glowing canopy core
    r.pushBox(d.x, d.y + 0.14 * sc, d.z, f.bodyW * 0.62, 0.13 * sc, f.bodyL * 0.58, ac[0], ac[1], ac[2], 1, TEX.SOLID, 0.95, yaw, pitch, roll);

    // 4 Arms + Spinning Rotors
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

    // Primary Weapon Nose Mount (visually distinct per weapon mod!)
    const fwd = forwardFromYawPitch(yaw, 0), rt = rightFromYaw(yaw);
    if (prim.id === 'railgun') {
      // Long glowing twin-rail electromagnetic barrel!
      r.pushBox(d.x + fwd.x * 0.82 * sc, d.y - 0.16 * sc, d.z + fwd.z * 0.82 * sc, 0.16 * sc, 0.16 * sc, 1.15 * sc, 0.18, 0.22, 0.28, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, 0);
      r.pushBox(d.x + fwd.x * 0.92 * sc, d.y - 0.16 * sc, d.z + fwd.z * 0.92 * sc, 0.08 * sc, 0.06 * sc, 1.05 * sc, 0.45, 0.88, 1.0, 1, TEX.SOLID, 1.0, yaw, d.pitch * 0.4, 0);
    } else if (prim.id === 'gatling') {
      // Heavy rotary minigun pod!
      r.pushBox(d.x + fwd.x * 0.65 * sc, d.y - 0.18 * sc, d.z + fwd.z * 0.65 * sc, 0.30 * sc, 0.26 * sc, 0.72 * sc, 0.24, 0.24, 0.26, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, this.time * 10);
      r.pushBox(d.x + fwd.x * 0.88 * sc, d.y - 0.18 * sc, d.z + fwd.z * 0.88 * sc, 0.22 * sc, 0.22 * sc, 0.14 * sc, 1.0, 0.68, 0.18, 1, TEX.SOLID, 0.85, yaw, d.pitch * 0.4, 0);
    } else {
      // Twin pulse autocannons
      [-0.28, 0.28].forEach((side) => {
        r.pushBox(d.x + fwd.x * 0.56 * sc + rt.x * side * sc, d.y - 0.15 * sc, d.z + fwd.z * 0.56 * sc + rt.z * side * sc, 0.12 * sc, 0.12 * sc, 0.56 * sc, 0.18, 0.22, 0.28, 1, TEX.METAL, 0, yaw, d.pitch * 0.4, 0);
      });
    }

    // Side Ordnance Pods (missile / swarm / shockbomb colors)
    [-0.48, 0.48].forEach((side) => {
      const podLen = ord.id === 'swarm' ? 0.58 : 0.42;
      r.pushBox(d.x + rt.x * side * sc, d.y - 0.14 * sc, d.z + rt.z * side * sc, 0.18 * sc, 0.16 * sc, podLen * sc, ord.color[0], ord.color[1], ord.color[2], 1, TEX.SOLID, 0.55, yaw, pitch, roll);
    });

    // Active Shield / Overdrive visual aura!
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
    const kickZ = p.recoilKick * 0.12, kickPitch = p.recoilKick * 0.18;
    const gx = lerp(0.30, 0.0, p.adsAmount) + bobX, gy = lerp(-0.27, -0.17, p.adsAmount) - bobY - reloadDip, gz = lerp(-0.62, -0.46, p.adsAmount) + kickZ;

    r.pushViewmodelBox(gx, gy, gz, 0.13, 0.16, w.bodyLen, w.color[0], w.color[1], w.color[2], 1, TEX.METAL, 0, 0, kickPitch, 0);
    r.pushViewmodelBox(gx, gy + 0.09, gz - 0.04, 0.06, 0.035, w.bodyLen * 0.78, w.accent[0], w.accent[1], w.accent[2], 1, TEX.SOLID, 0.65, 0, kickPitch, 0);
    r.pushViewmodelBox(gx, gy + 0.025, gz - w.bodyLen * 0.5 - w.barrelLen * 0.35, 0.065, 0.065, w.barrelLen * 0.75, 0.16, 0.18, 0.21, 1, TEX.METAL, 0, 0, kickPitch, 0);
    r.pushViewmodelBox(gx, gy - 0.13, gz - 0.05, 0.07, 0.18, 0.11, 0.14, 0.16, 0.19, 1, TEX.SOLID, 0, 0, kickPitch + 0.15, 0);
    if (w.scope) r.pushViewmodelBox(gx, gy + 0.135, gz - 0.04, 0.075, 0.075, 0.32, 0.14, 0.16, 0.18, 1, TEX.METAL, 0, 0, kickPitch, 0);
    else r.pushViewmodelBox(gx, gy + 0.115, gz + 0.08, 0.05, 0.045, 0.08, 0.18, 0.22, 0.26, 1, TEX.SOLID, 0, 0, kickPitch, 0);
    if (p.muzzleFlash > 0.22) {
      const mfz = gz - w.bodyLen * 0.5 - w.barrelLen * 0.78, s = 0.20 * p.muzzleFlash;
      r.pushViewmodelBox(gx, gy + 0.025, mfz, s, 0.035, 0.04, 1.0, 0.90, 0.35, 0.92, TEX.SOLID, 1.0, 0, 0, this.time * 35);
      r.pushViewmodelBox(gx, gy + 0.025, mfz, 0.035, s, 0.04, 1.0, 0.95, 0.55, 0.92, TEX.SOLID, 1.0, 0, 0, this.time * 35);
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
    if (this.empFlash > 0.01) { ctx.fillStyle = `rgba(34,211,238,${this.empFlash * 0.18})`; ctx.fillRect(0, 0, w, h); }

    const isSniperScoped = !this.isPilotingDrone() && this.perspective === 'fps' &&
      this.player && INFANTRY_WEAPONS[this.player.weaponId].scope && this.player.adsAmount > 0.72;
    if (isSniperScoped) this._drawSniperScope(ctx, w, h, dpr);
    if (this.isPilotingDrone()) this._drawFPVAvionics(ctx, w, h, dpr);
    if (this.mode === 'classic') this._drawEnemyBars(ctx, w, h, dpr);

    // Floating damage numbers
    ctx.save();
    ctx.font = `700 ${15 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    for (const ft of this.floatingTexts) {
      const sc = projectToScreen(ft, this.lastViewProj, w, h);
      if (!sc || !sc.inView) continue;
      ctx.globalAlpha = clamp(ft.life * 1.6, 0, 1);
      ctx.fillStyle = '#0f172a'; ctx.fillText(ft.text, sc.x + 1.5, sc.y + 1.5);
      ctx.fillStyle = ft.color; ctx.fillText(ft.text, sc.x, sc.y);
    }
    ctx.restore();

    for (const ind of this.damageIndicators) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ind.angle);
      ctx.strokeStyle = `rgba(239,68,68,${clamp(ind.life / ind.maxLife, 0, 1) * 0.9})`;
      ctx.lineWidth = 6 * dpr;
      ctx.beginPath(); ctx.arc(0, 0, 95 * dpr, -Math.PI * 0.5 - 0.36, -Math.PI * 0.5 + 0.36); ctx.stroke();
      ctx.restore();
    }

    if (!isSniperScoped) this._drawCrosshair(ctx, cx, cy, dpr);

    if (this.banner.timer > 0) {
      ctx.save(); ctx.globalAlpha = clamp(this.banner.timer * 2.5, 0, 1); ctx.textAlign = 'center';
      ctx.font = `800 ${24 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(15,23,42,0.72)'; ctx.fillText(this.banner.text, cx + 2, h * 0.24 + 2);
      ctx.fillStyle = this.banner.color; ctx.fillText(this.banner.text, cx, h * 0.24);
      if (this.banner.sub) { ctx.font = `600 ${13 * dpr}px system-ui, sans-serif`; ctx.fillStyle = '#f8fafc'; ctx.fillText(this.banner.sub, cx, h * 0.24 + 24 * dpr); }
      ctx.restore();
    }

    this._drawMinimap(ctx, dpr);
  }

  _drawSniperScope(ctx, w, h, dpr) {
    const cx = w * 0.5, cy = h * 0.5, rad = Math.min(w, h) * 0.42;
    ctx.save(); ctx.fillStyle = 'rgba(8,11,16,0.96)';
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.arc(cx, cy, rad, 0, Math.PI * 2, true); ctx.fill();
    ctx.strokeStyle = 'rgba(15,23,42,0.9)'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.moveTo(cx - rad, cy); ctx.lineTo(cx + rad, cy); ctx.moveTo(cx, cy - rad); ctx.lineTo(cx, cy + rad); ctx.stroke();
    ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(cx, cy, 3 * dpr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 3 * dpr; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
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
      if (t.alive) drawBracket(t, t.name, this.mode === 'drone' ? t.y : t.y + 1, false);
    }
    for (const peer of this.net.peers.values()) {
      if (peer.smooth && peer.smooth.alive) drawBracket(peer.smooth, `[P] ${peer.name}`, peer.smooth.isDrone ? peer.smooth.y : peer.smooth.y + 1, true);
    }
    ctx.restore();
  }

  _drawEnemyBars(ctx, w, h, dpr) {
    const drawTag = (ent, name, col) => {
      const targetPt = vec3(ent.x, ent.y + 1.55, ent.z);
      const to = v3Sub(targetPt, this.camPos), dist = v3Len(to);
      if (dist > 58 || dist < 0.5 || this._raycastWorld(this.camPos, v3Scale(to, 1 / dist), dist) < dist - 0.8) return;
      const sc = projectToScreen(vec3(ent.x, ent.y + 2.22, ent.z), this.lastViewProj, w, h);
      if (!sc || !sc.inView) return;
      const bw = 42 * dpr, bh = 5 * dpr;
      ctx.fillStyle = 'rgba(15,23,42,0.72)'; ctx.fillRect(sc.x - bw * 0.5, sc.y, bw, bh);
      ctx.fillStyle = col; ctx.fillRect(sc.x - bw * 0.5, sc.y, bw * clamp(ent.hp / Math.max(ent.maxHp, 1), 0, 1), bh);
      ctx.font = `700 ${10 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.fillStyle = '#f8fafc';
      ctx.fillText(name, sc.x, sc.y - 4 * dpr);
    };
    for (const bot of this.bots) if (bot.alive) drawTag(bot, bot.name, '#ef4444');
    for (const peer of this.net.peers.values()) if (peer.smooth && peer.smooth.alive) drawTag(peer.smooth, `[P] ${peer.name}`, '#34d399');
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
    if (this.hitmarker.timer > 0) {
      const a = clamp(this.hitmarker.timer / 0.22, 0, 1), hm = 10 * dpr;
      ctx.strokeStyle = this.hitmarker.kill ? `rgba(239,68,68,${a})` : (this.hitmarker.headshot ? `rgba(251,191,36,${a})` : `rgba(255,255,255,${a})`);
      ctx.lineWidth = 2.6 * dpr; ctx.beginPath();
      ctx.moveTo(cx - hm, cy - hm); ctx.lineTo(cx - 4 * dpr, cy - 4 * dpr);
      ctx.moveTo(cx + hm, cy - hm); ctx.lineTo(cx + 4 * dpr, cy - 4 * dpr);
      ctx.moveTo(cx - hm, cy + hm); ctx.lineTo(cx - 4 * dpr, cy + 4 * dpr);
      ctx.moveTo(cx + hm, cy + hm); ctx.lineTo(cx + 4 * dpr, cy + 4 * dpr);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawMinimap(ctx, dpr) {
    const size = 136 * dpr, ox = 16 * dpr, oy = 16 * dpr, scale = size / (this.map.halfSize * 2);
    const toMX = (x) => ox + (x + this.map.halfSize) * scale, toMZ = (z) => oy + (z + this.map.halfSize) * scale;

    ctx.save();
    ctx.fillStyle = 'rgba(15,23,42,0.72)'; ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1.5 * dpr;
    ctx.fillRect(ox, oy, size, size); ctx.strokeRect(ox, oy, size, size);
    ctx.fillStyle = 'rgba(148,163,184,0.38)';
    for (const b of this.map.boxes) if (b.collidable && b.maxY > 0.2 && b.w < 90 && b.d < 90) ctx.fillRect(toMX(b.minX), toMZ(b.minZ), Math.max(2, b.w * scale), Math.max(2, b.d * scale));
    if (this.mode === 'drone') {
      for (const ring of this.map.boostRings) {
        if (ring.cooldown > 0) continue;
        ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath(); ctx.arc(toMX(ring.x), toMZ(ring.z), 3.5 * dpr, 0, Math.PI * 2); ctx.stroke();
      }
    }
    for (const e of (this.mode === 'drone' ? this.enemyDrones : this.bots)) {
      if (!e.alive) continue;
      ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(toMX(e.x), toMZ(e.z), 3.2 * dpr, 0, Math.PI * 2); ctx.fill();
    }
    for (const peer of this.net.peers.values()) {
      if (!peer.smooth || !peer.smooth.alive) continue;
      ctx.fillStyle = '#34d399'; ctx.beginPath(); ctx.arc(toMX(peer.smooth.x), toMZ(peer.smooth.z), 3.8 * dpr, 0, Math.PI * 2); ctx.fill();
    }
    const active = this.isPilotingDrone() ? this.drone : this.player;
    if (active && active.alive) {
      const px = toMX(active.x), pz = toMZ(active.z);
      ctx.fillStyle = 'rgba(56,189,248,0.22)'; ctx.beginPath(); ctx.moveTo(px, pz);
      ctx.arc(px, pz, 22 * dpr, active.yaw - Math.PI * 0.5 - 0.52, active.yaw - Math.PI * 0.5 + 0.52); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(px, pz, 4 * dpr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ===== DOM HUD & OVERLAYS =====
  _updateDOMHUD() {
    const mins = Math.floor(this.matchTime / 60), secs = Math.floor(this.matchTime % 60);
    this.dom.hudTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.dom.hudScore.textContent = `${this.score}`;
    this.dom.hudKD.textContent = `${this.kills} / ${this.deaths}`;

    const isDrone = this.isPilotingDrone();
    this.dom.hudModeChip.textContent = isDrone
      ? `${this.droneCfg.frame.name} · ${this.perspective.toUpperCase()}`
      : `经典对战 · ${this.perspective.toUpperCase()}`;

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
      this.dom.subBarLabel.textContent = this.droneStreakReady ? '连杀奖励：按 Q 召唤改装无人机！' : `无人机连杀充能 (${this.streak % 3}/3)`;
      this.dom.subBarFill.style.width = `${this.droneStreakReady ? 100 : ((this.streak % 3) / 3) * 100}%`;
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
      ? '鼠标已锁定 (ESC 暂停 · V 切FPS/TPS)'
      : '光标自由转向模式 (点击画面锁定鼠标 · 方向键/边缘可360°转向 · V切视角)';
    this.dom.controlBadge.classList.toggle('fallback', !this.pointerLocked);
  }

  _syncMenuUI() {
    this.dom.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === this.mode));
    this.dom.mapBtns.forEach((b) => b.classList.toggle('active', b.dataset.map === this.mapId));
    this.dom.perspBtns.forEach((b) => b.classList.toggle('active', b.dataset.persp === this.perspective));
    this.dom.weaponBtns.forEach((b) => b.classList.toggle('active', b.dataset.weapon === this.weaponId));
    if (this.dom.loadoutSection) {
      this.dom.loadoutSection.style.opacity = this.mode === 'classic' ? '1' : '0.45';
      this.dom.loadoutSection.style.pointerEvents = this.mode === 'classic' ? 'auto' : 'none';
    }
  }

  _updateOverlayVisibility() {
    this.dom.menuOverlay.classList.toggle('hidden', this.state !== 'menu');
    this.dom.pauseOverlay.classList.toggle('hidden', this.state !== 'paused');
    this.dom.gameoverOverlay.classList.toggle('hidden', this.state !== 'gameover');
    this.dom.hudLayer.classList.toggle('hidden', this.state !== 'playing');
    this.dom.scoreboardModal.classList.add('hidden');
    this._updateControlBadge();
    this._onPeerChange();
  }

  _renderScoreboard() {
    const rows = [{ name: `${this.net.playerName} (你)`, score: this.score, kills: this.kills, deaths: this.deaths, cls: 'sb-you' }];
    for (const peer of this.net.peers.values()) {
      rows.push({ name: `[在线] ${peer.name}`, score: peer.score || 0, kills: peer.kills || 0, deaths: peer.deaths || 0, cls: 'sb-peer' });
    }
    for (const e of (this.mode === 'drone' ? this.enemyDrones : this.bots)) {
      rows.push({ name: e.name, score: e.score || 0, kills: e.kills, deaths: e.deaths, cls: '' });
    }
    rows.sort((a, b) => b.score - a.score);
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
    this.dom.endTitle.textContent = this.score >= SCORE_LIMIT ? 'VICTORY · 战术制霸!' : 'MATCH COMPLETE · 对局结束';
    this._updateOverlayVisibility();
  }
}
