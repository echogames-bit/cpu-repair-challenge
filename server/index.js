'use strict';
/**
 * CPU Repair Challenge - authoritative game server (Express + Socket.IO).
 *
 * Authority model
 *  - The server owns the lobby, the match clock, task order/dependencies, progress %, finish times and the leaderboard.
 *  - Every player has a private server-side room record (the `players` Map) and a private client scene; rooms never share state.
 *  - Clients run the hands-on simulation (tool use, dragging parts) and CLAIM task progress. The server validates the claim
 *    (dependencies, elapsed-time plausibility, deadline, rate limits) before accepting it.
 *  - Only the host (username exactly "Syahirah") may start, reset or spectate. The host is an admin, not a competitor.
 *  - Views are relayed only for the one player the host is watching, so 20 players stay cheap.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const HOST_NAME = 'Syahirah';
const HOST_PIN = process.env.HOST_PIN || ''; // optional extra protection for the host name
const MAX_PLAYERS = 20;
const DURATION = 6 * 60 * 1000;  // every player gets exactly 6 minutes
const PRE_START = 4000;          // teleport countdown before the clock starts
const GRACE = 1000;              // network latency allowance at the deadline
const MIN_STEP_MS = 4000;        // the n-th completed task needs at least n * 4s of match time (anti-cheat)

/** Task list shared with clients. `w` = percentage weight (sums to 100). */
const TASKS = [
  { id: 'brush', label: 'Scrub the grime off with the brush', w: 12 },
  { id: 'blower', label: 'Blow the dust away with the air blower', w: 12, needs: ['brush'] },
  { id: 'vacuum', label: 'Vacuum up the leftover debris', w: 12, needs: ['blower'] },
  { id: 'cables', label: 'Reconnect the 2 mis-plugged power cables', w: 14 },
  { id: 'ram', label: 'Reseat both RAM sticks in the blue slots', w: 14 },
  { id: 'gpu', label: 'Reattach the graphics card to the PCIe slot', w: 12 },
  { id: 'fan', label: 'Replace the burnt CPU fan', w: 14 },
  { id: 'power', label: 'Power the PC on', w: 10, needs: ['brush', 'blower', 'vacuum', 'cables', 'ram', 'gpu', 'fan'] },
];
const TASK_BY_ID = Object.fromEntries(TASKS.map((t) => [t.id, t]));

const app = express();
app.get('/health', (_req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, '..', 'public')));
// Serve Three.js from npm so the game has no CDN dependency.
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three')));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });

const game = { phase: 'lobby', startAt: 0, timer: null }; // phase: lobby | playing | ended
const players = new Map(); // socket.id -> player record (one private room each)
let hostSocket = null;

const newPlayer = (id, name) => ({ id, name, status: 'lobby', progress: {}, done: {}, finish: null, view: null, left: false });
const pct = (p) => Math.min(100, Math.round(TASKS.reduce((s, t) => s + t.w * (p.progress[t.id] || 0), 0)));
const num = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : 0);
const vec = (a) => (Array.isArray(a) ? a.slice(0, 3).map(num) : [0, 0, 0]);
const tooFast = (socket, key, ms) => {
  const now = Date.now();
  if (now - (socket.data['t_' + key] || 0) < ms) return true;
  socket.data['t_' + key] = now;
  return false;
};

/** Whitelist + clamp a spectator snapshot before relaying it to the host. */
function cleanView(v = {}) {
  const cl = v.cl || {};
  return {
    p: vec(v.p), y: num(v.y), t: num(v.t),
    tool: String(v.tool || '').slice(0, 8), use: !!v.use, on: !!v.on,
    held: v.held ? String(v.held).slice(0, 12) : null, hp: vec(v.hp),
    cl: { brush: num(cl.brush), blower: num(cl.blower), vacuum: num(cl.vacuum) },
    pl: Object.fromEntries(Object.entries(v.pl || {}).slice(0, 12).map(([k, s]) => [String(k).slice(0, 12), String(s).slice(0, 12)])),
  };
}

