// traffic.js — AI trafik: gerçek yol grafı üzerinde ilerleyen araçlar (TrafficSim, saf mantık) + görsel havuz (TrafficView, Three.js)
import * as THREE from 'three';
import { ROAD_WIDTH, ROAD_SPEED } from './map.js';
import { loadGLB, normalizeModel } from './car.js';

const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const CAR_LEN = 4.4, CAR_W = 1.9;

/* ------------------------------------------------------------------ */
/*  Simülasyon (Three.js'e bağımlı değil — headless test edilebilir)     */
/*  Eksenler: x doğu, z güney. Yön h: ileri (cos h, sin h), sağ (-sin h, cos h). Sağdan trafik. */
/* ------------------------------------------------------------------ */
export class TrafficSim {
  /** @param {{x,z,adj:{to,len,cls,name}[]}[]} graph  @param {number[]} comp  ulaşılabilir düğüm indeksleri */
  constructor(graph, comp, { max = 16, rand = Math.random, spawnMin = 70, spawnMax = 200, despawn = 230 } = {}) {
    this.g = graph; this.comp = comp.filter(i => graph[i].adj.length > 0); this.max = max; this.rand = rand;
    this.spawnMin = spawnMin; this.spawnMax = spawnMax; this.despawn = despawn; this.t = 0; this.acc = 0;
    this.cars = []; for (let i = 0; i < max; i++) this.cars.push(this._blank(i));
    this.stats = { respawns: 0, uturns: 0, hits: 0 };
  }
  _blank(id) { return { id, active: false, a: 0, b: 0, prev: -1, s: 0, len: 1, dx: 1, dz: 0, cls: 0, x: 0, z: 0, h: 0, v: 0, lane: 1.6, vBase: 8, sig: 0, braking: false, reactT: 0, stopT: 0, next: null, nextDelta: 0, uturn: false, color: 0, gap: 99 }; }

