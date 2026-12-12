/**
 * room.js - one private repair room (Three.js) plus all hands-on interaction state.
 * The same class renders the player's own room and the host's spectator replica
 * (the host feeds it snapshots through apply()).
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const BY = 0.95; // motherboard surface height (world y)
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.25, ...o });
const glow = (c, i = 2) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: i });
const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cy = (r, h, s = 24) => new THREE.CylinderGeometry(r, r, h, s);
const rnd = (a, b) => a + Math.random() * (b - a);
function add(parent, geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
}

/* ---------- part models (origin = bottom centre) ---------- */
function makeRam() {
  const g = new THREE.Group();
  add(g, bx(0.008, 0.05, 0.33), mat(0x14532d), 0, 0.025, 0);
  add(g, bx(0.012, 0.04, 0.3), mat(0x2b2f3a, { metalness: 0.8, roughness: 0.3 }), 0, 0.03, 0);
  add(g, bx(0.013, 0.006, 0.29), glow(0x22d3ee, 2.5), 0, 0.052, 0);
  add(g, bx(0.009, 0.008, 0.3), mat(0xd4af37, { metalness: 1, roughness: 0.25 }), 0, 0.004, 0);
  add(g, bx(0.014, 0.022, 0.03), mat(0xf97316), 0, 0.04, -0.15); // orange tab = back end
  return g;
}
function makeGpu() {
  const g = new THREE.Group();
  add(g, bx(0.5, 0.012, 0.12), mat(0x0f172a), 0, 0.006, 0);
  add(g, bx(0.48, 0.03, 0.115), mat(0x1f2937, { metalness: 0.7, roughness: 0.35 }), 0, 0.027, 0);
  for (const x of [-0.12, 0.12]) {
    add(g, cy(0.045, 0.008, 28), mat(0x111827), x, 0.046, 0);
    add(g, new THREE.TorusGeometry(0.04, 0.004, 8, 28), glow(0xa78bfa), x, 0.051, 0).rotation.x = Math.PI / 2;
  }
  return g;
}
function makePlug(color) {
  const g = new THREE.Group();
  add(g, bx(0.05, 0.03, 0.045), mat(0x111111, { roughness: 0.7 }), 0, 0.015, 0);
  add(g, bx(0.052, 0.008, 0.047), mat(color), 0, 0.034, 0);
  return g;
}
function makeFan(bad) {
  const g = new THREE.Group();
  const frame = mat(bad ? 0x1a1411 : 0x20242e, { roughness: 0.6 });
  add(g, bx(0.2, 0.05, 0.2), frame, 0, 0.025, 0);
  const blades = new THREE.Group();
  blades.position.y = 0.056;
  g.add(blades);
  const bm = mat(bad ? 0x2b1e16 : 0x38bdf8, { roughness: 0.4, emissive: bad ? 0x000000 : 0x0a3a55 });
  for (let i = 0; i < 7; i++) {
    const a = i * 0.8976; // 2*PI/7
    add(blades, bx(0.075, 0.005, 0.028), bm, Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05).rotation.y = -a + 0.4;
  }
  add(blades, cy(0.025, 0.012), frame, 0, 0.004, 0);
  if (bad) add(g, bx(0.025, 0.012, 0.025), new THREE.MeshBasicMaterial({ color: 0xff2222 }), 0.08, 0.056, 0.08);
  g.userData.blades = blades;
  return g;
}

/** Rectangles [x0, x1, z0, z1] where dirt must not spawn (under/behind parts, so every speck is reachable). */
const KEEP_OUT = [
  [0.1, 0.3, -1.92, -1.72], [-0.4, 0.04, -2.63, -2.53], [-0.3, -0.06, -2.4, -2.16], [0.26, 0.52, -2.5, -2.1],
  [-0.56, 0, -2.02, -1.88], [-0.6, -0.34, -2.54, -2.46], [0.5, 0.62, -2.15, -2.05], [-0.56, -0.44, -2.65, -2.55],
  [0.5, 0.62, -1.83, -1.73], [-0.62, -0.5, -1.83, -1.73], [0.76, 1, -2.95, -2.66],
];

