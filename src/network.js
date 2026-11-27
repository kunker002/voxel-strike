// Unified Multiplayer Transport Manager:
// 1) WebSocket Room Relay (ws:// or wss://)
// 2) Serverless WebRTC P2P DataChannel (manual copy/paste Offer & Answer)
// 3) Instant Same-Browser Multi-Tab BroadcastChannel (zero-setup testing)

export class NetworkManager {
  constructor(callbacks) {
    this.cb = callbacks || {};
    this.transport = 'offline'; // 'offline' | 'ws' | 'webrtc' | 'local'
    this.connected = false;
    this.localId = `p_${Math.random().toString(36).slice(2, 8)}`;
    this.playerName = 'ACE-01';
    this.roomId = 'ROOM-1';
    this.pingMs = 0;

    this.ws = null;
    this.bc = null;
    this.pc = null;
    this.dc = null;
    this.peers = new Map(); // id -> { id, name, state, lastSeen }
    this._pingTimer = null;
  }

  setProfile(name, roomId) {
    this.playerName = (name || 'ACE-01').trim().slice(0, 14) || 'ACE-01';
    this.roomId = (roomId || 'ROOM-1').trim().toUpperCase().slice(0, 20) || 'ROOM-1';
  }

  disconnect() {
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
    if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; }
    if (this.bc) {
      try { this.bc.postMessage({ type: 'peer_leave', id: this.localId, room: this.roomId }); this.bc.close(); } catch {}
      this.bc = null;
    }
    if (this.dc) { try { this.dc.close(); } catch {} this.dc = null; }
    if (this.pc) { try { this.pc.close(); } catch {} this.pc = null; }
    this.peers.clear();
    this.connected = false;
    this.transport = 'offline';
    this.pingMs = 0;
    this._emitStatus('离线单机模式');
  }

  // ===== 1. WEBSOCKET ROOM SERVER =====
  connectWebSocket(url) {
    this.disconnect();
    this.transport = 'ws';
    this._emitStatus(`正在连接 ${url} ...`);
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        ws.send(JSON.stringify({ type: 'join', room: this.roomId, name: this.playerName }));
        this._emitStatus(`WebSocket 已连接 · 房间 ${this.roomId}`);
        this._pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === 1) {
            this.ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
          }
        }, 2500);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          this._handleIncoming(msg);
        } catch {}
      };
      ws.onerror = () => {
        this._emitStatus('WebSocket 连接失败（请确认服务端已启动）', true);
      };
      ws.onclose = () => {
        if (this.transport === 'ws') {
          this.connected = false;
          this.peers.clear();
          this._emitStatus('WebSocket 已断开', true);
        }
      };
    } catch (err) {
      this._emitStatus(`无法创建 WebSocket: ${err.message}`, true);
    }
  }

  // ===== 2. SAME-BROWSER MULTI-TAB BROADCAST CHANNEL =====
  connectLocalChannel() {
    this.disconnect();
    if (typeof BroadcastChannel === 'undefined') {
      this._emitStatus('当前浏览器不支持 BroadcastChannel', true);
      return;
    }
    this.transport = 'local';
    this.connected = true;
    const chName = `voxel_strike_room_${this.roomId}`;
    this.bc = new BroadcastChannel(chName);
    this.bc.onmessage = (e) => {
      const msg = e.data;
      if (!msg || msg.from === this.localId) return;
      this._handleIncoming(msg);
    };
    this.bc.postMessage({ type: 'peer_join', id: this.localId, from: this.localId, name: this.playerName });
    this._emitStatus(`同浏览器多标签联机已开启 · 房间 ${this.roomId}（再开一个标签页即可互打）`);
  }

  // ===== 3. SERVERLESS WEBRTC P2P (OFFER / ANSWER CODE) =====
  _createRTCPeer() {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
        this.connected = false;
        this.peers.clear();
        this._emitStatus('WebRTC P2P 连接已断开', true);
      }
    };
    return pc;
  }

  _bindDataChannel(dc) {
    this.dc = dc;
    dc.onopen = () => {
      this.connected = true;
      this.transport = 'webrtc';
      this.send({ type: 'peer_join', id: this.localId, name: this.playerName });
      this._emitStatus('WebRTC P2P 直连成功！低延迟对战就绪');
    };
    dc.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        this._handleIncoming(msg);
      } catch {}
    };
    dc.onclose = () => {
      this.connected = false;
      this.peers.clear();
      this._emitStatus('WebRTC 通道已关闭', true);
    };
  }

  async createWebRTCOffer() {
    this.disconnect();
    this.transport = 'webrtc';
    const pc = this._createRTCPeer();
    this.pc = pc;
    const dc = pc.createDataChannel('voxel-strike', { ordered: false, maxRetransmits: 0 });
    this._bindDataChannel(dc);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this._waitIceComplete(pc);
    this._emitStatus('已生成 P2P 邀请码，发给好友后粘贴对方的应答码即可直连');
    return btoa(unescape(encodeURIComponent(JSON.stringify(pc.localDescription))));
  }

  async acceptWebRTCOffer(offerCode) {
    this.disconnect();
    this.transport = 'webrtc';
    const pc = this._createRTCPeer();
    this.pc = pc;
    pc.ondatachannel = (e) => this._bindDataChannel(e.channel);

    const desc = JSON.parse(decodeURIComponent(escape(atob(offerCode.trim()))));
    await pc.setRemoteDescription(desc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this._waitIceComplete(pc);
    this._emitStatus('已生成应答码，发回房主粘贴即可建立 P2P 直连');
    return btoa(unescape(encodeURIComponent(JSON.stringify(pc.localDescription))));
  }

  async completeWebRTCAnswer(answerCode) {
    if (!this.pc) throw new Error('请先创建 P2P 邀请码');
    const desc = JSON.parse(decodeURIComponent(escape(atob(answerCode.trim()))));
    await this.pc.setRemoteDescription(desc);
    this._emitStatus('正在建立 WebRTC P2P 通道...');
  }

  _waitIceComplete(pc) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') { resolve(); return; }
      const timeout = setTimeout(resolve, 2400);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
  }

  // ===== SEND & RECEIVE =====
  send(msg) {
    if (!this.connected) return;
    const packet = { ...msg, from: this.localId, fromName: this.playerName };
    if (this.transport === 'ws' && this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(packet));
    } else if (this.transport === 'local' && this.bc) {
      this.bc.postMessage(packet);
    } else if (this.transport === 'webrtc' && this.dc && this.dc.readyState === 'open') {
      this.dc.send(JSON.stringify(packet));
    }
  }

  sendState(state) {
    this.send({ type: 'state', id: this.localId, name: this.playerName, state });
  }

  pruneStalePeers(nowMs) {
    for (const [id, peer] of this.peers.entries()) {
      if (nowMs - peer.lastSeen > 6000) {
        this.peers.delete(id);
        if (this.cb.onPeerChange) this.cb.onPeerChange();
      }
    }
  }

  _handleIncoming(msg) {
    const now = performance.now();
    if (msg.type === 'welcome') {
      this.localId = msg.id;
      for (const p of (msg.peers || [])) {
        this.peers.set(p.id, { id: p.id, name: p.name, state: p.state, smooth: null, lastSeen: now, kills: 0, deaths: 0, score: 0 });
      }
      if (this.cb.onPeerChange) this.cb.onPeerChange();
    } else if (msg.type === 'pong') {
      this.pingMs = Math.round(now - msg.t);
    } else if (msg.type === 'peer_join') {
      const id = msg.id || msg.from;
      if (!id || id === this.localId) return;
      if (!this.peers.has(id)) {
        this.peers.set(id, { id, name: msg.name || 'PILOT', state: null, smooth: null, lastSeen: now, kills: 0, deaths: 0, score: 0 });
        // Reply with our presence for BroadcastChannel / WebRTC
        if (this.transport !== 'ws') {
          this.send({ type: 'peer_hello', id: this.localId, name: this.playerName });
        }
        if (this.cb.onPeerChange) this.cb.onPeerChange();
      }
    } else if (msg.type === 'peer_hello') {
      const id = msg.id || msg.from;
      if (!id || id === this.localId) return;
      if (!this.peers.has(id)) {
        this.peers.set(id, { id, name: msg.name || 'PILOT', state: null, smooth: null, lastSeen: now, kills: 0, deaths: 0, score: 0 });
        if (this.cb.onPeerChange) this.cb.onPeerChange();
      }
    } else if (msg.type === 'peer_leave') {
      const id = msg.id || msg.from;
      if (this.peers.delete(id) && this.cb.onPeerChange) this.cb.onPeerChange();
    } else if (msg.type === 'state') {
      const id = msg.id || msg.from;
      if (!id || id === this.localId) return;
      let peer = this.peers.get(id);
      if (!peer) {
        peer = { id, name: msg.name || 'PILOT', state: msg.state, smooth: { ...msg.state }, lastSeen: now, kills: 0, deaths: 0, score: 0 };
        this.peers.set(id, peer);
        if (this.cb.onPeerChange) this.cb.onPeerChange();
      } else {
        peer.name = msg.name || peer.name;
        peer.state = msg.state;
        if (!peer.smooth) peer.smooth = { ...msg.state };
        peer.lastSeen = now;
      }
    } else if (msg.type === 'shoot' || msg.type === 'hit' || msg.type === 'kill' || msg.type === 'emp' || msg.type === 'missile' || msg.type === 'bomb_event') {
      if (this.cb.onEvent) this.cb.onEvent(msg);
    }
  }

  _emitStatus(text, isError = false) {
    if (this.cb.onStatus) this.cb.onStatus(text, isError);
  }
}