  /** Boş düğümde (oyuncuya 70–200 m) araç doğur. force: mesafe şartını gevşet. */
  spawn(car, player, first = false) {
    for (let t = 0; t < 60; t++) {
      const ni = this.comp[(this.rand() * this.comp.length) | 0], n = this.g[ni], d = Math.hypot(n.x - player.x, n.z - player.z);
      if (d < (first ? 35 : this.spawnMin) || d > this.spawnMax) continue;
      if (this.cars.some(c => c.active && c !== car && Math.hypot(c.x - n.x, c.z - n.z) < 14)) continue;
      const e = n.adj[(this.rand() * n.adj.length) | 0]; this._enter(car, ni, e);
      car.s = 0; car.prev = -1; car.active = true; car.reactT = 0; car.stopT = 0; car.sig = 0; car.uturn = false;
      car.color = (this.rand() * 6) | 0; car.vBase = ROAD_SPEED[e.cls] * (0.7 + this.rand() * 0.25); car.v = car.vBase * 0.5;
      const h = Math.atan2(car.dz, car.dx); car.h = h; this._place(car, 1);
      this.stats.respawns++; return true;
    }
    car.active = false; return false;
  }
  _enter(car, a, e) {
    const A = this.g[a], B = this.g[e.to], dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz) || 1;
    car.a = a; car.b = e.to; car.len = L; car.dx = dx / L; car.dz = dz / L; car.cls = e.cls; car.lane = ROAD_WIDTH[e.cls] / 4; car.next = null;
  }
  _place(car, k) {
    const A = this.g[car.a], bx = A.x + car.dx * car.s, bz = A.z + car.dz * car.s, rx = -Math.sin(car.h), rz = Math.cos(car.h);
    const tx = bx + rx * car.lane, tz = bz + rz * car.lane;
    if (k >= 1) { car.x = tx; car.z = tz; } else { car.x += (tx - car.x) * k; car.z += (tz - car.z) * k; }
  }
  /** Kavşakta bir sonraki kolu seç (geri dönüş hariç; çıkmazsa U dönüşü) */
  _choose(car) {
    const n = this.g[car.b], opts = n.adj.filter(e => e.to !== car.a);
    if (!opts.length) { const back = n.adj.find(e => e.to === car.a) || n.adj[0]; return { e: back, delta: Math.PI, uturn: true }; }
    let best = null, tot = 0; const ws = [];
    for (const e of opts) {
      const B = this.g[e.to], dx = B.x - n.x, dz = B.z - n.z, L = Math.hypot(dx, dz) || 1, d = wrap(Math.atan2(dz, dx) - Math.atan2(car.dz, car.dx));
      const w = (Math.abs(d) < 0.35 ? 3 : Math.abs(d) < 1.3 ? 1.5 : 0.4) * (e.cls === car.cls ? 1.3 : 1); ws.push([w, e, d]); tot += w;
    }
    let r = this.rand() * tot; for (const w of ws) { r -= w[0]; if (r <= 0) { best = w; break; } } best = best || ws[0];
    return { e: best[1], delta: best[2], uturn: false };
  }
  /** Oyuncu korna çaldı: yakın araçlar kısa süre durup tepki verir */
  horn(px, pz, radius = 22) { for (const c of this.cars) if (c.active && Math.hypot(c.x - px, c.z - pz) < radius) c.reactT = Math.max(c.reactT, 1.3); }

  /**
   * @param {{x,z,h,vf,speed}} P oyuncu durumu  @returns {{type:'hit',severity:number,push:[number,number]}[]}
   */
  update(dt, P) {
    dt = Math.min(dt, 0.05); this.t += dt; const events = [];
    const ph = P.h, pc = Math.cos(ph), ps = Math.sin(ph), pvx = pc * P.vf, pvz = ps * P.vf;
    for (const c of this.cars) {
      if (!c.active) continue;
      const hx = Math.cos(c.h), hz = Math.sin(c.h), rx = -hz, rz = hx;
      // --- ön engel: diğer araçlar + oyuncu
      let gap = 99, lv = 99, who = null;
      const probe = (x, z, vx, vz, isP) => {
        const dx = x - c.x, dz = z - c.z, f = dx * hx + dz * hz, l = dx * rx + dz * rz;
        if (f > 0.5 && f < 45 && Math.abs(l) < (c.uturn || Math.abs(c.nextDelta) > 0.5 ? 2.6 : 2.0)) { const g = f - CAR_LEN; if (g < gap) { gap = g; lv = vx * hx + vz * hz; who = isP; } }
      };
      for (const o of this.cars) if (o !== c && o.active) probe(o.x, o.z, Math.cos(o.h) * o.v, Math.sin(o.h) * o.v, false);
      probe(P.x, P.z, pvx, pvz, true);
      c.gap = gap;
      // --- hedef hız: yol hızı, viraj/kavşak yavaşlaması, takip mesafesi
      const remain = c.len - c.s; let vT = c.vBase;
      if (!c.next && remain < 38) { c.next = this._choose(c); c.nextDelta = c.next.delta; }
      if (c.next) {
        const cur = Math.abs(c.next.delta), nodeDeg = this.g[c.b].adj.length;
        if (c.next.uturn) vT = Math.min(vT, 2.6); else if (remain < 22) vT = Math.min(vT, c.vBase * (1 - clamp(cur / 1.3, 0, 0.72)), nodeDeg >= 3 ? 6.5 : vT);
        // sinyal: sadece gerçek kavşakta/çıkmazda ve dönüşten ~30 m önce
        c.sig = (nodeDeg >= 3 || c.next.uturn) && remain < 30 ? (c.next.uturn ? -1 : cur > 0.4 ? Math.sign(c.next.delta) : 0) : 0;
      } else c.sig = 0;
      // kavşak önceliği: düğümde (≤6.5 m) daha düşük numaralı araç varsa bekle (kilitlenmeyi önlemek için id sırası)
      if (remain < 12 && this.g[c.b].adj.length >= 3) { const nb = this.g[c.b]; for (const o of this.cars) if (o !== c && o.active && o.id < c.id && !(o.a === c.a && o.b === c.b) && Math.hypot(o.x - nb.x, o.z - nb.z) < 6.5) { vT = 0; break; } }
      const want = 3 + c.v * 1.1;
      if (gap < want) { const lead = Math.max(0, lv); vT = Math.min(vT, lead * clamp((gap - 1.8) / (want - 1.8), 0, 1)); }
      if (who === true && gap < want * 0.45 && c.v > 3 && c.reactT <= 0 && P.speed > 2) c.reactT = 1.0; // oyuncu önüne kesti: sert fren + duraksama
      if (c.reactT > 0) { c.reactT -= dt; vT = 0; }
      if (c.stopT > 0) { c.stopT -= dt; vT = 0; }
      // --- hız (öğrenilmiş makul ivme/frenleme)
      const dv = vT - c.v, a = dv > 0 ? 2.6 : (gap < 3 || c.reactT > 0 ? 9 : 4.5);
      const pv = c.v; c.v = Math.max(0, c.v + clamp(dv, -a * dt, a * dt)); c.braking = c.v < pv - 0.02 || vT < 0.3;
      // --- ilerle
      c.s += c.v * dt;
      while (c.s >= c.len) {
        c.s -= c.len; const nx = c.next || this._choose(c); if (nx.uturn) this.stats.uturns++;
        const from = c.b; c.prev = c.a; this._enter(c, from, nx.e); c.next = null; c.nextDelta = 0; c.uturn = nx.uturn;
        if (c.uturn) c.s = Math.min(c.s, c.len * 0.5);
      }
      if (c.uturn && c.s > 6) c.uturn = false;
      // --- yön (yumuşak) ve konum; şerit ofseti yumuşatılmış yöne göre → köşede sıçrama yok
      const th = Math.atan2(c.dz, c.dx); c.h += wrap(th - c.h) * Math.min(1, dt * (c.uturn ? 3.5 : 5)); this._place(c, 1);
    }
    // --- oyuncu çarpışması: 3 daire, yumuşak tepki (fizik patlamaz)
    const pcirc = [-1.3, 0, 1.3];
    for (const c of this.cars) {
      if (!c.active) continue; let worst = 0, px = 0, pz = 0;
      const hx = Math.cos(c.h), hz = Math.sin(c.h);
      for (const a of pcirc) for (const b of pcirc) {
        const ax = P.x + pc * a, az = P.z + ps * a, bx = c.x + hx * b, bz = c.z + hz * b, dx = ax - bx, dz = az - bz, d = Math.hypot(dx, dz), ov = 2.0 - d;
        if (ov > worst) { worst = ov; px = dx / (d || 1); pz = dz / (d || 1); }
      }
      if (worst > 0) {
        const rel = Math.hypot(pvx - Math.cos(c.h) * c.v, pvz - Math.sin(c.h) * c.v), push = Math.min(0.5, worst * 0.6);
        c.x -= px * push * 0.5; c.z -= pz * push * 0.5; c.v *= 0.3; c.stopT = Math.max(c.stopT, 1.6);
        if (!c.hitCd || this.t > c.hitCd) { c.hitCd = this.t + 1.5; this.stats.hits++; events.push({ type: 'hit', severity: rel, push: [px * push, pz * push], car: c }); }
      }
    }
    // --- uzaklaşan araçları geri dönüştür (her 0.4 sn)
    this.acc += dt;
    if (this.acc > 0.4) {
      this.acc = 0;
      for (const c of this.cars) { if (!c.active) { this.spawn(c, P, false); continue; } if (Math.hypot(c.x - P.x, c.z - P.z) > this.despawn) { c.active = false; this.spawn(c, P, false); } }
    }
    return events;
  }
  fill(P) { for (const c of this.cars) this.spawn(c, P, true); }
  get activeCount() { let n = 0; for (const c of this.cars) if (c.active) n++; return n; }
}