export class Room {
  constructor(renderer) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090f);
    this.scene.fog = new THREE.Fog(0x07090f, 7, 18);
    this.scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.05, 40);
    this.scene.add(this.camera);
    Object.assign(this, {
      sockets: {}, items: {}, hits: [], tools: {}, cables: [], fx: [], held: null, tool: 'hand', using: false,
      follow: false, time: 0, dir: V(0, 0, -1), _n: V(0, 0, 0), _v: V(0, 0, 0),
      clean: { brush: [], blower: [], vacuum: [] }, // grime / dust / debris
    });
    this.buildRoom();
    this.buildBoard();
    this.buildItems();
    this.buildDirt();
    this.buildTools();
    this.reset();
  }

  /* ---------- scene construction ---------- */
  buildRoom() {
    const s = this.scene;
    const wall = mat(0x1a2130, { roughness: 0.85, metalness: 0.05 });
    add(s, bx(9, 0.1, 8), mat(0x131925, { roughness: 0.28, metalness: 0.6 }), 0, -0.05, 0.5); // floor
    add(s, bx(9, 3.4, 0.1), wall, 0, 1.7, -3.5);
    add(s, bx(9, 3.4, 0.1), wall, 0, 1.7, 4.5);
    add(s, bx(0.1, 3.4, 8), wall, -4.5, 1.7, 0.5);
    add(s, bx(0.1, 3.4, 8), wall, 4.5, 1.7, 0.5);
    add(s, bx(9, 0.1, 8), wall, 0, 3.45, 0.5);
    add(s, bx(8.6, 0.05, 0.05), glow(0x22d3ee, 2.5), 0, 2.4, -3.43); // neon strips
    add(s, bx(0.05, 0.05, 7.6), glow(0xd946ef, 2.5), -4.43, 2, 0.5);
    add(s, bx(0.05, 0.05, 7.6), glow(0xd946ef, 2.5), 4.43, 2, 0.5);

    s.add(new THREE.HemisphereLight(0x9db8ff, 0x1a1020, 0.5));
    const sp = new THREE.SpotLight(0xfff0dd, 45, 10, 0.85, 0.5, 2);
    sp.position.set(0, 3.2, -1);
    sp.target.position.set(0, 0.9, -2.2);
    sp.castShadow = true;
    sp.shadow.mapSize.set(1024, 1024);
    sp.shadow.bias = -0.0005;
    s.add(sp, sp.target);
    for (const [c, x] of [[0x22d3ee, -2.4], [0xd946ef, 2.4]]) {
      const l = new THREE.PointLight(c, 6, 7, 2);
      l.position.set(x, 1.8, -2.6);
      s.add(l);
    }

    // workbench
    const metal = mat(0x2a303c, { roughness: 0.4, metalness: 0.7 });
    add(s, bx(3.4, 0.1, 1.4), metal, 0, 0.85, -2.2);
    for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, -2.8], [1.6, -2.8]]) add(s, bx(0.08, 0.8, 0.08), metal, x, 0.4, z);

    // monitor that shows the machine's health
    this.cv = Object.assign(document.createElement('canvas'), { width: 512, height: 288 });
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    add(s, bx(0.95, 0.56, 0.04), mat(0x0b0e14), 0, 1.55, -3.15);
    add(s, cy(0.03, 0.37), metal, 0, 1.08, -3.15);
    add(s, bx(0.3, 0.02, 0.2), metal, 0, 0.91, -3.15);
    
    const screen = new THREE.Mesh(
  new THREE.PlaneGeometry(0.88, 0.5),
  new THREE.MeshBasicMaterial({
    map: this.tex,
    toneMapped: false
  })
);

screen.position.set(0, 1.55, -3.128);

