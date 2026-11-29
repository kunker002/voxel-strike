// Procedural Web Audio API Sound Engine (zero external audio files needed)

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.droneOsc = null;
    this.droneGain = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();

    // Generate reusable white noise buffer (1.4s for long sniper tail)
    const len = Math.floor(this.ctx.sampleRate * 1.4);
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Soft-clipping waveshaper curve for ballistic punch
    const curveLen = 1024;
    this.clipCurve = new Float32Array(curveLen);
    for (let i = 0; i < curveLen; i++) {
      const x = (i * 2) / curveLen - 1;
      this.clipCurve[i] = Math.tanh(x * 3.2);
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.droneGain && this.ctx) {
      this.droneGain.gain.setTargetAtTime(m ? 0 : 0.04, this.ctx.currentTime, 0.05);
    }
  }

  updateDroneHum(active, speedRatio = 0, boosting = false) {
    if (!this.ctx) return;
    if (!active || this.muted) {
      if (this.droneGain) {
        this.droneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
      return;
    }
    if (!this.droneOsc) {
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc2.type = 'triangle';
      filter.type = 'bandpass';
      filter.frequency.value = 260;
      filter.Q.value = 1.8;

      gain.gain.value = 0;
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start();
      osc2.start();
      this.droneOsc = osc;
      this.droneOsc2 = osc2;
      this.droneFilter = filter;
      this.droneGain = gain;
    }
    const now = this.ctx.currentTime;
    const baseFreq = 92 + speedRatio * 75 + (boosting ? 60 : 0);
    this.droneOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.droneOsc2.frequency.setTargetAtTime(baseFreq * 1.505, now, 0.06);
    this.droneFilter.frequency.setTargetAtTime(220 + speedRatio * 340 + (boosting ? 320 : 0), now, 0.06);
    this.droneGain.gain.setTargetAtTime(boosting ? 0.065 : 0.036, now, 0.08);
  }

  _playSniperShot(volume = 0.28) {
    const now = this.ctx.currentTime;
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.clipCurve;
    shaper.oversample = '2x';
    const master = this.ctx.createGain();
    master.gain.setValueAtTime(volume * 1.25, now);
    shaper.connect(master);
    master.connect(this.ctx.destination);

    // 1. Supersonic whip-crack transient (razor-sharp high-freq snap)
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackHP = this.ctx.createBiquadFilter();
    crackHP.type = 'highpass';
    crackHP.frequency.setValueAtTime(2200, now);
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(1.15, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    crack.connect(crackHP); crackHP.connect(crackGain); crackGain.connect(shaper);
    crack.start(now); crack.stop(now + 0.08);

    // 2. Heavy ballistic gunpowder blast body
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuffer;
    const blastLP = this.ctx.createBiquadFilter();
    blastLP.type = 'lowpass';
    blastLP.frequency.setValueAtTime(2600, now);
    blastLP.frequency.exponentialRampToValueAtTime(260, now + 0.36);
    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(1.2, now);
    blastGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    blast.connect(blastLP); blastLP.connect(blastGain); blastGain.connect(shaper);
    blast.start(now); blast.stop(now + 0.45);

    // 3. Chest-thumping clean sub-bass cannon boom (sine, zero synth buzz!)
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(142, now);
    sub.frequency.exponentialRampToValueAtTime(46, now + 0.11);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.30);
    subGain.gain.setValueAtTime(1.25, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    sub.connect(subGain); subGain.connect(shaper);
    sub.start(now); sub.stop(now + 0.34);

    // 4. Distant battlefield echo / canyon tail
    const tail = this.ctx.createBufferSource();
    tail.buffer = this.noiseBuffer;
    const tailBP = this.ctx.createBiquadFilter();
    tailBP.type = 'bandpass';
    tailBP.frequency.setValueAtTime(760, now + 0.04);
    tailBP.frequency.exponentialRampToValueAtTime(190, now + 0.92);
    tailBP.Q.value = 0.65;
    const tailGain = this.ctx.createGain();
    tailGain.gain.setValueAtTime(0.001, now);
    tailGain.gain.linearRampToValueAtTime(volume * 0.48, now + 0.06);
    tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    tail.connect(tailBP); tailBP.connect(tailGain); tailGain.connect(this.ctx.destination);
    tail.start(now); tail.stop(now + 1.0);
  }

  playSniperBolt() {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const click = (t, freq, dur, vol, q = 3.5) => {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, t);
      bp.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      n.connect(bp); bp.connect(g); g.connect(this.ctx.destination);
      n.start(t); n.stop(t + dur + 0.01);
    };

    // 1. Bolt unlock & pull back ("chhk")
    click(now, 2600, 0.055, 0.16, 2.8);
    click(now + 0.05, 1650, 0.075, 0.12, 2.2);

    // 2. Brass shell eject metallic ping ("tink")
    const shell = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    shell.type = 'sine';
    shell.frequency.setValueAtTime(4350, now + 0.14);
    shell.frequency.exponentialRampToValueAtTime(3600, now + 0.22);
    sg.gain.setValueAtTime(0.035, now + 0.14);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
    shell.connect(sg); sg.connect(this.ctx.destination);
    shell.start(now + 0.14); shell.stop(now + 0.24);

    // 3. Bolt push forward & lock ("clack")
    click(now + 0.26, 2100, 0.055, 0.15, 3.0);
    click(now + 0.31, 950, 0.045, 0.14, 1.8);
  }

  playScopeToggle(opening = true) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(opening ? 620 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(opening ? 960 : 320, now + 0.035);
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g); g.connect(this.ctx.destination);
    osc.start(now); osc.stop(now + 0.045);
  }

  playShot(weaponId, volume = 0.25) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    if (weaponId === 'sniper') {
      this._playSniperShot(volume);
      return;
    }

    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();

    if (weaponId === 'shotgun') {
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1700, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + 0.25);
      gain.gain.setValueAtTime(volume * 1.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(130, now);
      osc.frequency.exponentialRampToValueAtTime(35, now + 0.2);
      oscGain.gain.setValueAtTime(volume * 0.9, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    } else if (weaponId === 'smg') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.Q.value = 0.8;
      gain.gain.setValueAtTime(volume * 0.72, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      osc.type = 'square';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.065);
      oscGain.gain.setValueAtTime(volume * 0.4, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    } else if (weaponId === 'drone_cannon') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.Q.value = 1.4;
      gain.gain.setValueAtTime(volume * 0.55, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.085);
      oscGain.gain.setValueAtTime(volume * 0.45, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else {
      // AR default
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1200, now);
      filter.Q.value = 0.7;
      gain.gain.setValueAtTime(volume * 0.95, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.1);
      oscGain.gain.setValueAtTime(volume * 0.6, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    }

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.35);

    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  playHit(headshot = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Tactile body-impact thump
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(headshot ? 260 : 195, now);
    thump.frequency.exponentialRampToValueAtTime(75, now + 0.055);
    tg.gain.setValueAtTime(headshot ? 0.18 : 0.14, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    thump.connect(tg); tg.connect(this.ctx.destination);
    thump.start(now); thump.stop(now + 0.065);

    if (headshot) {
      // Iconic metallic helmet-crack "CRUNCH + DING!"
      if (this.noiseBuffer) {
        const crunch = this.ctx.createBufferSource();
        crunch.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.setValueAtTime(3200, now); bp.Q.value = 2.0;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.24, now);
        cg.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        crunch.connect(bp); bp.connect(cg); cg.connect(this.ctx.destination);
        crunch.start(now); crunch.stop(now + 0.06);
      }
      [1960, 2940].forEach((f, i) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(f, now);
        o.frequency.exponentialRampToValueAtTime(f * 1.06, now + 0.12);
        g.gain.setValueAtTime(i === 0 ? 0.19 : 0.11, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        o.connect(g); g.connect(this.ctx.destination);
        o.start(now); o.stop(now + 0.15);
      });
    } else {
      // Crisp hitmarker tick
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.05);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain); gain.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.065);
    }
  }

  playKill(headshot = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Punchy low confirmation thump
    const bass = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(165, now);
    bass.frequency.exponentialRampToValueAtTime(52, now + 0.12);
    bg.gain.setValueAtTime(0.24, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    bass.connect(bg); bg.connect(this.ctx.destination);
    bass.start(now); bass.stop(now + 0.15);

    const freqs = headshot ? [784, 1175, 1568, 2349] : [660, 990, 1320];
    freqs.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  playMissileLaunch() {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(800, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + 0.35);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.45);
  }

  playExplosion(volume = 0.32) {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + 0.55);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.62);
  }

  playEMP() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.45);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
  }

  playLockBeep(locked = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(locked ? 1760 : 1120, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (locked ? 0.08 : 0.045));
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playReload() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [320, 480].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.14;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.07);
    });
  }

  playSlide() {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(750, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.22);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.25);
  }

  playRingPickup() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [523, 784, 1046].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.04;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  playBombBeep(urgent = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(urgent ? 2200 : 1480, now);
    gain.gain.setValueAtTime(urgent ? 0.12 : 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (urgent ? 0.07 : 0.095));
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playPlantTick() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880 + Math.random() * 240, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playRoundStart() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [440, 554, 659].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.07;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  }

  playRoundWin(won = true) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = won ? [523, 659, 784, 1046] : [392, 349, 311, 261];
    notes.forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }
}