/* ------------------------------------------------------------------ */
/*  Görsel: araç havuzu                                                */
/* ------------------------------------------------------------------ */
const PAINTS = [0xc0392b, 0x2e86c1, 0xecf0f1, 0x27ae60, 0x7f8c8d, 0x2c3e50];
const G = {}; // paylaşılan geometri/materyal
function shared() {
  if (G.ok) return G; G.ok = true;
  G.body = new THREE.BoxGeometry(4.3, 0.7, 1.8).translate(0, 0.65, 0); G.cab = new THREE.BoxGeometry(2.1, 0.62, 1.6).translate(-0.25, 1.3, 0); G.roof = new THREE.BoxGeometry(1.8, 0.06, 1.5).translate(-0.25, 1.63, 0);
  G.wheel = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 10).rotateX(Math.PI / 2); G.lamp = new THREE.BoxGeometry(0.08, 0.14, 0.38); G.ind = new THREE.BoxGeometry(0.09, 0.1, 0.16);
  G.glass = new THREE.MeshStandardMaterial({ color: 0x10161e, roughness: 0.1, metalness: 0.2 }); G.tire = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95 });
  G.head = new THREE.MeshStandardMaterial({ color: 0xfff7dc, emissive: 0xfff2c0, emissiveIntensity: 0.25 });
  G.paint = PAINTS.map(c => new THREE.MeshStandardMaterial({ color: c, metalness: 0.5, roughness: 0.4 }));
  return G;
}
function makeFallbackCar(ci) {
  const g = shared(), root = new THREE.Group(), tail = new THREE.MeshStandardMaterial({ color: 0x8a0e0e, emissive: 0xff1a1a, emissiveIntensity: 0.3 });
  const indL = new THREE.MeshStandardMaterial({ color: 0x553300, emissive: 0xffa000, emissiveIntensity: 0 }), indR = indL.clone();
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); root.add(m); return m; };
  add(g.body, g.paint[ci % g.paint.length], 0, 0, 0); add(g.cab, g.glass, 0, 0, 0); add(g.roof, g.paint[ci % g.paint.length], 0, 0, 0);
  const wheels = []; for (const x of [1.35, -1.3]) for (const z of [-0.9, 0.9]) wheels.push(add(g.wheel, g.tire, x, 0.33, z));
  for (const z of [-0.65, 0.65]) { add(g.lamp, g.head, 2.16, 0.78, z); add(g.lamp, tail, -2.16, 0.82, z); }
  for (const [x, z, m] of [[2.16, -0.88, indL], [-2.16, -0.88, indL], [2.16, 0.88, indR], [-2.16, 0.88, indR]]) add(g.ind, m, x, 0.8, z); // sol: -z, sağ: +z
  return { root, wheels, tails: [tail], indL, indR, heads: [] };
}
function makeFromTemplate(tpl) {
  const root = new THREE.Group(), m = tpl.clone(true); root.add(m); const wheels = [], tails = [];
  m.traverse(o => { if (/wheel|tire|tyre|tekerlek|lastik/i.test(o.name)) wheels.push(o); if (o.isMesh && o.material) { const nm = (o.material.name || '') + ' ' + o.name; if (/brake|tail|stop|fren/i.test(nm) && o.material.emissive) { o.material = o.material.clone(); tails.push(o.material); } } });
  return { root, wheels, tails, indL: null, indR: null, heads: [] };
}