s.add(screen);


    // PSU + power switch
    add(s, bx(0.3, 0.2, 0.25), mat(0x111827), 0.95, 1.0, -2.8);
    add(s, bx(0.2, 0.06, 0.14), mat(0x1f2937), 1.05, 0.93, -1.7);
    this.mRed = glow(0xef4444, 2.5);
    this.mGreen = glow(0x22c55e, 3);
    this.powerBtn = add(s, cy(0.035, 0.02), this.mRed, 1.05, 0.975, -1.7);
  }

  /** Register a snap point. `ray=false` sockets (trays) are never aimed at. */
  mkSocket(id, x, y, z, w, h, d, ray = true) {
    const hit = new THREE.Mesh(bx(w, h, d), new THREE.MeshBasicMaterial({ color: 0x44ff99, transparent: true, opacity: 0, depthWrite: false }));
    hit.position.set(x, y + h / 2, z);
    hit.userData.sid = id;
    this.scene.add(hit);
    if (ray) this.hits.push(hit);
    this.sockets[id] = { id, pos: V(x, y, z), item: null };
  }

  buildBoard() {
    const s = this.scene;
    const sink = mat(0x3b4252, { metalness: 0.9, roughness: 0.3 });
    add(s, bx(1.3, 0.05, 1.0), mat(0x0b3d2e, { roughness: 0.6, metalness: 0.1 }), 0, 0.925, -2.2);
    add(s, bx(0.18, 0.03, 0.18), sink, 0.2, BY + 0.015, -1.82); // chipset heatsink
    add(s, bx(0.4, 0.035, 0.06), sink, -0.18, BY + 0.0175, -2.58); // VRM
    for (let i = 0; i < 6; i++) add(s, cy(0.012, 0.03, 12), mat(0x9ca3af, { metalness: 0.8 }), -0.55 + i * 0.035, BY + 0.015, -2.5);
    add(s, bx(1.28, 0.006, 0.01), glow(0x22d3ee, 3), 0, BY + 0.003, -1.72);
    add(s, bx(0.2, 0.012, 0.2), mat(0x9ca3af, { metalness: 0.9, roughness: 0.35 }), -0.18, BY + 0.006, -2.28);
    this.mkSocket('cpu', -0.18, BY + 0.012, -2.28, 0.24, 0.07, 0.24);
    for (let n = 1; n <= 4; n++) { // DIMM slots: D2 and D4 (blue) are the dual-channel pair
      const x = 0.3 + (n - 1) * 0.06;
      add(s, bx(0.016, 0.012, 0.36), mat(n % 2 ? 0x111827 : 0x2563eb), x, BY + 0.006, -2.3);
      add(s, bx(0.016, 0.004, 0.012), mat(0xf97316), x, BY + 0.013, -2.46); // key mark at the back end
      this.mkSocket('D' + n, x, BY + 0.006, -2.3, 0.05, 0.07, 0.38);
    }
    add(s, bx(0.5, 0.012, 0.02), mat(0x111827), -0.28, BY + 0.006, -1.95);
    this.mkSocket('PCIE', -0.28, BY + 0.035, -1.95, 0.55, 0.08, 0.14);
    for (const [id, x, z] of [['ATX24', 0.56, -2.1], ['EPS8', -0.5, -2.6], ['SATA', 0.56, -1.78], ['USBH', -0.56, -1.78]]) {
      add(s, bx(0.05, 0.02, 0.045), mat(0xe5e7eb), x, BY + 0.01, z);
      this.mkSocket(id, x, BY + 0.012, z, 0.08, 0.06, 0.08);
    }
    // parts tray (left) and scrap bin (right)
    add(s, bx(0.6, 0.04, 0.7), mat(0x0e1116), -1.25, 0.92, -2.2);
    this.mkSocket('trayG', -1.25, 0.94, -2.4, 0.1, 0.01, 0.1, false);
    this.mkSocket('trayF', -1.25, 0.94, -1.97, 0.1, 0.01, 0.1, false);
    add(s, bx(0.45, 0.04, 0.45), mat(0x1f2937), 1.4, 0.92, -1.9);
    for (const [w, d, x, z] of [[0.45, 0.02, 0, 0.215], [0.45, 0.02, 0, -0.215], [0.02, 0.45, 0.215, 0], [0.02, 0.45, -0.215, 0]]) add(s, bx(w, 0.1, d), mat(0x374151), 1.4 + x, 0.99, -1.9 + z);
    this.mkSocket('bin', 1.4, 0.94, -1.9, 0.4, 0.14, 0.4);
  }

  buildItems() {
    const def = (id, label, obj, o) => {
      obj.userData.itemId = id;
      this.scene.add(obj);
      this.items[id] = { id, label, obj, at: null, rot: o.rot || 0, rot0: o.rot || 0, locked: false, accept: [...o.goal, o.origin], ...o };
    };
    def('plugA', 'ATX 24-pin cable', makePlug(0xf5c542), { goal: ['ATX24'], origin: 'USBH', task: 'cables' });
    def('plugB', 'CPU 8-pin cable', makePlug(0x38bdf8), { goal: ['EPS8'], origin: 'SATA', task: 'cables' });
    def('ram1', 'RAM stick', makeRam(), { goal: ['D2', 'D4'], origin: 'D1', rot: 2, needRot: true, task: 'ram' });
    def('ram2', 'RAM stick', makeRam(), { goal: ['D2', 'D4'], origin: 'D3', rot: 2, needRot: true, task: 'ram' });
    def('gpu', 'graphics card', makeGpu(), { goal: ['PCIE'], origin: 'trayG', task: 'gpu' });
    def('oldFan', 'burnt CPU fan', makeFan(true), { goal: ['bin'], origin: 'cpu', task: 'fan' });
    def('newFan', 'new CPU fan', makeFan(false), { goal: ['cpu'], origin: 'trayF', task: 'fan' });
    // Cables run from the PSU to their plugs; the tube is rebuilt whenever a plug moves.
    for (const [id, a, color] of [['plugA', V(0.82, 1.0, -2.67), 0xf5c542], ['plugB', V(0.9, 1.06, -2.67), 0x38bdf8]]) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat(color, { roughness: 0.6, metalness: 0.1 }));
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.cables.push({ it: this.items[id], anchor: a, mesh, last: V(1e9, 0, 0) });
    }
  }

  buildDirt() {
    const grimeM = new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
    const dustM = mat(0xb9b4aa, { roughness: 1, metalness: 0 });
    const crumbM = [0xd1d5db, 0xf59e0b, 0xf8fafc, 0x6b7280].map((c) => mat(c, { roughness: 0.8 }));
    const disc = new THREE.CircleGeometry(1, 14);
    const sph = new THREE.SphereGeometry(1, 8, 6);
    const cube = bx(1, 1, 1);
    const onBoard = (x, z) => Math.abs(x) < 0.65 && z > -2.7 && z < -1.7;
    const spot = (pad) => {
      let x, z, n = 0;
      do { x = rnd(-0.9, 0.9); z = rnd(-2.85, -1.6); } while (n++ < 60 && KEEP_OUT.some((r) => x > r[0] && x < r[1] && z > r[2] && z < r[3]));
      return V(x, (onBoard(x, z) ? BY : 0.9) + pad, z);
    };
    const mk = (kind, mesh, pos, extra = {}) => {
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.clean[kind].push({ kind, mesh, gone: false, hp: 1, home: mesh.position.clone(), s0: mesh.scale.clone(), pulled: -1, ...extra });
    };
    for (let i = 0; i < 14; i++) { // grime -> brush
      const m = new THREE.Mesh(disc, grimeM);
      m.rotation.x = -Math.PI / 2;
      m.scale.set(rnd(0.035, 0.07), rnd(0.035, 0.07), 1);
      mk('brush', m, spot(0.0025 + i * 0.00005));
    }
    for (let i = 0; i < 20; i++) { // dust -> air blower
      const m = new THREE.Mesh(sph, dustM);
      const r = rnd(0.02, 0.04);
      m.scale.set(r, r * 0.55, r);
      mk('blower', m, spot(0.02));
    }
    for (let i = 0; i < 12; i++) { // debris -> vacuum
      const m = new THREE.Mesh(cube, crumbM[i % 4]);
      m.scale.set(rnd(0.012, 0.03), rnd(0.006, 0.012), rnd(0.012, 0.03));
      m.rotation.y = rnd(0, 3);
      const p = spot(0.008);
      mk('vacuum', m, p, { rest: p.y });
    }
  }

  buildTools() { // first-person viewmodels, parented to the camera
    const t = (name, build) => {
      const g = new THREE.Group();
      build(g);
      g.position.set(0.27, -0.25, -0.55);
      g.rotation.set(0.08, 0.22, 0);
      g.userData.base = g.position.clone();
      g.visible = false;
      this.camera.add(g);
      this.tools[name] = g;
    };
    t('brush', (g) => {
      add(g, cy(0.012, 0.17), mat(0x92400e), 0, 0, 0.02).rotation.x = Math.PI / 2;
      add(g, cy(0.018, 0.04), mat(0x9ca3af, { metalness: 1 }), 0, 0, -0.08).rotation.x = Math.PI / 2;
      add(g, bx(0.045, 0.025, 0.05), mat(0xf5deb3, { roughness: 1 }), 0, 0, -0.12);
    });
    t('blower', (g) => {
      add(g, new THREE.SphereGeometry(0.055, 16, 12), mat(0xdc2626, { roughness: 0.4 }), 0, 0, 0.06);
      add(g, cy(0.012, 0.22), mat(0x9ca3af, { metalness: 0.9 }), 0, 0, -0.1).rotation.x = Math.PI / 2;
    });
    t('vacuum', (g) => {
      add(g, cy(0.045, 0.26), mat(0x2563eb, { roughness: 0.35 }), 0, 0, 0.06).rotation.x = Math.PI / 2;
      add(g, new THREE.CylinderGeometry(0.012, 0.03, 0.14), mat(0x1f2937), 0, 0, -0.12).rotation.x = Math.PI / 2;
    });
    t('hand', (g) => add(g, new THREE.SphereGeometry(0.04, 12, 8), mat(0xe0ac69, { roughness: 0.8 }), 0, 0, 0));
  }

  /* ---------- state: reset / snapshot / progress ---------- */
  reset() {
    for (const k in this.clean) for (const c of this.clean[k]) { c.gone = true; this.setGone(c, false); }
    this.held = null;
    for (const s of Object.values(this.sockets)) s.item = null;
    for (const it of Object.values(this.items)) { it.locked = false; it.at = null; this.seat(it, it.origin, it.rot0); }
    this.setPower(false);
  }

  seat(it, sid, rot = it.rot) {
    const old = it.at && this.sockets[it.at];
    if (old && old.item === it.id) old.item = null;
    const s = this.sockets[sid];
    it.at = sid;
    it.rot = rot;
    s.item = it.id;
    it.obj.position.copy(s.pos);
    it.obj.rotation.y = (rot * Math.PI) / 2;
  }

  setGone(c, g) {
    if (c.gone === g) return;
    c.gone = g;
    if (g) { if (c.kind === 'blower') this.blow(c, this.dir); else c.mesh.visible = false; }
    else { c.hp = 1; c.fly = false; c.suck = false; c.mesh.visible = true; c.mesh.position.copy(c.home); c.mesh.scale.copy(c.s0); }
  }

  blow(c, d) { // dust takes off along the air stream and fades
    c.gone = true;
    c.fly = true;
    c.life = 1.1;
    c.vel = d.clone().multiplyScalar(rnd(2.2, 3.4)).add(V(rnd(-0.6, 0.6), rnd(0.3, 1), rnd(-0.6, 0.6)));
  }

  setPower(on) {
    if (this.on === on) return;
    this.on = on;
    this.powerBtn.material = on ? this.mGreen : this.mRed;
    const g = this.cv.getContext('2d');
    g.fillStyle = on ? '#052e16' : '#2a0a0a';
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = on ? '#4ade80' : '#f87171';
    g.font = 'bold 30px monospace';
    (on ? ['BOOT OK', 'CPU FAN: OK', 'RAM: 2 x OK', 'GPU: DETECTED'] : ['SYSTEM FAILURE', 'CPU FAN: DEAD', 'RAM: MISMATCH', 'GPU: NOT FOUND'])
      .forEach((l, i) => g.fillText(l, 24, 70 + i * 48));
    this.tex.needsUpdate = true;
  }

  ok(id) { const it = this.items[id]; return it.goal.includes(it.at) && (!it.needRot || it.rot % 4 === 0); }

  /** Fraction complete (0..1) per task id; the 'power' task is reported separately by the game. */
  progress() {
    const f = (a) => a.filter((c) => c.gone).length / a.length;
    return {
      brush: f(this.clean.brush), blower: f(this.clean.blower), vacuum: f(this.clean.vacuum),
      cables: (this.ok('plugA') + this.ok('plugB')) / 2, ram: (this.ok('ram1') + this.ok('ram2')) / 2,
      gpu: +this.ok('gpu'), fan: (this.ok('oldFan') + this.ok('newFan')) / 2,
    };
  }

  placement() { return Object.fromEntries(Object.values(this.items).filter((i) => i.at).map((i) => [i.id, i.at + ':' + i.rot])); }
  lockTask(task) { Object.values(this.items).forEach((i) => { if (i.task === task) i.locked = true; }); }

  /** Spectator: make this room match a snapshot streamed from the watched player. */
  apply(v) {
    for (const k in this.clean) {
      const a = this.clean[k];
      const n = Math.round(((v.cl && v.cl[k]) || 0) * a.length);
      a.forEach((c, i) => this.setGone(c, i < n));
    }
    for (const it of Object.values(this.items)) {
      if (v.held === it.id) { it.at = null; it.obj.position.fromArray(v.hp); continue; }
      const [sid, rot] = String((v.pl && v.pl[it.id]) || it.origin + ':' + it.rot0).split(':');
      if (this.sockets[sid] && (it.at !== sid || it.rot !== +rot)) this.seat(it, sid, +rot);
    }
    this.setPower(!!v.on);
  }

  /* ---------- player interaction ---------- */
  pickItem(rc) {
    const hits = rc.intersectObjects(Object.values(this.items).filter((i) => i !== this.held).map((i) => i.obj), true);
    for (let o = hits[0] && hits[0].object; o; o = o.parent) if (o.userData.itemId) return this.items[o.userData.itemId];
    return null;
  }
  pickSocket(rc) { const h = rc.intersectObjects(this.hits)[0]; return h ? this.sockets[h.object.userData.sid] : null; }
  pickPower(rc) { return rc.intersectObject(this.powerBtn).length > 0; }

  grab(it) {
    if (it.locked || this.held) return false;
    const s = this.sockets[it.at];
    if (s && s.item === it.id) s.item = null;
    this.prev = { at: it.at, rot: it.rot };
    it.at = null;
    this.held = it;
    return true;
  }
  rotate() { const it = this.held; if (it) { it.rot = (it.rot + 1) % 4; it.obj.rotation.y = (it.rot * Math.PI) / 2; } }
  cancel() { if (this.held) { this.seat(this.held, this.prev.at, this.prev.rot); this.held = null; } }

  /** Try to place the held part; returns an error string, or null on success. */
  drop(sid) {
    const it = this.held;
    const s = this.sockets[sid];
    if (!it || !s) return 'Aim at a slot';
    if (!it.accept.includes(sid)) return 'That part does not go there';
    if (s.item) return sid === 'cpu' ? 'Remove the burnt fan first' : 'That spot is already occupied';
    if (it.needRot && it.goal.includes(sid) && it.rot % 4) return 'Wrong way round - press R to rotate';
    this.seat(it, sid, it.rot);
    this.held = null;
    return null;
  }

  /** Cleaning tools. `ray` is the crosshair ray; `ok` is false while the previous step is unfinished. */
  use(tool, dt, ray, ok) {
    if (!ok) return;
    const o = ray.origin, d = ray.direction, v = this._v;
    if (tool === 'brush') {
      for (const c of this.clean.brush) {
        if (c.gone) continue;
        const dist = o.distanceTo(c.mesh.position);
        if (dist < 2.4 && ray.distanceSqToPoint(c.mesh.position) < (0.05 + 0.035 * dist) ** 2) {
          c.hp -= dt * 1.5;
          c.mesh.scale.copy(c.s0).multiplyScalar(Math.max(c.hp, 0.01));
          if (c.hp <= 0) this.setGone(c, true);
        }
      }
    } else if (tool === 'blower') {
      for (const c of this.clean.blower) {
        if (c.gone) continue;
        v.copy(c.mesh.position).sub(o);
        if (v.length() < 2.6 && v.normalize().dot(d) > 0.94) this.blow(c, d);
      }
    } else if (tool === 'vacuum') {
      const n = this.camera.localToWorld(this._n.set(0.25, -0.2, -0.72));
      for (const c of this.clean.vacuum) {
        if (c.gone) continue;
        const p = c.mesh.position;
        if (!c.suck) { v.copy(p).sub(o); if (v.length() < 2 && v.normalize().dot(d) > 0.92) c.suck = true; }
        if (!c.suck) continue;
        c.pulled = this.time;
        v.copy(n).sub(p);
        const dd = v.length();
        if (dd < 0.1) this.setGone(c, true);
        else p.addScaledVector(v.normalize(), Math.min(dd, 2.6 * dt));
      }
    }
  }

  setTool(name, using) { this.tool = name; this.using = using; for (const k in this.tools) this.tools[k].visible = k === name; }

  burst(p) { // ring that expands from a completed repair
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.004, 8, 40), new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true }));
    m.position.copy(p);
    m.rotation.x = Math.PI / 2;
    this.scene.add(m);
    this.fx.push({ m, t: 0 });
  }

  /** Per-frame animation. `follow` = the held part tracks the player's crosshair (own room only). */
  update(dt, follow) {
    this.time += dt;
    const t = this.time;
    this.camera.getWorldDirection(this.dir);
    if (follow && this.held) this.held.obj.position.copy(this.camera.position).addScaledVector(this.dir, 0.75).y -= 0.14;

    for (const c of this.clean.blower) {
      if (!c.fly) continue;
      c.life -= dt;
      c.vel.multiplyScalar(1 - 1.2 * dt);
      c.vel.y -= 0.3 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.scale.copy(c.s0).multiplyScalar(Math.max(c.life, 0));
      if (c.life <= 0) { c.fly = false; c.mesh.visible = false; }
    }
    for (const c of this.clean.vacuum) { // debris released mid-air drops back to the surface
      if (c.gone || t - c.pulled < 0.1) continue;
      c.suck = false;
      if (c.mesh.position.y > c.rest) c.mesh.position.y = Math.max(c.rest, c.mesh.position.y - 1.5 * dt);
    }
    const nf = this.items.newFan;
    if (this.on && nf.at === 'cpu') nf.obj.userData.blades.rotation.y += dt * 25;
    for (const c of this.cables) {
      const p = c.it.obj.position;
      if (p.equals(c.last)) continue;
      c.last.copy(p);
      const e = p.clone().add(V(0, 0.03, 0));
      const m = c.anchor.clone().lerp(e, 0.5);
      m.y += 0.1 + c.anchor.distanceTo(e) * 0.2;
      c.mesh.geometry.dispose();
      c.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([c.anchor, m, e]), 20, 0.006, 6);
    }
    for (const h of this.hits) { // glow the slots that accept the held part
      const s = this.sockets[h.userData.sid];
      h.material.opacity = this.held && this.held.accept.includes(s.id) && !s.item ? 0.22 + 0.12 * Math.sin(t * 6) : 0;
    }
    this.fx = this.fx.filter((f) => {
      f.t += dt;
      f.m.scale.setScalar(1 + f.t * 9);
      f.m.material.opacity = Math.max(0, 1 - f.t * 1.4);
      if (f.t < 0.75) return true;
      this.scene.remove(f.m);
      f.m.geometry.dispose();
      f.m.material.dispose();
      return false;
    });
    const tg = this.tools[this.tool];
    if (tg) { // tool wobble while in use
      tg.position.copy(tg.userData.base);
      if (this.using && this.tool !== 'hand') {
        const k = this.tool === 'brush' ? 1 : 0.25;
        tg.position.x += Math.sin(t * 28) * 0.03 * k;
        tg.position.y += Math.cos(t * 56) * 0.004;
        if (this.tool === 'brush') tg.position.z += Math.sin(t * 14) * 0.03;
      }
    }
  }
}
