#!/usr/bin/env node
// Zero-dependency RFC 6455 WebSocket Multiplayer Room Relay Server for Voxel Strike
// Run: node server/ws-server.js [port]

import http from 'http';
import crypto from 'crypto';

const PORT = parseInt(process.argv[2] || process.env.PORT || '8765', 10);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const rooms = new Map(); // roomId -> Map<clientId, client>
let nextClientId = 1;

function encodeFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(client, obj) {
  if (!client.socket || client.socket.destroyed) return;
  try {
    client.socket.write(encodeFrame(JSON.stringify(obj)));
  } catch {
    // ignore broken pipe
  }
}

function broadcast(roomId, obj, excludeId = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  const frame = encodeFrame(JSON.stringify(obj));
  for (const [id, c] of room.entries()) {
    if (id === excludeId || !c.socket || c.socket.destroyed) continue;
    try { c.socket.write(frame); } catch {}
  }
}

function removeClient(client) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  if (room) {
    room.delete(client.id);
    broadcast(client.roomId, { type: 'peer_leave', id: client.id });
    if (room.size === 0) rooms.delete(client.roomId);
  }
  client.roomId = null;
}

function handleMessage(client, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }

  if (msg.type === 'join') {
    removeClient(client);
    const roomId = String(msg.room || 'PUBLIC-1').slice(0, 24).toUpperCase();
    client.roomId = roomId;
    client.name = String(msg.name || `PILOT-${client.id}`).slice(0, 16);
    if (!rooms.has(roomId)) rooms.set(roomId, new Map());
    const room = rooms.get(roomId);
    const peers = [];
    for (const [id, c] of room.entries()) {
      peers.push({ id, name: c.name, state: c.lastState || null });
    }
    room.set(client.id, client);
    sendJson(client, { type: 'welcome', id: client.id, room: roomId, peers });
    broadcast(roomId, { type: 'peer_join', id: client.id, name: client.name }, client.id);
    return;
  }

  if (!client.roomId) return;

  if (msg.type === 'state') {
    client.lastState = msg.state;
    broadcast(client.roomId, { type: 'state', id: client.id, name: client.name, state: msg.state }, client.id);
  } else if (msg.type === 'ping') {
    sendJson(client, { type: 'pong', t: msg.t });
  } else if (msg.type === 'shoot' || msg.type === 'hit' || msg.type === 'kill' || msg.type === 'emp' || msg.type === 'missile' || msg.type === 'bomb_event' || msg.type === 'chat') {
    msg.from = client.id;
    msg.fromName = client.name;
    if (msg.targetId) {
      const room = rooms.get(client.roomId);
      const target = room && room.get(msg.targetId);
      if (target) sendJson(target, msg);
    } else {
      broadcast(client.roomId, msg, client.id);
    }
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify({ service: 'Voxel Strike WebSocket Relay', rooms: rooms.size }));
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = { id: `p${nextClientId++}`, name: 'PILOT', roomId: null, socket, lastState: null };
  let buf = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let payloadLen = buf[1] & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      const payload = Buffer.alloc(payloadLen);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const data = buf.subarray(offset + 4, offset + 4 + payloadLen);
        for (let i = 0; i < payloadLen; i++) payload[i] = data[i] ^ mask[i & 3];
      } else {
        buf.copy(payload, 0, offset, offset + payloadLen);
      }
      buf = buf.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) { // close
        removeClient(client);
        socket.end();
        return;
      } else if (opcode === 0x9) { // ping -> pong
        const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
        socket.write(pong);
      } else if (opcode === 0x1) { // text frame
        handleMessage(client, payload.toString('utf8'));
      }
    }
  });

  socket.on('close', () => removeClient(client));
  socket.on('error', () => removeClient(client));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[VoxelStrike WS] Listening on ws://0.0.0.0:${PORT}`);
});