/** Leaderboard: finishers by time, then everyone else by progress. */
function standings() {
  const rows = [...players.values()].map((p) => ({
    id: p.id, name: p.name, status: p.status, pct: pct(p), time: p.finish, tasks: Object.keys(p.done).length,
  }));
  rows.sort((a, b) => {
    const fa = a.status === 'finished', fb = b.status === 'finished';
    if (fa !== fb) return fa ? -1 : 1;
    if (fa) return a.time - b.time;
    return b.pct - a.pct || a.name.localeCompare(b.name);
  });
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

const pushLobby = () =>
  io.emit('lobby', {
    phase: game.phase, max: MAX_PLAYERS, hostOnline: !!hostSocket,
    players: [...players.values()].map((p) => ({ id: p.id, name: p.name })),
  });
const feed = (text) => hostSocket && hostSocket.emit('feed', text);
const timeLeft = () => Math.max(0, game.startAt + DURATION - Date.now());

function endGame() {
  if (game.phase !== 'playing') return;
  clearInterval(game.timer);
  game.phase = 'ended';
  for (const p of players.values()) if (p.status === 'playing') p.status = 'failed';
  io.emit('ended', { board: standings() });
  pushLobby();
}
const maybeEnd = () => {
  if (game.phase === 'playing' && ![...players.values()].some((p) => p.status === 'playing')) endGame();
};

/** 2 Hz heartbeat: clock for everyone, live standings for the host. */
function tick() {
  io.emit('tick', { left: timeLeft() });
  if (hostSocket) hostSocket.emit('board', standings());
  if (Date.now() > game.startAt + DURATION + GRACE) endGame(); // anyone unfinished fails
}

io.on('connection', (socket) => {
  socket.on('join', (data, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (socket.data.name) return reply({ ok: false, error: 'Already joined' });
    const name = String((data && data.name) || '').trim();
    const fail = (error) => reply({ ok: false, error });
    if (!/^[\w .-]{2,16}$/.test(name)) return fail('Username must be 2-16 characters (letters, numbers, space . _ -)');
    const isHost = name === HOST_NAME; // exact, case-sensitive match

    if (isHost) {
      if (HOST_PIN && (data && data.pin) !== HOST_PIN) return fail('Wrong host PIN');
      if (hostSocket) return fail('The host is already connected');
      hostSocket = socket;
      socket.data.host = true;
    } else {
      if (name.toLowerCase() === HOST_NAME.toLowerCase()) return fail('That name is reserved for the host');
      if (game.phase !== 'lobby') return fail('A match is in progress - join the next round');
      if (players.size >= MAX_PLAYERS) return fail(`Lobby is full (${MAX_PLAYERS}/${MAX_PLAYERS})`);
      if ([...players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) return fail('Username already taken');
      players.set(socket.id, newPlayer(socket.id, name));
    }
    socket.data.name = name;
    reply({
      ok: true, host: isHost, id: socket.id, tasks: TASKS, phase: game.phase,
      left: game.phase === 'playing' ? timeLeft() : 0, board: game.phase === 'ended' ? standings() : null,
    });
    pushLobby();
  });

  // Host only: start the match. Everyone is teleported into their own private room.
  socket.on('start', () => {
    if (!socket.data.host || game.phase !== 'lobby' || players.size < 1) return;
    game.phase = 'playing';
    game.startAt = Date.now() + PRE_START;
    for (const p of players.values()) Object.assign(p, newPlayer(p.id, p.name), { status: 'playing' });
    socket.data.watch = null;
    io.emit('start', { tasks: TASKS, left: DURATION + PRE_START });
    clearInterval(game.timer);
    game.timer = setInterval(tick, 500);
    pushLobby();
  });

  // Player claims progress on a task (p in 0..1). Validated here.
  socket.on('task', (msg) => {
    const pl = players.get(socket.id);
    if (!pl || game.phase !== 'playing' || pl.status !== 'playing' || !msg || tooFast(socket, 'task', 40)) return;
    const t = TASK_BY_ID[msg.id];
    const now = Date.now();
    if (!t || now < game.startAt || now > game.startAt + DURATION + GRACE || pl.done[t.id]) return;
    const p = Math.max(0, Math.min(1, Number(msg.p) || 0));
    if (p <= (pl.progress[t.id] || 0)) return;

    if (p >= 1) {
      if (!(t.needs || []).every((n) => pl.done[n])) return socket.emit('reject', { id: t.id, reason: 'Finish the earlier steps first' });
      const elapsed = now - game.startAt;
      if (elapsed < (Object.keys(pl.done).length + 1) * MIN_STEP_MS) return socket.emit('reject', { id: t.id, reason: 'Too fast - that step looks impossible' });
      pl.done[t.id] = elapsed;
      feed(`${pl.name} finished: ${t.label}`);
    }
    pl.progress[t.id] = p;
    socket.emit('prog', { pct: pct(pl), done: Object.keys(pl.done) });

    if (Object.keys(pl.done).length === TASKS.length) {
      pl.status = 'finished';
      pl.finish = pl.done.power;
      socket.emit('finished', { time: pl.finish });
      feed(`${pl.name} repaired the PC!`);
      maybeEnd();
    }
  });

  // Player snapshot (position, tool, part placements) - stored, relayed only to a watching host.
  socket.on('view', (v) => {
    const pl = players.get(socket.id);
    if (!pl || game.phase !== 'playing' || tooFast(socket, 'view', 60)) return;
    pl.view = cleanView(v);
    if (hostSocket && hostSocket.data.watch === socket.id) hostSocket.volatile.emit('view', { id: socket.id, v: pl.view });
  });

  // Host switches the player being spectated.
  socket.on('watch', (id) => {
    if (!socket.data.host) return;
    if (socket.data.watch) io.to(socket.data.watch).emit('spy', false);
    socket.data.watch = players.has(id) ? id : null;
    if (!socket.data.watch) return;
    io.to(id).emit('spy', true); // watched client now streams at 10 Hz
    const pl = players.get(id);
    if (pl.view) socket.emit('view', { id, v: pl.view });
  });

  // Host only: back to the lobby for another round.
  socket.on('reset', () => {
    if (!socket.data.host || game.phase !== 'ended') return;
    for (const [id, p] of players) {
      if (p.left) players.delete(id);
      else Object.assign(p, newPlayer(id, p.name));
    }
    game.phase = 'lobby';
    pushLobby();
  });

  socket.on('disconnect', () => {
    if (socket === hostSocket) {
      if (socket.data.watch) io.to(socket.data.watch).emit('spy', false);
      hostSocket = null;
    } else if (players.has(socket.id)) {
      const p = players.get(socket.id);
      if (game.phase === 'lobby') players.delete(socket.id);
      else {
        p.left = true;
        if (p.status === 'playing') p.status = 'failed';
        maybeEnd();
      }
    }
    pushLobby();
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`CPU Repair Challenge listening on :${PORT}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
