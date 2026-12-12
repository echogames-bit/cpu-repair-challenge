/**
 * main.js - client: login -> lobby -> private repair room -> leaderboard.
 * Players run the hands-on simulation locally and CLAIM progress; the server validates it.
 * The host (username "Syahirah") sees the room of one chosen player through that player's eyes.
 */
import * as THREE from 'three';
import { Room } from './room.js';
import { initAudio, sfx, loop } from './audio.js';

const $ = (s) => document.querySelector(s);
const show = (s, on = true) => $(s).classList.toggle('hidden', !on);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtT = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor((ms % 1000) / 10)).padStart(2, '0')}`;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const DURATION = 6 * 60 * 1000;

/* ---------- renderer + room ---------- */
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
const room = new Room(renderer);
const cam = room.camera;
cam.rotation.order = 'YXZ';
const resize = () => { renderer.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); };
addEventListener('resize', resize);
resize();

/* ---------- state ---------- */
const S = {
  me: null, phase: 'login', tasks: [], done: new Set(), pct: 0, deadline: 0, finished: false, powered: false,
  yaw: 0, pitch: -0.55, keys: {}, tool: 'hand', using: false, sent: {}, spy: false,
  watch: null, view: null, board: [], t: 0, last: performance.now(), vAt: 0, rAt: 0, warnAt: 0,
};
const CENTER = new THREE.Vector2(0, 0);
const rc = new THREE.Raycaster();
const tmp = new THREE.Vector3();
const locked = () => document.pointerLockElement === canvas;
const canPlay = () => S.phase === 'play' && S.me && !S.me.host && !S.finished;
const canWork = (id) => { const t = S.tasks.find((x) => x.id === id); return !t || (t.needs || []).every((n) => S.done.has(n)); };
const loopsOff = () => ['brush', 'blower', 'vacuum'].forEach((n) => loop(n, false));

let toastT;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show ' + kind;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.className = ''), kind === 'big' ? 3500 : 2200);
}
function flash(kind) { const f = $('#flash'); f.className = ''; void f.offsetWidth; f.className = 'go ' + kind; }

/* ---------- networking ---------- */
const socket = io();

function join() {
  initAudio();
  const name = $('#name').value.trim();
  socket.emit('join', { name, pin: $('#pin').value }, (r) => {
    if (!r.ok) return void ($('#err').textContent = r.error);
    S.me = { name, host: r.host, id: r.id };
    S.tasks = r.tasks;
    document.body.classList.toggle('host', r.host);
    show('#login', false);
    if (r.phase === 'playing') beginPlay(r.left);
    else if (r.phase === 'ended' && r.board) showEnd(r.board);
    else goLobby();
  });
}
$('#joinBtn').onclick = join;
$('#name').addEventListener('input', () => show('#pin', $('#name').value.trim() === 'Syahirah'));

socket.on('lobby', (d) => {
  if (!S.me || d.phase !== 'lobby') return;
  if (S.phase !== 'lobby') goLobby();
  $('#lcount').textContent = `${d.players.length} / ${d.max} players`;
  $('#hoststat').textContent = d.hostOnline ? 'Host Syahirah is online' : 'Waiting for host Syahirah to connect';
  $('#plist').innerHTML = d.players.map((p) => `<li>${esc(p.name)}${p.id === S.me.id ? ' <em>(you)</em>' : ''}</li>`).join('');
  const b = $('#startBtn');
  if (b) b.disabled = d.players.length < 1;
});
socket.on('start', (d) => {
  S.tasks = d.tasks;
  toast('Syahirah started the match - teleporting you to your repair room', 'big');
  beginPlay(d.left);
});
socket.on('tick', (d) => { S.deadline = performance.now() + d.left; });
socket.on('prog', (d) => {
  S.pct = d.pct;
  for (const id of d.done) {
    if (S.done.has(id)) continue;
    S.done.add(id);
    const t = S.tasks.find((x) => x.id === id);
    room.lockTask(id);
    room.burst(new THREE.Vector3(0, 1.0, -2.2));
    sfx.success();
    flash('good');
    toast(`Done: ${t.label} (+${t.w}%)`, 'good');
  }
});
socket.on('reject', (d) => { delete S.sent[d.id]; toast(d.reason, 'bad'); }); // re-claimed on the next report
socket.on('finished', (d) => {
  S.finished = true;
  document.exitPointerLock();
  loopsOff();
  sfx.win();
  show('#lockmsg', false);
  toast(`PC repaired in ${fmtT(d.time)} - waiting for the others`, 'big');
});
socket.on('ended', (d) => { if (S.me) showEnd(d.board); });
socket.on('spy', (on) => { S.spy = on; });
socket.on('view', ({ id, v }) => { if (id === S.watch) S.view = v; });
socket.on('feed', (t) => {
  const li = document.createElement('li');
  li.textContent = t;
  $('#feed').prepend(li);
  while ($('#feed').children.length > 8) $('#feed').lastChild.remove();
});
socket.on('board', (b) => {
  S.board = b;
  if (!S.me || !S.me.host || S.phase !== 'play') return;
  if (!S.watch && b.length) watch(b[0].id);
  renderBoard();
});

/* ---------- screens ---------- */
function goLobby() {
  S.phase = 'lobby';
  for (const s of ['#hud', '#admin', '#end', '#count']) show(s, false);
  show('#lobby');
  if (document.pointerLockElement) document.exitPointerLock();
  loopsOff();
  room.reset();
  room.setTool('none', false);
  // The Start button is only ever created for the host; everyone else just gets a waiting message.
  const a = $('#lobbyActions');
  if (S.me.host) {
    a.innerHTML = '<button id="startBtn">Start game</button>';
    $('#startBtn').onclick = () => socket.emit('start');
  } else a.innerHTML = '<p class="wait">Waiting for Syahirah to start the match.</p>';
}

function beginPlay(left) {
  Object.assign(S, { phase: 'play', done: new Set(), pct: 0, finished: false, powered: false, sent: {}, watch: null, view: null, tool: 'hand', using: false, deadline: performance.now() + left });
  room.reset();
  show('#lobby', false);
  show('#end', false);
  show('#hud');
  show('#admin', S.me.host);
  show('#lockmsg', !S.me.host);
  flash('tp'); // teleport flash
  sfx.snap();
  cam.position.set(0, 1.65, -0.3);
  S.yaw = 0;
  S.pitch = -0.55;
  $('#tasks').innerHTML = S.tasks.map((t) => `<li data-id="${t.id}"><span class="chk"></span>${esc(t.label)}<em></em></li>`).join('');
  selectTool('hand');
}

function showEnd(board) {
  S.phase = 'end';
  document.exitPointerLock();
  loopsOff();
  room.setTool('none', false);
  for (const s of ['#hud', '#admin', '#lobby', '#count']) show(s, false);
  show('#end');
  const win = board[0] && board[0].status === 'finished';
  $('#endTitle').textContent = win ? `${board[0].name} wins` : 'Nobody repaired the PC in time';
  $('#lb').innerHTML = '<tr><th>Rank</th><th>Player</th><th>Result</th><th>Time</th></tr>' + board.map((r) =>
    `<tr class="${r.id === S.me.id ? 'me' : ''} ${r.status}"><td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.status === 'finished' ? 'Repaired' : `Failed at ${r.pct}%`}</td><td>${r.time ? fmtT(r.time) : '-'}</td></tr>`).join('');
  const a = $('#endActions');
  if (S.me.host) { a.innerHTML = '<button id="again">New match</button>'; $('#again').onclick = () => socket.emit('reset'); }
  else a.innerHTML = '<p class="wait">Waiting for Syahirah to start a new match.</p>';
}

/* ---------- host panel ---------- */
function watch(id) { S.watch = id; S.view = null; room.reset(); socket.emit('watch', id); renderBoard(); }
function step(dir) {
  if (!S.board.length) return;
  const i = S.board.findIndex((r) => r.id === S.watch);
  watch(S.board[(i + dir + S.board.length) % S.board.length].id);
}
function renderBoard() {
  $('#board').innerHTML = S.board.map((r) =>
    `<li data-id="${esc(r.id)}" class="${r.id === S.watch ? 'on' : ''} ${r.status}"><span>${r.rank === 1 && r.pct > 0 ? 'Lead' : r.rank}</span><b>${esc(r.name)}</b><i style="--w:${r.pct}%"></i><em>${r.status === 'finished' ? fmtT(r.time) : r.status === 'failed' ? 'Failed' : r.pct + '%'}</em></li>`).join('');
  const w = S.board.find((r) => r.id === S.watch);
  $('#watching').textContent = w ? `Watching ${w.name} at ${w.pct}%` : 'Pick a player to watch';
}
$('#board').onclick = (e) => { const li = e.target.closest('li'); if (li) watch(li.dataset.id); };
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);

/* ---------- input ---------- */
function selectTool(t) {
  if (room.held) return toast('Put the part down first');
  S.tool = t;
  document.querySelectorAll('#tools span').forEach((s) => s.classList.toggle('on', s.dataset.t === t));
}
function pressPower() {
  const left = S.tasks.filter((t) => t.id !== 'power' && !S.done.has(t.id)).length;
  if (left) { sfx.fail(); return toast(`Finish the repairs first (${left} left)`, 'bad'); }
  S.powered = true;
  room.setPower(true);
  sfx.boot();
}
function interact() {
  rc.setFromCamera(CENTER, cam);
  rc.far = 3.4;
  if (room.held) {
    const s = room.pickSocket(rc);
    if (!s) return toast('Aim at a glowing slot');
    const err = room.drop(s.id);
    if (err) { sfx.fail(); toast(err, 'bad'); } else sfx.snap();
    return;
  }
  if (room.pickPower(rc)) return pressPower();
  const it = room.pickItem(rc);
  if (!it) return;
  if (it.locked) toast('That part is already repaired');
  else if (room.grab(it)) sfx.click();
}
$('#lockmsg').onclick = () => canvas.requestPointerLock();
canvas.onclick = () => { if (canPlay() && !locked()) canvas.requestPointerLock(); };
document.addEventListener('pointerlockchange', () => show('#lockmsg', !!canPlay() && !locked()));
addEventListener('mousemove', (e) => {
  if (!locked()) return;
  S.yaw -= e.movementX * 0.0022;
  S.pitch = clamp(S.pitch - e.movementY * 0.0022, -1.45, 1.45);
});
addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !locked() || !canPlay()) return;
  if (room.held || S.tool === 'hand') interact();
  else S.using = true;
});
addEventListener('mouseup', () => { S.using = false; });
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') { if (e.key === 'Enter' && S.phase === 'login') join(); return; }
  S.keys[e.code] = true;
  if (S.me && S.me.host && S.phase === 'play') {
    if (e.code === 'ArrowRight' || e.code === 'BracketRight') step(1);
    if (e.code === 'ArrowLeft' || e.code === 'BracketLeft') step(-1);
  }
  if (!canPlay() || !locked()) return;
  if (/^Digit[1-4]$/.test(e.code)) selectTool(['brush', 'blower', 'vacuum', 'hand'][+e.code.slice(5) - 1]);
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyR' && room.held) { room.rotate(); sfx.click(); }
  if (e.code === 'KeyQ' && room.held) { room.cancel(); sfx.click(); }
});
addEventListener('keyup', (e) => { delete S.keys[e.code]; });
document.querySelectorAll('#tools span').forEach((s) => { s.onclick = () => canPlay() && selectTool(s.dataset.t); });

/* ---------- per-frame logic ---------- */
function report() { // claim progress; the server validates order, timing and rate
  const p = { ...room.progress(), power: S.powered ? 1 : 0 };
  for (const t of S.tasks) {
    const v = Math.floor((p[t.id] || 0) * 100) / 100;
    if (v > (S.sent[t.id] || 0)) { S.sent[t.id] = v; socket.emit('task', { id: t.id, p: v }); }
  }
}
function sendView(use) {
  const p = room.progress();
  socket.volatile.emit('view', {
    p: cam.position.toArray(), y: S.yaw, t: S.pitch, tool: room.held ? 'none' : S.tool, use, on: S.powered,
    held: room.held ? room.held.id : null, hp: room.held ? room.held.obj.position.toArray() : [0, 0, 0],
    cl: { brush: p.brush, blower: p.blower, vacuum: p.vacuum }, pl: room.placement(),
  });
}

function play(dt) {
  const left = S.deadline - performance.now();
  const started = left <= DURATION;
  const ok = !!canPlay() && locked() && started;
  if (ok) {
    const k = S.keys;
    const f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
    const r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
    const sp = 2.4 * dt, sx = Math.sin(S.yaw), cz = Math.cos(S.yaw), p = cam.position;
    p.x = clamp(p.x + (-sx * f + cz * r) * sp, -3.8, 3.8);
    p.z = clamp(p.z + (-cz * f - sx * r) * sp, -1.15, 4);
  }
  cam.position.y = 1.65;
  cam.rotation.set(S.pitch, S.yaw, 0);
  rc.setFromCamera(CENTER, cam);
  rc.far = 3.4;

  const using = ok && S.using && !room.held && S.tool !== 'hand';
  room.setTool(room.held ? 'none' : S.tool, using);
  const can = using && canWork(S.tool);
  if (using) {
    room.use(S.tool, dt, rc.ray, can);
    if (!can && performance.now() - S.warnAt > 1500) {
      S.warnAt = performance.now();
      sfx.fail();
      toast(S.tool === 'blower' ? 'Brush the grime off first' : 'Blow the dust away first', 'bad');
    }
  }
  for (const n of ['brush', 'blower', 'vacuum']) loop(n, can && S.tool === n);

  let hint = '';
  if (ok) {
    if (room.held) hint = 'Click or E: place   R: rotate   Q: put back';
    else if (S.tool === 'hand') {
      const it = room.pickItem(rc);
      hint = it ? (it.locked ? `${it.label} (repaired)` : `Click or E: pick up ${it.label}`) : room.pickPower(rc) ? 'Click: power on' : '';
    } else hint = 'Hold click to use';
  }
  $('#hint').textContent = hint;

  const now = performance.now();
  if (started && !S.finished && now - S.rAt > 250) { S.rAt = now; report(); }
  if (started && now - S.vAt > (S.spy ? 100 : 1000)) { S.vAt = now; sendView(using); }
}

function spectate(dt) {
  const v = S.view;
  if (!v) return idle(S.t);
  const a = 1 - Math.pow(0.001, dt); // frame-rate independent smoothing
  cam.position.lerp(tmp.fromArray(v.p), a);
  S.yaw = lerpAngle(S.yaw, v.y, a);
  S.pitch += (v.t - S.pitch) * a;
  cam.rotation.set(S.pitch, S.yaw, 0);
  room.apply(v);
  room.setTool(v.tool, v.use);
}

function idle(t) { // slow orbit behind the lobby / results cards
  cam.position.set(Math.sin(t * 0.2) * 2.6, 1.7, -0.3 + Math.cos(t * 0.2) * 0.6);
  cam.lookAt(0, 0.95, -2.2);
}

function hud() {
  const left = S.deadline - performance.now();
  const pre = left > DURATION;
  $('#timer').textContent = fmt(Math.min(left, DURATION));
  $('#timer').classList.toggle('low', !pre && left < 60000);
  $('#count').textContent = pre ? Math.ceil((left - DURATION) / 1000) : '';
  show('#count', pre);
  $('#bar').style.width = S.pct + '%';
  $('#pct').textContent = S.pct + '%';
  document.querySelectorAll('#tasks li').forEach((li) => {
    const id = li.dataset.id, done = S.done.has(id), p = S.sent[id] || 0;
    li.classList.toggle('done', done);
    li.querySelector('em').textContent = !done && p > 0 ? Math.round(p * 100) + '%' : '';
  });
  if (!pre && left <= 0 && !S.finished && S.me && !S.me.host) { // time ran out before the repair was complete
    S.finished = true;
    document.exitPointerLock();
    loopsOff();
    sfx.fail();
    toast("Time's up - the repair failed", 'big');
  }
}

renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - S.last) / 1000);
  S.last = now;
  S.t += dt;
  const host = !!(S.me && S.me.host);
  if (S.phase === 'play') (host ? spectate : play)(dt);
  else idle(S.t);
  room.update(dt, S.phase === 'play' && !host);
  renderer.render(room.scene, cam);
});
setInterval(() => { if (S.phase === 'play') hud(); }, 100);