export class TrafficView {
  /** @param {import('./scene.js').GameScene} scene3d @param {TrafficSim} sim */
  constructor(scene3d, sim) {
    this.s = scene3d; this.sim = sim; this.group = new THREE.Group(); scene3d.addDynamic(this.group); this.tpl = null; this.items = []; this.source = 'fallback';
    for (const c of sim.cars) this._mk(c);
  }
  _mk(c) { const it = this.tpl ? makeFromTemplate(this.tpl) : makeFallbackCar(c.id); it.root.visible = false; this.group.add(it.root); this.items[c.id] = it; return it; }
  /** assets/traffic_car.glb varsa havuzdaki tüm araçları ondan kopyalar (clone). Yoksa hafif yedek araç kalır. */
  async loadTemplate(urls = ['./assets/traffic_car.glb']) {
    const r = await loadGLB(urls); if (!r.scene) return { source: 'fallback', tried: r.tried };
    this.tpl = normalizeModel(r.scene, CAR_LEN); this.tpl.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
    for (const it of this.items) this.group.remove(it.root); this.items = []; for (const c of this.sim.cars) this._mk(c); this.source = 'glb'; return { source: 'glb', url: r.url };
  }
  setNight(f) { const g = shared(); g.head.emissiveIntensity = 0.25 + 2.0 * f; this._night = f; }
  sync(dt) {
    const blink = (performance.now() / 380 | 0) % 2 === 0;
    for (const c of this.sim.cars) {
      const it = this.items[c.id]; if (!it) continue; it.root.visible = c.active; if (!c.active) continue;
      it.root.position.set(c.x, 0, c.z); it.root.rotation.y = -c.h;
      const spin = c.v * dt / 0.33; for (const w of it.wheels) w.rotation.z -= spin;
      const tI = c.braking ? 3 : 0.3 + 0.5 * (this._night || 0); for (const t of it.tails) t.emissiveIntensity = tI;
      if (it.indL) { it.indL.emissiveIntensity = c.sig < 0 && blink ? 4 : 0; it.indR.emissiveIntensity = c.sig > 0 && blink ? 4 : 0; }
    }
  }
  dispose() { this.s.removeDynamic(this.group); this.group.traverse(o => { if (o.geometry && !Object.values(G).includes(o.geometry)) o.geometry.dispose(); }); }
}
