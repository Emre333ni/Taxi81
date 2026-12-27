// car.js — araç: fizik (CarPhysics) + görsel (GLB yükleyici + detaylı yedek taksi modeli)
import * as THREE from 'three';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ------------------------------------------------------------------ */
/*  Fizik: dünya-uzayı hız + yatay/boylamasına tutuş (drift ve el freni) */
/*  Eksenler: x doğu, z güney; yön h: ileri = (cos h, sin h), sağ = (-sin h, cos h) */
/* ------------------------------------------------------------------ */
export const DEFAULT_STATS = { top: 36, accel: 9.5, brake: 15, grip: 9 }; // m/s, m/s², m/s², 1/s

export class CarPhysics {
  constructor() {
    this.x = 0; this.z = 0; this.h = 0; this.wx = 0; this.wz = 0; // konum, yön, dünya hızı
    this.steer = 0; this.yaw = 0; this.vf = 0; this.vl = 0; this.speed = 0;
    this.slip = 0; this.aLong = 0; this.aLat = 0; this.offroad = false; this.braking = false; this.reversing = false;
    // süspansiyon yayları: [değer, hız]
    this.pitch = [0, 0]; this.roll = [0, 0]; this.heave = [0, 0];
    this.wheelBase = 2.7; this.stats = { ...DEFAULT_STATS };
    this.collide = null; // (x,z)=>boolean — bina çarpışması (app verir)
    this.onCrash = null; // (şiddet)=>void
    this.crashCd = 0;
  }
  reset(x, z, h) { this.x = x; this.z = z; this.h = h; this.wx = this.wz = 0; this.steer = this.yaw = this.vf = this.vl = this.speed = 0; this.pitch = [0, 0]; this.roll = [0, 0]; this.heave = [0, 0]; }

  /** @param {{steer:number, throttle:number, brake:number, hand:boolean}} inp  steer -1(sol)…1(sağ) */
  update(dt, inp) {
    dt = Math.min(dt, 0.05); const S = this.stats, f = [Math.cos(this.h), Math.sin(this.h)], r = [-f[1], f[0]];
    let vf = this.wx * f[0] + this.wz * f[1], vl = this.wx * r[0] + this.wz * r[1];
    const vf0 = vf, hand = !!inp.hand, vmax = this.offroad ? Math.min(S.top, 7) : S.top;
    // --- boylamasına kuvvetler
    this.braking = false; this.reversing = false;
    if (inp.throttle > 0) vf += S.accel * inp.throttle * dt * Math.max(0, 1 - Math.max(vf, 0) / (vmax * 1.02)) * (vf < 0 ? 2 : 1);
    if (inp.brake > 0) {
      if (vf > 0.8) { vf -= S.brake * inp.brake * dt; this.braking = true; }
      else { vf -= S.accel * 0.55 * inp.brake * dt * Math.max(0, 1 + vf / 6); this.reversing = vf < -0.1; if (vf > -0.2 && vf <= 0.8) this.braking = true; }
    }
    if (hand) { const hb = 9 * dt; vf = Math.abs(vf) <= hb ? 0 : vf - Math.sign(vf) * hb; this.braking = true; }
    const drag = (0.05 + (this.offroad ? 0.9 : 0)) * vf + 0.0011 * vf * Math.abs(vf) + (inp.throttle > 0 || inp.brake > 0 ? 0 : 0.5 * Math.sign(vf));
    vf -= drag * dt; if (inp.throttle === 0 && inp.brake === 0 && Math.abs(vf) < 0.15) vf = 0;
    if (vf > vmax) vf = Math.max(vmax, vf - 14 * dt);
    // --- yanal tutuş: el freniyle arka tutuş çöker → drift
    const grip = S.grip * (this.offroad ? 0.55 : 1) * (hand ? 0.14 : 1);
    vl *= Math.exp(-grip * dt);
    // --- direksiyon (bisiklet modeli); hıza göre açı azalır, el frenindeyken dönüş keskinleşir
    const target = inp.steer * 0.6 / (1 + Math.abs(vf) / 11);
    this.steer += (target - this.steer) * Math.min(1, dt * 9);
    let yawT = (vf / this.wheelBase) * Math.tan(this.steer);
    if (hand && Math.abs(vf) > 3) yawT *= 1.7;
    yawT = clamp(yawT, -2.6, 2.6);
    this.yaw += (yawT - this.yaw) * Math.min(1, dt * (hand ? 4 : 7));
    // --- dünya hızını yeniden kur (eylemsizlik korunur: hız vektörü ancak tutuşla yön değiştirir)
    this.wx = f[0] * vf + r[0] * vl; this.wz = f[1] * vf + r[1] * vl;
    this.h += this.yaw * dt;
    // --- hareket + bina çarpışması (eksen ayrımlı: duvara sürterek kayar)
    this.crashCd -= dt; let hit = 0;
    const tryMove = (nx, nz) => {
      const c = Math.cos(this.h), s = Math.sin(this.h), probes = [[2.2, 0], [-2.2, 0], [1.6, 0.9], [1.6, -0.9], [-1.6, 0.9], [-1.6, -0.9]];
      return probes.some(([a, b]) => this.collide(nx + c * a - s * b, nz + s * a + c * b));
    };
    const nx = this.x + this.wx * dt, nz = this.z + this.wz * dt;
    if (this.collide) {
      if (!tryMove(nx, this.z)) this.x = nx; else { hit += Math.abs(this.wx); this.wx *= -0.25; }
      if (!tryMove(this.x, nz)) this.z = nz; else { hit += Math.abs(this.wz); this.wz *= -0.25; }
    } else { this.x = nx; this.z = nz; }
    if (hit > 3 && this.crashCd <= 0) { this.crashCd = 0.8; if (this.onCrash) this.onCrash(hit); }
    // --- türetilmiş büyüklükler
    const vf2 = this.wx * Math.cos(this.h) + this.wz * Math.sin(this.h), vl2 = -this.wx * Math.sin(this.h) + this.wz * Math.cos(this.h);
    this.vf = vf2; this.vl = vl2; this.speed = Math.hypot(this.wx, this.wz);
    this.aLong = dt > 0 ? (vf - vf0) / dt : 0; this.aLat = this.yaw * vf2;
    this.slip = clamp(Math.abs(vl2) / 4, 0, 1);
    // --- süspansiyon (sönümlü yay): burun yukarı/aşağı, yan yatma, titreşim
    const spring = (st, tgt) => { st[1] += (-62 * (st[0] - tgt) - 9 * st[1]) * dt; st[0] += st[1] * dt; };
    spring(this.pitch, clamp(this.aLong * 0.0065, -0.09, 0.09));
    spring(this.roll, clamp(-this.aLat * 0.0075, -0.12, 0.12));
    spring(this.heave, this.speed > 2 ? (Math.sin(performance.now() * 0.03 * (1 + this.speed * 0.05)) * 0.004 * Math.min(1, this.speed / 12)) : 0);
  }
}

/* ------------------------------------------------------------------ */
/*  Görsel araç                                                        */
/* ------------------------------------------------------------------ */
function plateTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 256, 64); g.fillStyle = '#1d4fb8'; g.fillRect(0, 0, 26, 64);
  g.fillStyle = '#fff'; g.font = 'bold 16px sans-serif'; g.textAlign = 'center'; g.fillText('TR', 13, 52);
  g.fillStyle = '#111'; g.font = 'bold 40px monospace'; g.fillText(text, 142, 46);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function signTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = '#fff3b0'; g.fillRect(0, 0, 256, 96); g.fillStyle = '#111'; g.font = 'bold 60px sans-serif'; g.textAlign = 'center'; g.fillText('TAKSİ', 128, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/**
 * GLB yükleyici: adresleri sırayla dener. Önce HEAD ile dosyanın var olup olmadığına bakar (404'ü anlaşılır raporlamak için).
 * @returns {Promise<{scene:THREE.Object3D|null, url:string|null, tried:{url:string,error:string}[]}>}
 */
export async function loadGLB(urls) {
  const tried = [];
  for (const url of urls) {
    try {
      let r; try { r = await fetch(url, { method: 'HEAD' }); } catch (e) { throw new Error('ağ hatası: ' + (e && e.message || e)); }
      if (!r.ok) throw new Error('HTTP ' + r.status + (r.status === 404 ? ' (dosya bulunamadı)' : ''));
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().loadAsync(url);
      return { scene: gltf.scene, url, tried };
    } catch (e) { tried.push({ url, error: String(e && e.message || e) }); }
  }
  return { scene: null, url: null, tried };
}
/** Modeli 'length' metreye ölçekler, tabanı y=0'a, merkezi orijine alır. */
export function normalizeModel(m, length = 4.5, yaw = 0) {
  m.rotation.y = yaw; m.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(m), size = box.getSize(new THREE.Vector3()), k = length / Math.max(size.x, size.z, 0.01);
  m.scale.multiplyScalar(k); m.updateMatrixWorld(true); box.setFromObject(m); const c = box.getCenter(new THREE.Vector3()); m.position.set(-c.x, -box.min.y, -c.z); return m;
}
const RX = { wheel: /wheel|tire|tyre|tekerlek|lastik/i, head: /head|far|front.?light|lamp|farlar/i, tail: /brake|tail|stop|rear.?light|fren|stoplamba/i, body: /body|paint|karoseri|govde|gövde|carpaint/i };

export class Car {
  /** @param {THREE.Scene} scene */
  constructor(scene, { paint = 0xf5c518 } = {}) {
    this.scene = scene; this.phys = new CarPhysics();
    this.group = new THREE.Group();          // dünya konumu + yön
    this.body = new THREE.Group();           // süspansiyonla sallanan kısım
    this.group.add(this.body); scene.add(this.group);
    this.wheels = []; this.steerWheels = []; this.source = 'fallback'; this.paintMat = null; this.model = null;
    this.tailMat = null; this.headMat = null; this.glbError = null; this._buildFallback(paint);
    this.headSpot = new THREE.SpotLight(0xfff2d0, 0, 55, 0.5, 0.6, 1.2); this.headSpot.position.set(2.0, 0.8, 0); this.headSpot.target.position.set(14, 0, 0);
    this.group.add(this.headSpot, this.headSpot.target);
  }

  /**
   * GLB yükler: ./assets/taxi.glb (yedek: assets/models/taxi.glb). Yüklenirse tekerlekler (isim: wheel/tire/tekerlek),
   * farlar (head/far/lamp), fren lambaları (brake/tail/stop/fren) ve gövde boyası (body/paint) isim eşleşmesiyle bağlanır.
   * Yüklenemezse yedek model kalır; sonuçta hangi yolların neden denendiği döner.
   */
  async loadModel(urls = ['./assets/taxi.glb', 'assets/models/taxi.glb'], { yaw = 0, length = 4.5 } = {}) {
    const res = await loadGLB(urls);
    if (!res.scene) { this.glbError = res.tried.map(t => `${t.url} → ${t.error}`).join('\n'); return { source: 'fallback', tried: res.tried, error: this.glbError }; }
    try {
      const m = normalizeModel(res.scene, length, yaw), wheels = [], heads = [], tails = [], mats = new Set();
      m.traverse(o => {
        if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
        if (RX.wheel.test(o.name)) wheels.push(o);
        if (o.isMesh) for (const mt of [].concat(o.material)) { if (!mt || mats.has(mt)) continue; mats.add(mt); const nm = (mt.name || '') + ' ' + o.name;
          if (RX.tail.test(nm) && mt.emissive) tails.push(mt); else if (RX.head.test(nm) && mt.emissive) heads.push(mt); else if (RX.body.test(mt.name || '') && mt.color) this.paintMat = mt; }
      });
      this.body.remove(this.fallback); this.body.add(m); this.model = m; this.source = 'glb';
      this.wheels = wheels.map(o => ({ obj: o, axis: 'x', radius: 0.33 })); this.steerWheels = [];
      this.tailMats = tails; this.headMats = heads; this.tailMat = null; this.headMat = null; this.glbError = null;
      return { source: 'glb', url: res.url, wheels: wheels.length, heads: heads.length, tails: tails.length, paint: !!this.paintMat };
    } catch (e) { this.glbError = String(e && e.message || e); return { source: 'fallback', error: this.glbError, tried: res.tried }; }
  }

  setPaint(hex) { if (this.paintMat) this.paintMat.color.set(hex); }
  setPlate(text) { if (this.plateMat) { this.plateMat.map = plateTexture(text); this.plateMat.needsUpdate = true; } }

  _buildFallback(paint) {
    const F = this.fallback = new THREE.Group(); this.body.add(F);
    const P = this.paintMat = new THREE.MeshPhysicalMaterial({ color: paint, metalness: 0.55, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.15 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0f1620, metalness: 0.1, roughness: 0.05, clearcoat: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.7 }), chrome = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.9, roughness: 0.25 });
    this.headMat = new THREE.MeshStandardMaterial({ color: 0xfff7dc, emissive: 0xfff2c0, emissiveIntensity: 0.25 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x8a0e0e, emissive: 0xff1a1a, emissiveIntensity: 0.25 });
    const add = (geo, mat, x, y, z, o = {}) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (o.rz) m.rotation.z = o.rz; if (o.rx) m.rotation.x = o.rx; m.castShadow = true; m.receiveShadow = true; F.add(m); return m; };
    // gövde: alt kasa + eğimli kaput/bagaj + yan profilden çıkartılmış kabin
    const lower = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.62, 1.82, 1, 1, 1), P); lower.position.set(0, 0.66, 0); lower.castShadow = lower.receiveShadow = true; F.add(lower);
    add(new THREE.BoxGeometry(1.25, 0.1, 1.74), P, 1.55, 1.01, 0, { rz: -0.07 });  // kaput
    add(new THREE.BoxGeometry(0.95, 0.1, 1.74), P, -1.7, 1.01, 0, { rz: 0.05 });   // bagaj
    const prof = new THREE.Shape(); prof.moveTo(-1.35, 0); prof.lineTo(-0.95, 0.62); prof.lineTo(0.45, 0.62); prof.lineTo(1.0, 0); prof.closePath();
    const cabGeo = new THREE.ExtrudeGeometry(prof, { depth: 1.5, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2 }); cabGeo.translate(0, 0, -0.75);
    const cab = new THREE.Mesh(cabGeo, glass); cab.position.set(-0.05, 0.97, 0); cab.castShadow = true; F.add(cab);
    add(new THREE.BoxGeometry(1.75, 0.07, 1.46), P, -0.45, 1.62, 0);                  // tavan
    for (const s of [-1, 1]) { add(new THREE.BoxGeometry(0.1, 0.62, 0.08), P, 0.5, 1.3, 0.76 * s, { rz: -0.9 }); add(new THREE.BoxGeometry(0.1, 0.6, 0.08), P, -1.3, 1.3, 0.74 * s, { rz: 0.5 }); }
    // taksi tabelası + plaka
    this.signMat = new THREE.MeshStandardMaterial({ map: signTexture(), emissive: 0xffffff, emissiveMap: signTexture(), emissiveIntensity: 0.35 });
    add(new THREE.BoxGeometry(0.7, 0.22, 0.34), this.signMat, -0.45, 1.8, 0);
    this.plateMat = new THREE.MeshStandardMaterial({ map: plateTexture('58 TX 081') });
    add(new THREE.BoxGeometry(0.02, 0.17, 0.62), this.plateMat, -2.21, 0.55, 0); add(new THREE.BoxGeometry(0.02, 0.17, 0.62), this.plateMat, 2.21, 0.5, 0);
    // tamponlar, ızgara, aynalar, kapı çizgileri
    add(new THREE.BoxGeometry(0.22, 0.3, 1.9), dark, 2.22, 0.38, 0); add(new THREE.BoxGeometry(0.22, 0.3, 1.9), dark, -2.22, 0.38, 0);
    add(new THREE.BoxGeometry(0.04, 0.16, 0.9), chrome, 2.21, 0.68, 0);
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.09, 0.15, 0.4), this.headMat, 2.2, 0.82, 0.62 * s); add(new THREE.BoxGeometry(0.09, 0.15, 0.4), this.tailMat, -2.2, 0.85, 0.66 * s);
      add(new THREE.BoxGeometry(0.16, 0.12, 0.2), P, 0.55, 1.12, 0.96 * s); add(new THREE.BoxGeometry(0.02, 0.5, 0.02), dark, -0.15, 0.95, 0.915 * s);
    }
    // tekerlekler: dış grup (direksiyon), iç grup (dönme)
    const tire = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 20).rotateX(Math.PI / 2), rim = new THREE.CylinderGeometry(0.21, 0.21, 0.26, 12).rotateX(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95 }), spoke = new THREE.BoxGeometry(0.34, 0.05, 0.27);
    for (const [x, front] of [[1.4, true], [-1.35, false]]) for (const s of [-1, 1]) {
      const steer = new THREE.Group(); steer.position.set(x, 0.34, 0.86 * s); const roll = new THREE.Group(); steer.add(roll);
      const t = new THREE.Mesh(tire, tireMat); t.castShadow = true; roll.add(t); roll.add(new THREE.Mesh(rim, chrome));
      for (let i = 0; i < 3; i++) { const sp = new THREE.Mesh(spoke, dark); sp.rotation.z = i * Math.PI / 3; roll.add(sp); }
      F.add(steer); this.wheels.push({ obj: roll, axis: 'z', radius: 0.34 }); if (front) this.steerWheels.push(steer);
    }
  }

  /** Gece/akşam için farları aç: f 0..1 */
  setNight(f) { this.headSpot.intensity = f > 0.25 ? 90 * f : 0; const hI = 0.25 + 2.2 * f; if (this.headMat) this.headMat.emissiveIntensity = hI; if (this.headMats) for (const h of this.headMats) h.emissiveIntensity = hI; this._nightF = f; }

  /** Fiziği ilerlet ve görseli senkronla */
  update(dt, inp) {
    const p = this.phys; p.update(dt, inp);
    this.group.position.set(p.x, 0, p.z); this.group.rotation.y = -p.h;
    this.body.rotation.z = p.pitch[0]; this.body.rotation.x = p.roll[0]; this.body.position.y = p.heave[0] + Math.abs(p.pitch[0]) * 0.1;
    const roll = (p.vf * dt) / 0.34;
    for (const w of this.wheels) w.obj.rotation[w.axis] -= roll / (0.34 / w.radius);
    for (const s of this.steerWheels) s.rotation.y = -p.steer * 0.9;
    const tI = p.braking ? 3.2 : 0.25 + 0.4 * (this._nightF || 0);
    if (this.tailMat) this.tailMat.emissiveIntensity = tI; if (this.tailMats) for (const t of this.tailMats) t.emissiveIntensity = tI;
  }
  dispose() { this.scene.remove(this.group); this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
}
