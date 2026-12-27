// scene.js — Three.js sahne çekirdeği: renderer, gökyüzü, ışık/gölge, sis, prosedürel dokular, dünya inşası.
import * as THREE from 'three';
import { buildBuildingIndex, buildJunctions, ROAD_WIDTH } from './map.js';

export class SceneError extends Error { constructor(msg, cause) { super(msg); this.name = 'SceneError'; this.cause = cause; } }

/* ------------------------------------------------------------------ */
/*  Rastgele (tekrarlanabilir) ve doku yardımcıları                    */
/* ------------------------------------------------------------------ */
function rng(seed) { let s = (seed >>> 0) || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

function canvasTex(w, h, draw, { srgb = true, aniso = 4, repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
function speckle(ctx, w, h, n, lo, hi, size = 1.4, r = rng(5)) {
  for (let i = 0; i < n; i++) { const v = lo + ((hi - lo) * r()) | 0; ctx.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.35})`; ctx.fillRect(r() * w, r() * h, size * (0.5 + r()), size * (0.5 + r())); }
}

function makeTextures(aniso) {
  const T = {}, r = rng(11);
  const asphaltBase = (ctx, w, h) => {
    ctx.fillStyle = '#41454c'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { ctx.fillStyle = `rgba(${50 + r() * 30 | 0},${52 + r() * 30 | 0},${58 + r() * 30 | 0},.18)`; ctx.beginPath(); ctx.arc(r() * w, r() * h, 6 + r() * 26, 0, 6.3); ctx.fill(); }
    speckle(ctx, w, h, 5200, 20, 190, 1.6, r);
    ctx.strokeStyle = 'rgba(15,15,18,.35)'; ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) { ctx.beginPath(); let x = r() * w, y = r() * h; ctx.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - .5) * 40; y += (r() - .3) * 40; ctx.lineTo(x, y); } ctx.stroke(); }
  };
  T.asphalt = canvasTex(256, 256, asphaltBase, { aniso });
  // u: yol genişliği boyunca (0..1), v: yol boyunca (12 m'lik tekrar)
  T.asphaltMarked = canvasTex(256, 512, (ctx, w, h) => {
    asphaltBase(ctx, w, h * 1); ctx.fillStyle = '#41454c';
    ctx.fillStyle = '#e8e2c0'; for (let y = 0; y < h; y += h / 4) ctx.fillRect(w / 2 - 3, y, 6, h / 8);       // orta kesikli çizgi (3 m / 3 m)
    ctx.fillStyle = 'rgba(235,235,235,.9)'; ctx.fillRect(w * 0.045, 0, 5, h); ctx.fillRect(w * 0.955 - 5, 0, 5, h); // kenar çizgileri
    speckle(ctx, w, h, 1800, 60, 200, 1.2, r);
  }, { aniso });
  T.sidewalk = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b8b5ad'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 4; y++)for (let x = 0; x < 4; x++) { const v = 170 + r() * 28 | 0; ctx.fillStyle = `rgb(${v},${v - 3},${v - 9})`; ctx.fillRect(x * 64 + 2, y * 64 + 2, 60, 60); }
    speckle(ctx, w, h, 2600, 90, 220, 1.3, r);
  }, { aniso });
  T.ground = canvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#7e8f62'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const g = 100 + r() * 60 | 0; ctx.fillStyle = `rgba(${g - 20},${g + 10},${g - 40},.16)`; ctx.beginPath(); ctx.arc(r() * w, r() * h, 8 + r() * 34, 0, 6.3); ctx.fill(); }
    speckle(ctx, w, h, 7000, 70, 170, 1.6, r);
  }, { aniso });
  // Cephe: 6 stil (14 m × 3.2 m şerit). Boya rengi vertex color ile çarpılır.
  const bays = 4, BW = 128, BH = 128, NSTYLE = 6;
  const litA = []; for (let i = 0; i < bays; i++) litA.push(r() < 0.4);
  const drawFacade = (ctx, emissive, st) => {
    const W = BW * bays;
    const base = ['#f1ece2', '#cfd8de', '#d9d3c8', '#efe6d8', '#cdb59a', '#e9e2d6'][st];
    ctx.fillStyle = emissive ? '#000' : base; ctx.fillRect(0, 0, W, BH);
    if (!emissive) { speckle(ctx, W, BH, st === 2 ? 5200 : 2600, 150, 255, 1.6, r); ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(0, BH - 6, W, 6); }
    if (!emissive && st === 4) { ctx.strokeStyle = 'rgba(80,45,30,.35)'; for (let y = 0; y < BH; y += 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); for (let x = (y / 8 % 2) * 12; x < W; x += 24) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 8); ctx.stroke(); } } }
    const glow = (x, y, w, h) => { const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#ffd890'); g.addColorStop(1, '#ff9d4a'); ctx.fillStyle = g; ctx.fillRect(x, y, w, h); };
    const glass = (x, y, w, h, lit, tint) => { const g = ctx.createLinearGradient(x, y, x + w, y + h); if (lit) { g.addColorStop(0, '#d9b070'); g.addColorStop(1, '#a8743a'); } else { g.addColorStop(0, tint[0]); g.addColorStop(0.5, tint[1]); g.addColorStop(1, tint[2]); } ctx.fillStyle = g; ctx.fillRect(x, y, w, h); ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.moveTo(x, y + h * .6); ctx.lineTo(x + w * .55, y); ctx.lineTo(x + w * .8, y); ctx.lineTo(x, y + h * .95); ctx.fill(); };
    const blue = ['#7e9bb8', '#4c6683', '#2d4058'];
    for (let i = 0; i < bays; i++) {
      const lit = ((i * 3 + st * 5) % 7) < 3, bx = i * BW;
      if (st === 0) { // klasik: dört pencere, kasa, perde, denizlik
        const x = bx + 26, y = 20, ww = BW - 52, hh = 78;
        if (emissive) { if (lit) glow(x + 4, y + 4, ww - 8, hh - 8); continue; }
        ctx.fillStyle = '#4b5058'; ctx.fillRect(x - 4, y - 4, ww + 8, hh + 8); glass(x, y, ww, hh, lit, blue);
        ctx.fillStyle = '#4b5058'; ctx.fillRect(x + ww / 2 - 1.5, y, 3, hh);
        if (!lit && r() < 0.35) { ctx.fillStyle = 'rgba(235,225,200,.85)'; ctx.fillRect(x, y, ww * (0.3 + r() * 0.4), hh); }
        ctx.fillStyle = '#d6d1c6'; ctx.fillRect(x - 7, y + hh + 4, ww + 14, 6);
      } else if (st === 1) { // ofis/cam giydirme: şerit pencere
        const x = bx + 4, y = 28, ww = BW - 8, hh = 62;
        if (emissive) { if (lit) glow(x, y, ww, hh); continue; }
        ctx.fillStyle = '#3d4650'; ctx.fillRect(x - 2, y - 3, ww + 4, hh + 6); glass(x, y, ww, hh, lit, ['#9fc3dc', '#5d8bb0', '#2f5273']);
        ctx.fillStyle = '#3d4650'; for (let k = 1; k < 3; k++) ctx.fillRect(x + k * ww / 3 - 1, y, 2, hh);
      } else if (st === 2) { // eski/gecekondu: küçük pencere, paslı korkuluk
        const x = bx + 40, y = 34, ww = 48, hh = 54;
        if (emissive) { if (lit) glow(x + 3, y + 3, ww - 6, hh - 6); continue; }
        ctx.fillStyle = '#6a6358'; ctx.fillRect(x - 3, y - 3, ww + 6, hh + 6); glass(x, y, ww, hh, lit, ['#8a98a0', '#5b6a73', '#39454c']);
        ctx.fillStyle = '#6a6358'; ctx.fillRect(x + ww / 2 - 1, y, 2, hh);
        ctx.fillStyle = 'rgba(70,60,50,.35)'; ctx.fillRect(bx + 20 + r() * 50, 0, 6 + r() * 14, BH);
      } else if (st === 3) { // balkonlu apartman: balkon kapısı + korkuluk
        const x = bx + 22, y = 14, ww = BW - 44, hh = 84;
        if (emissive) { if (lit) glow(x + 6, y + 6, ww - 12, hh - 18); continue; }
        ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(bx + 8, y + 4, BW - 16, hh + 4);
        ctx.fillStyle = '#e8e3d9'; ctx.fillRect(bx + 8, BH - 36, BW - 16, 8);
        ctx.fillStyle = '#4b5058'; ctx.fillRect(x - 3, y - 3, ww + 6, hh - 6 + 6); glass(x, y, ww, hh - 12, lit, blue);
        ctx.strokeStyle = '#2c3036'; ctx.lineWidth = 2; for (let k = 0; k <= 8; k++) { const xx = bx + 8 + k * (BW - 16) / 8; ctx.beginPath(); ctx.moveTo(xx, BH - 36); ctx.lineTo(xx, BH - 6); ctx.stroke(); }
        ctx.fillStyle = '#2c3036'; ctx.fillRect(bx + 8, BH - 38, BW - 16, 3);
      } else if (st === 4) { // taş/tuğla: kemerli pencere
        const x = bx + 34, y = 22, ww = BW - 68, hh = 76;
        if (emissive) { if (lit) glow(x + 3, y + 10, ww - 6, hh - 12); continue; }
        ctx.fillStyle = '#e7dfcf'; ctx.fillRect(x - 6, y - 4, ww + 12, hh + 8);
        ctx.beginPath(); ctx.arc(x + ww / 2, y + ww / 2, ww / 2 + 6, Math.PI, 0); ctx.fill();
        ctx.fillStyle = '#2f3b4a'; ctx.beginPath(); ctx.arc(x + ww / 2, y + ww / 2, ww / 2, Math.PI, 0); ctx.fill(); glass(x, y + ww / 2, ww, hh - ww / 2, lit, blue);
        ctx.fillStyle = lit ? '#2f3b4a' : '#cfc6b2'; ctx.fillRect(x + ww / 2 - 1, y, 2, hh);
      } else { // 5: dükkân zemin katı: vitrin, kepenk, tabela
        if (emissive) { if (lit) glow(bx + 10, 30, BW - 20, 60); continue; }
        ctx.fillStyle = '#3a3f46'; ctx.fillRect(bx + 6, 22, BW - 12, 78); glass(bx + 10, 30, BW - 20, 60, lit, ['#a9c6d4', '#6e92a8', '#3b5a70']);
        ctx.fillStyle = ['#b83a32', '#2e6db4', '#2f8a4f', '#d79a1c'][(i + (litA[0] ? 1 : 0)) % 4]; ctx.fillRect(bx + 6, 4, BW - 12, 16);
        if (i % 2) { ctx.fillStyle = '#9aa0a6'; ctx.fillRect(bx + 10, 30, BW - 20, 60); ctx.strokeStyle = '#7f858b'; for (let y = 32; y < 90; y += 5) { ctx.beginPath(); ctx.moveTo(bx + 10, y); ctx.lineTo(bx + BW - 10, y); ctx.stroke(); } }
      }
    }
  };
  T.facades = []; T.facadesE = [];
  for (let st = 0; st < NSTYLE; st++) { T.facades.push(canvasTex(BW * bays, BH, (ctx) => drawFacade(ctx, false, st), { aniso })); T.facadesE.push(canvasTex(BW * bays, BH, (ctx) => drawFacade(ctx, true, st), { aniso })); }
  // yol dokuları: çift sarı çizgili ana cadde, yıpranmış asfalt, parke taşı
  T.asphaltDouble = canvasTex(256, 512, (ctx, w, h) => {
    asphaltBase(ctx, w, h); ctx.fillStyle = '#e6c84a'; ctx.fillRect(w / 2 - 9, 0, 4, h); ctx.fillRect(w / 2 + 5, 0, 4, h);
    ctx.fillStyle = 'rgba(235,235,235,.9)'; ctx.fillRect(w * 0.035, 0, 5, h); ctx.fillRect(w * 0.965 - 5, 0, 5, h);
    ctx.fillStyle = 'rgba(235,235,235,.85)'; for (let y = 0; y < h; y += h / 2) { ctx.fillRect(w * .25 - 2, y, 4, h / 8); ctx.fillRect(w * .75 - 2, y, 4, h / 8); }
    speckle(ctx, w, h, 1800, 60, 200, 1.2, r);
  }, { aniso });
  T.asphaltWorn = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#5b5d60'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { const v = 70 + r() * 50 | 0; ctx.fillStyle = `rgba(${v},${v - 4},${v - 10},.35)`; ctx.beginPath(); ctx.ellipse(r() * w, r() * h, 10 + r() * 40, 6 + r() * 24, r() * 3, 0, 6.3); ctx.fill(); }
    ctx.fillStyle = 'rgba(20,20,22,.5)'; for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.ellipse(r() * w, r() * h, 5 + r() * 12, 3 + r() * 8, r() * 3, 0, 6.3); ctx.fill(); }
    speckle(ctx, w, h, 5000, 40, 200, 1.7, r);
  }, { aniso });
  T.cobble = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6b665d'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const v = 105 + r() * 55 | 0; ctx.fillStyle = `rgb(${v},${v - 4},${v - 12})`; ctx.fillRect(x * 16 + (y % 2) * 8 - 8 + 1, y * 16 + 1, 14, 14); }
    speckle(ctx, w, h, 1500, 60, 200, 1.2, r);
  }, { aniso });
  T.roofTile = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b0553d'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++)for (let x = 0; x < 16; x++) { const v = r() * 40 | 0; ctx.fillStyle = `rgb(${160 + v},${70 + v / 2},${48 + v / 3})`; ctx.fillRect(x * 16 + (y % 2) * 8 - 8, y * 16, 15, 14); }
  }, { aniso });
  T.roofFlat = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8a8d92'; ctx.fillRect(0, 0, w, h); speckle(ctx, w, h, 4000, 90, 190, 1.8, r);
    ctx.strokeStyle = 'rgba(40,40,44,.35)'; for (let i = 0; i < 4; i++) { ctx.strokeRect(r() * w * .6, r() * h * .6, 40 + r() * 80, 30 + r() * 60); }
  }, { aniso });
  return T;
}

/* ------------------------------------------------------------------ */
/*  Gün döngüsü ön ayarları (0 = gündüz, 1 = akşam, 2 = gece)           */
/* ------------------------------------------------------------------ */
const C = (h) => new THREE.Color(h);
export const TOD = [
  { name: 'gunduz', elev: 52, azim: 40, sun: C(0xfff1d6), sunI: 2.8, hemiSky: C(0xbfd8ff), hemiGnd: C(0x6b6a55), hemiI: 0.95, skyTop: C(0x3a7bd5), skyMid: C(0x8fbbe6), skyBot: C(0xd6e6f2), fog: C(0xd6e6f2), lamps: 0, win: 0, exposure: 1.0 },
  { name: 'aksam', elev: 7, azim: 70, sun: C(0xff9a55), sunI: 1.7, hemiSky: C(0x7a86b8), hemiGnd: C(0x3a3030), hemiI: 0.6, skyTop: C(0x23325f), skyMid: C(0xd77a5c), skyBot: C(0xf6b27a), fog: C(0xc99a86), lamps: 0.7, win: 0.6, exposure: 1.0 },
  { name: 'gece', elev: 38, azim: 200, sun: C(0x8fa8ff), sunI: 0.4, hemiSky: C(0x1a2448), hemiGnd: C(0x0a0c14), hemiI: 0.45, skyTop: C(0x04060f), skyMid: C(0x0b1230), skyBot: C(0x1b2748), fog: C(0x0b1230), lamps: 1, win: 1, exposure: 1.15 },
];
const lerp = (a, b, t) => a + (b - a) * t;
function todMix(x) {
  x = Math.min(2, Math.max(0, x)); const i = Math.min(1, Math.floor(x)), f = x - i, a = TOD[i], b = TOD[i + 1], o = {};
  for (const k of Object.keys(a)) { if (k === 'name') continue; o[k] = a[k].isColor ? a[k].clone().lerp(b[k], f) : lerp(a[k], b[k], f); }
  return o;
}
const SKY_VS = 'varying vec3 vD;void main(){vD=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}';
const SKY_FS = `varying vec3 vD;uniform vec3 top,mid,bot,sunDir,sunCol;uniform float t;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){vec3 d=normalize(vD);float y=d.y;vec3 c=y>0.?mix(mid,top,pow(clamp(y,0.,1.),.55)):bot;c=mix(bot,c,smoothstep(-.02,.12,y));
float s=max(dot(d,sunDir),0.);c+=sunCol*(pow(s,600.)*3.+pow(s,24.)*.25);
if(y>0.02){vec2 p=d.xz/(y+.25)*2.2+vec2(t*.01,0.);float q=n(p)*.55+n(p*2.1)*.3+n(p*4.3)*.15;float cl=smoothstep(.52,.8,q)*smoothstep(.02,.25,y);c=mix(c,mix(vec3(1.),sunCol,.15)*(.55+.45*clamp(sunDir.y+.4,0.,1.)),cl*.85);}
gl_FragColor=vec4(c,1.);}`;

/* ------------------------------------------------------------------ */
/*  Geometri tamponu                                                   */
/* ------------------------------------------------------------------ */
class GeoBuf {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.v = 0; }
  vert(x, y, z, nx, ny, nz, u, v, r = 1, g = 1, b = 1) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(r, g, b); return this.v++; }
  /** Sarım yönünü verilen normale göre otomatik düzeltir. */
  tri(a, b, c, nx, ny, nz) {
    const P = this.p, ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az, vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * nx + cy * ny + cz * nz >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
  }
  quad(a, b, c, d, nx, ny, nz) { this.tri(a, b, c, nx, ny, nz); this.tri(a, c, d, nx, ny, nz); }
  get empty() { return this.v === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.v > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}
function pipPoly(P, x, z) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
/** Düz kutu (planar uv) */
function boxBuf(g, x0, y0, z0, x1, y1, z1, c) {
  const f = (pts, n) => { const v = pts.map(p => g.vert(p[0], p[1], p[2], n[0], n[1], n[2], (p[0] + p[2]) / 4, p[1] / 4, c.r, c.g, c.b)); g.quad(v[0], v[1], v[2], v[3], n[0], n[1], n[2]); };
  f([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0]);
  f([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1]); f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
  f([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]); f([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0]);
}
/** Duvara bitişik yönlü kutu: (cx,cz) duvar üzerindeki orta nokta, u kenar yönü, n dışa normal, d0..d1 duvardan dışa mesafe */
function obox(g, cx, cz, ux, uz, nx, nz, hl, d0, d1, ya, yb, c) {
  const P = (u, d, y) => [cx + ux * u + nx * d, y, cz + uz * u + nz * d];
  const f = (pts, n) => { const v = pts.map(p => g.vert(p[0], p[1], p[2], n[0], n[1], n[2], (p[0] + p[2]) / 4, p[1] / 4, c.r, c.g, c.b)); g.quad(v[0], v[1], v[2], v[3], n[0], n[1], n[2]); };
  f([P(-hl, d1, ya), P(hl, d1, ya), P(hl, d1, yb), P(-hl, d1, yb)], [nx, 0, nz]);
  f([P(-hl, d0, yb), P(hl, d0, yb), P(hl, d1, yb), P(-hl, d1, yb)], [0, 1, 0]);
  f([P(-hl, d0, ya), P(hl, d0, ya), P(hl, d1, ya), P(-hl, d1, ya)], [0, -1, 0]);
  f([P(-hl, d0, ya), P(-hl, d1, ya), P(-hl, d1, yb), P(-hl, d0, yb)], [-ux, 0, -uz]);
  f([P(hl, d0, ya), P(hl, d1, ya), P(hl, d1, yb), P(hl, d0, yb)], [ux, 0, uz]);
}
/** Binanın yönlü sınırlayıcı dikdörtgeni (en uzun kenar boyunca) */
function obbRect(P) {
  let bl = 0, ex = 1, ez = 0;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > bl) { bl = L; ex = (b[0] - a[0]) / L; ez = (b[1] - a[1]) / L; } }
  const vx = -ez, vz = ex; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of P) { const u = p[0] * ex + p[1] * ez, v = p[0] * vx + p[1] * vz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  return { ux: ex, uz: ez, vx, vz, u0, u1, v0, v1, area: (u1 - u0) * (v1 - v0) };
}
const cssColor = (s, fallback) => { try { return s ? new THREE.Color(s) : fallback; } catch (_) { return fallback; } };
const WALLS = ['#f0e6d2', '#e3d3b4', '#dfe3e6', '#ecc9b0', '#f6efe0', '#cdbba5', '#e7e2d3', '#d8cdb9', '#c9d3d6', '#efd9c0', '#f3d77e', '#e8b3a2', '#b9c7a8', '#a9b7c8', '#ffffff', '#c9b79c', '#d9a58b', '#9fa3a8'].map(h => new THREE.Color(h));
const ROOFS_T = ['#b0553d', '#a24a36', '#bb6240'].map(h => new THREE.Color(h));
const ROOFS_F = ['#8a8d92', '#777a80', '#9a9da2'].map(h => new THREE.Color(h));

/* ------------------------------------------------------------------ */
/*  GameScene                                                          */
/* ------------------------------------------------------------------ */
// Mobil GPU koruması: gece en fazla 3 dinamik nokta ışığı (yüksek), 2 (orta), 0 (düşük). Diğer lambalar emissive parlar.
const QUALITY = {
  high:   { pr: 2,   shadow: 2048, trees: 4000, lampLights: 3 },
  medium: { pr: 1.5, shadow: 1024, trees: 2200, lampLights: 2 },
  low:    { pr: 1,   shadow: 0,    trees: 900,  lampLights: 0 },
};
const yieldNow = () => new Promise(r => setTimeout(r, 0));
const CS = 200; // parça (chunk) boyu, metre

export class GameScene {
  /** @param {HTMLElement} container  @param {{quality?:'high'|'medium'|'low', onError?:(e:Error)=>void}} opts */
  constructor(container, { quality = 'high', onError = () => {} } = {}) {
    this.container = container; this.onError = onError; this.q = QUALITY[quality] || QUALITY.high;
    this.world = null; this.lamps = []; this._frame = 0; this._time = 0; this._ch = 0; this._cp = new THREE.Vector3(0, 5, 0); this._fov = 60; this._tod = 0;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) { throw new SceneError('Bu cihaz/tarayıcı WebGL desteklemiyor, 3B sahne açılamadı.', e); }
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pr));
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = this.q.shadow > 0; r.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(r.domElement); r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    r.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.onError(new SceneError('Grafik bağlamı kaybedildi (bellek yetersiz olabilir). Sayfayı yenile.')); });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 1200);
    this.scene.fog = new THREE.Fog(0xd6e6f2, 60, 700);
    this.tex = makeTextures(r.capabilities.getMaxAnisotropy());
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6b6a55, 0.9); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.8); this.scene.add(this.sun, this.sun.target);
    if (this.q.shadow) {
      const s = this.sun.shadow; this.sun.castShadow = true; s.mapSize.set(this.q.shadow, this.q.shadow);
      Object.assign(s.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 1, far: 500 }); s.bias = -0.0004; s.normalBias = 0.05; s.camera.updateProjectionMatrix();
    }
    this.skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bot: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, t: { value: 0 } } });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(800, 24, 16), this.skyMat); this.sky.frustumCulled = false; this.sky.renderOrder = -10; this.scene.add(this.sky);
    this.lampLights = []; for (let i = 0; i < this.q.lampLights; i++) { const l = new THREE.PointLight(0xffd9a0, 0, 32, 2); this.scene.add(l); this.lampLights.push(l); }
    const T = this.tex, std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, ...o });
    this.mats = {
      road: std({ map: T.asphaltMarked }), plain: std({ map: T.asphalt }), walk: std({ map: T.sidewalk, roughness: 0.9, vertexColors: true }),
      mark: std({ color: 0xf2f2f2, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      walls: T.facades.map((f, i) => std({ map: f, vertexColors: true, roughness: 0.85, emissive: 0xffffff, emissiveMap: T.facadesE[i], emissiveIntensity: 0 })),
      roadD: std({ map: T.asphaltDouble }), plainW: std({ map: T.asphaltWorn }), cobble: std({ map: T.cobble, roughness: 1 }),
      roofT: std({ map: T.roofTile, vertexColors: true }), roofF: std({ map: T.roofFlat, vertexColors: true }),
      ground: std({ map: T.ground }), trunk: std({ color: 0x5b4332 }), crown: std({ color: 0xffffff, roughness: 0.9, flatShading: true }),
      pole: std({ color: 0x3a4048, roughness: 0.6, metalness: 0.4 }), lampHead: std({ color: 0x555555, emissive: 0xffe0a0, emissiveIntensity: 0 }),
    };
    T.ground.repeat.set(375, 375);
    this.groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.mats.ground); this.groundMesh.rotation.x = -Math.PI / 2; this.groundMesh.receiveShadow = true; this.scene.add(this.groundMesh);
    this.dynamic = new THREE.Group(); this.scene.add(this.dynamic); // trafik vb. hareketli nesneler
    this.setTimeOfDay(0); this.resize();
    this._onResize = () => this.resize(); window.addEventListener('resize', this._onResize);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  /** x: 0 gündüz · 1 akşam · 2 gece (aradaki değerler karışır) */
  setTimeOfDay(x) {
    this._tod = x; const m = todMix(x), e = THREE.MathUtils.degToRad(m.elev), a = THREE.MathUtils.degToRad(m.azim);
    this.sunDir = new THREE.Vector3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)).normalize();
    this.sun.color.copy(m.sun); this.sun.intensity = m.sunI; this.hemi.color.copy(m.hemiSky); this.hemi.groundColor.copy(m.hemiGnd); this.hemi.intensity = m.hemiI;
    const u = this.skyMat.uniforms; u.top.value.copy(m.skyTop); u.mid.value.copy(m.skyMid); u.bot.value.copy(m.skyBot); u.sunDir.value.copy(this.sunDir); u.sunCol.value.copy(m.sun);
    this.scene.fog.color.copy(m.fog); this.renderer.setClearColor(m.fog); this.renderer.toneMappingExposure = m.exposure;
    for (const wm of this.mats.walls) wm.emissiveIntensity = m.win * 1.4; this.mats.lampHead.emissiveIntensity = m.lamps * 3; this.lampFactor = m.lamps;
  }

  addDynamic(obj) { this.dynamic.add(obj); } removeDynamic(obj) { this.dynamic.remove(obj); }

  clearWorld() {
    if (!this.world) return;
    this.world.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.scene.remove(this.world.group); this.world = null; this.lamps = [];
  }

  /**
   * Harita verisinden 3B dünyayı kurar (kareleri bloklamaz).
   * @param {object} data  map.js → loadMapData() çıktısı
   */
  async buildWorld(data, onProgress = () => {}) {
    try {
      this.clearWorld();
      const T = this.tex, group = new THREE.Group(), chunks = new Map(), bIndex = buildBuildingIndex(data.buildings);
      const chunk = (x, z) => { const gx = Math.floor(x / CS), gz = Math.floor(z / CS), k = gx + ',' + gz; let c = chunks.get(k); if (!c) chunks.set(k, c = { road: new GeoBuf(), plain: new GeoBuf(), walk: new GeoBuf(), mark: new GeoBuf(), roadD: new GeoBuf(), plainW: new GeoBuf(), cobble: new GeoBuf(), walls: [0, 1, 2, 3, 4, 5].map(() => new GeoBuf()), roofT: new GeoBuf(), roofF: new GeoBuf() }); return c; };
      // kavşak tespiti: düğüme değen segment sayısı
      const deg = new Map();
      for (const r of data.roads) r.pts.forEach((_, i) => { const id = r.ids[i]; if (id == null) return; deg.set(id, (deg.get(id) || 0) + (i > 0) + (i < r.pts.length - 1)); });
      onProgress('Yollar kuruluyor…', 0.72);
      let n = 0;
      for (const r of data.roads) {
        if (r.tunnel) continue;
        this._road(chunk, r, deg);
        if (++n % 300 === 0) await yieldNow();
      }
      for (const j of buildJunctions(data.roads)) this._junction(chunk, j);
      onProgress('Binalar kuruluyor…', 0.82);
      n = 0;
      for (const b of data.buildings) { this._building(chunk(b.cx, b.cz), b); if (++n % 400 === 0) await yieldNow(); }
      onProgress('Sahne hazırlanıyor…', 0.92);
      let tris = 0;
      for (const c of chunks.values()) {
        const add = (buf, mat, cast, recv) => { if (buf.empty) return; const m = new THREE.Mesh(buf.build(), mat); m.castShadow = cast; m.receiveShadow = recv; m.matrixAutoUpdate = false; group.add(m); tris += buf.i.length / 3; };
        add(c.road, this.mats.road, false, true); add(c.plain, this.mats.plain, false, true); add(c.walk, this.mats.walk, false, true); add(c.mark, this.mats.mark, false, true); add(c.roadD, this.mats.roadD, false, true); add(c.plainW, this.mats.plainW, false, true); add(c.cobble, this.mats.cobble, false, true);
        c.walls.forEach((wb, k) => add(wb, this.mats.walls[k], true, true)); add(c.roofT, this.mats.roofT, true, true); add(c.roofF, this.mats.roofF, true, true);
      }
      this._props(group, data, bIndex);
      this.scene.add(group); this.world = { group, data, bIndex, chunks: chunks.size, tris };
      onProgress('Hazır', 1);
      return { chunks: chunks.size, triangles: tris, trees: this._treeCount || 0, lamps: this.lamps.length };
    } catch (e) { throw (e instanceof SceneError ? e : new SceneError('3B sahne kurulurken hata: ' + (e && e.message || e), e)); }
  }

  _road(chunk, r, deg) {
    const half = r.width / 2, y = 0.03 + 0.01 * r.cls, marked = r.cls >= 1, P = r.pts, walk = r.cls <= 3 && !r.bridge;
    let cum = 0;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < 0.3) continue;
      const ux = dx / L, uz = dz / L, nx = -uz, nz = ux, c = chunk((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), g = marked ? (r.cls >= 3 ? c.roadD : c.road) : (r.cls === 0 && r.width < 5 ? c.cobble : (r.id % 3 === 0 ? c.plainW : c.plain));
      const uL = marked ? 0 : -half / 8, uR = marked ? 1 : half / 8, vA = cum / (marked ? 12 : 8), vB = (cum + L) / (marked ? 12 : 8);
      const v0 = g.vert(a[0] + nx * half, y, a[1] + nz * half, 0, 1, 0, uL, vA), v1 = g.vert(a[0] - nx * half, y, a[1] - nz * half, 0, 1, 0, uR, vA);
      const v2 = g.vert(b[0] - nx * half, y, b[1] - nz * half, 0, 1, 0, uR, vB), v3 = g.vert(b[0] + nx * half, y, b[1] + nz * half, 0, 1, 0, uL, vB);
      g.quad(v0, v1, v2, v3, 0, 1, 0);
      if (walk) {
        const dA = deg.get(r.ids[i - 1]) || 0, dB = deg.get(r.ids[i]) || 0, tA = dA >= 3 ? 5.5 : 0, tB = dB >= 3 ? 5.5 : 0;
        if (L - tA - tB > 2) {
          const w = c.walk, ax = a[0] + ux * tA, az = a[1] + uz * tA, bx = b[0] - ux * tB, bz = b[1] - uz * tB, yt = 0.16, S = 2.4;
          for (const s of [-1, 1]) {
            const i0 = half, o0 = half + (r.cls >= 3 ? 3.6 : 2.4 + (r.id % 3) * 0.5), lp = half + 0.3, tint = 0.9 + (r.id % 5) * 0.04, q = (px, pz, py, k) => w.vert(px, py, pz, 0, 1, 0, px / S, pz / S, k * tint, k * tint, k * tint);
            const t0 = q(ax + nx * s * lp, az + nz * s * lp, yt, 0.92), t1 = q(ax + nx * s * o0, az + nz * s * o0, yt, 0.92), t2 = q(bx + nx * s * o0, bz + nz * s * o0, yt, 0.92), t3 = q(bx + nx * s * lp, bz + nz * s * lp, yt, 0.92);
            w.quad(t0, t1, t2, t3, 0, 1, 0);
            const l0 = q(ax + nx * s * i0, az + nz * s * i0, yt + 0.004, 1.12), l1 = q(ax + nx * s * lp, az + nz * s * lp, yt + 0.004, 1.12), l2 = q(bx + nx * s * lp, bz + nz * s * lp, yt + 0.004, 1.12), l3 = q(bx + nx * s * i0, bz + nz * s * i0, yt + 0.004, 1.12);
            w.quad(l0, l1, l2, l3, 0, 1, 0);                                   // bordür taşı (açık şerit)
            const cn = (px, pz, py) => w.vert(px, py, pz, -nx * s, 0, -nz * s, (px + pz) / S, py / S, 0.7, 0.7, 0.7);
            const c0 = cn(ax + nx * s * i0, az + nz * s * i0, y), c1 = cn(ax + nx * s * i0, az + nz * s * i0, yt), c2 = cn(bx + nx * s * i0, bz + nz * s * i0, yt), c3 = cn(bx + nx * s * i0, bz + nz * s * i0, y);
            w.quad(c0, c1, c2, c3, -nx * s, 0, -nz * s);                       // bordür yüzü (koyu)
          }
        }
      }
      cum += L;
    }
    // yuvarlak birleşim diskleri (kavşak ve kırılma noktaları)
    for (let i = 0; i < P.length; i++) {
      const end = i === 0 || i === P.length - 1; let need = end;
      if (!end) { const a = P[i - 1], b = P[i], c2 = P[i + 1], d1x = b[0] - a[0], d1z = b[1] - a[1], d2x = c2[0] - b[0], d2z = c2[1] - b[1], cs = (d1x * d2x + d1z * d2z) / ((Math.hypot(d1x, d1z) * Math.hypot(d2x, d2z)) || 1); need = cs < 0.995 || (deg.get(r.ids[i]) || 0) >= 3; }
      if (!need) continue;
      const g = chunk(P[i][0], P[i][1]).plain, cx = P[i][0], cz = P[i][1], yy = y + 0.006, N = 12, v0 = g.vert(cx, yy, cz, 0, 1, 0, cx / 8, cz / 8);
      let prev = -1, first = -1;
      for (let k = 0; k <= N; k++) { const an = k / N * 6.2832, px = cx + Math.cos(an) * half, pz = cz + Math.sin(an) * half, v = g.vert(px, yy, pz, 0, 1, 0, px / 8, pz / 8); if (prev >= 0) g.tri(v0, prev, v, 0, 1, 0); prev = v; }
    }
  }

  _building(c, b) {
    const P = b.pts, n = P.length, y0 = b.minHeight || 0, y1 = b.height, id = Math.abs(b.id | 0), rr = rng(id + 7);
    const hh = (id * 2654435761 >>> 0) % 1000 / 1000, tall = y1 >= 20 && b.area > 350;
    let st = tall ? (hh < 0.5 ? 1 : 3) : y1 <= 7 ? [2, 0, 4, 2, 0][Math.floor(hh * 5)] : [0, 3, 3, 0, 4, 3, 1][Math.floor(hh * 7)];
    const shop = y1 >= 8.5 && st !== 1 && st !== 2 && hh * 3 % 1 < 0.45, fh = 3 + rr() * 0.5, bayW = 10.5 + rr() * 6, ys = y0 + 3.4;
    const col = cssColor(b.wallColor, WALLS[id % WALLS.length]).clone().multiplyScalar(0.9 + rr() * 0.18), uo = rr();
    if (st === 1) col.lerp(new THREE.Color(0xc9d2d8), 0.5);
    const w = c.walls[st], w5 = c.walls[5];
    let cum = 0;
    for (let i = 0; i < n; i++) {
      const p = P[i], q = P[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz); if (L < 0.05) continue;
      const nx = dz / L, nz = -dx / L, u0 = uo + cum / bayW, u1 = uo + (cum + L) / bayW;
      const wallQ = (buf, ya, yb, va, vb) => {
        const a = buf.vert(p[0], ya, p[1], nx, 0, nz, u0, va, col.r, col.g, col.b), bb = buf.vert(q[0], ya, q[1], nx, 0, nz, u1, va, col.r, col.g, col.b);
        const cc = buf.vert(q[0], yb, q[1], nx, 0, nz, u1, vb, col.r, col.g, col.b), d = buf.vert(p[0], yb, p[1], nx, 0, nz, u0, vb, col.r, col.g, col.b);
        buf.quad(a, bb, cc, d, nx, 0, nz);
      };
      if (shop) { wallQ(w5, y0, ys, 0, 1); wallQ(w, ys, y1, 0, (y1 - ys) / fh); } else wallQ(w, y0, y1, y0 / fh, y1 / fh);
      cum += L;
    }
    // cephe detayları: kornişler, balkon plakaları, zemin kat kaidesi, çatı katı
    {
      const gF = c.roofF, rd = rng(id + 31), cor = col.clone().lerp(new THREE.Color(0xffffff), 0.35), bal = new THREE.Color(0xd8d4ca), rail = new THREE.Color(0x3a3f46);
      const floors = Math.max(1, Math.floor((y1 - y0) / fh)); let balN = 0;
      for (let i = 0; i < n; i++) {
        const p = P[i], q = P[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz); if (L < 3) continue;
        let nx = dz / L, nz = -dx / L; const ux = dx / L, uz = dz / L, mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
        if (pipPoly(P, mx + nx * 0.4, mz + nz * 0.4)) { nx = -nx; nz = -nz; }          // dışa bak
        if (st !== 2 && st !== 1 && y1 > 7) obox(gF, mx, mz, ux, uz, nx, nz, L / 2, 0, 0.28, y1 - 0.35, y1 + 0.05, cor);   // korniş
        if (L > 6) obox(gF, mx, mz, ux, uz, nx, nz, L / 2, 0, 0.06, y0, y0 + 0.9, col.clone().multiplyScalar(0.72));          // kaide
        if (st === 3 && floors >= 2 && L >= 7 && balN < 14) {
          const nb = Math.min(3, Math.floor(L / bayW)), step = L / (nb || 1);
          for (let k = 0; k < nb && balN < 14; k++) {
            if (rd() < 0.25) continue; const u = -L / 2 + step * (k + 0.5), cx = mx + ux * u, cz = mz + uz * u;
            for (let f = 1; f < Math.min(floors, 6) && balN < 14; f += (f === 1 && shop ? 1 : 1)) {
              const yb = y0 + f * fh + 0.05; balN++;
              obox(gF, cx, cz, ux, uz, nx, nz, 1.5, 0, 1.15, yb, yb + 0.16, bal); obox(gF, cx, cz, ux, uz, nx, nz, 1.5, 1.0, 1.1, yb + 0.16, yb + 1.05, rail);
            }
          }
        }
      }
      if (y1 >= 15 && st !== 2 && b.area > 200 && b.area < 1500) {              // çatı katı: küçülen üst kat
        const s2 = Math.min(5, Math.sqrt(b.area) * 0.22), x0 = b.cx - s2, x1 = b.cx + s2, z0 = b.cz - s2, z1 = b.cz + s2;
        if (pipPoly(P, x0, z0) && pipPoly(P, x1, z0) && pipPoly(P, x0, z1) && pipPoly(P, x1, z1)) boxBuf(gF, x0, y1, z0, x1, y1 + 3, z1, col.clone().lerp(new THREE.Color(0xffffff), 0.2));
      }
    }
    const low = y1 <= 13, tile = low && id % 3 !== 0, g = tile ? c.roofT : c.roofF, rc = (tile ? ROOFS_T : ROOFS_F)[id % 3];
    const tri = THREE.ShapeUtils.triangulateShape(P.map(p => new THREE.Vector2(p[0], p[1])), []);
    if (!tri.length) return;
    const base = g.v; for (const p of P) g.vert(p[0], y1 + 0.02, p[1], 0, 1, 0, p[0] / 6, p[1] / 6, rc.r, rc.g, rc.b);
    for (const t of tri) g.tri(base + t[0], base + t[1], base + t[2], 0, 1, 0);
    const o = n <= 12 ? obbRect(P) : null;
    if (tile && o && b.area / o.area > 0.78 && (o.v1 - o.v0) >= 4 && (o.u1 - o.u0) >= 4) { this._gable(c, o, y1, rc, col, uo); return; }
    // düz çatı: korkuluk (parapet) + çatı ekipmanları
    const par = 0.55, pc = rc.clone().multiplyScalar(0.8);
    for (let i = 0; i < n; i++) {
      const p = P[i], q = P[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz); if (L < 0.5) continue;
      const nx = dz / L, nz = -dx / L, ix = -nx * 0.22, iz = -nz * 0.22, yt = y1 + par;
      const A = g.vert(p[0], y1, p[1], nx, 0, nz, 0, 0, col.r, col.g, col.b), B = g.vert(q[0], y1, q[1], nx, 0, nz, L / 6, 0, col.r, col.g, col.b), C2 = g.vert(q[0], yt, q[1], nx, 0, nz, L / 6, 0.1, col.r, col.g, col.b), D = g.vert(p[0], yt, p[1], nx, 0, nz, 0, 0.1, col.r, col.g, col.b);
      g.quad(A, B, C2, D, nx, 0, nz);
      const T0 = g.vert(p[0], yt, p[1], 0, 1, 0, 0, 0, pc.r, pc.g, pc.b), T1 = g.vert(q[0], yt, q[1], 0, 1, 0, L / 6, 0, pc.r, pc.g, pc.b), T2 = g.vert(q[0] + ix, yt, q[1] + iz, 0, 1, 0, L / 6, 0.1, pc.r, pc.g, pc.b), T3 = g.vert(p[0] + ix, yt, p[1] + iz, 0, 1, 0, 0, 0.1, pc.r, pc.g, pc.b);
      g.quad(T0, T1, T2, T3, 0, 1, 0);
      const I0 = g.vert(p[0] + ix, y1, p[1] + iz, -nx, 0, -nz, 0, 0, rc.r * .8, rc.g * .8, rc.b * .8), I1 = g.vert(q[0] + ix, y1, q[1] + iz, -nx, 0, -nz, L / 6, 0, rc.r * .8, rc.g * .8, rc.b * .8), I2 = g.vert(q[0] + ix, yt, q[1] + iz, -nx, 0, -nz, L / 6, 0.1, rc.r * .8, rc.g * .8, rc.b * .8), I3 = g.vert(p[0] + ix, yt, p[1] + iz, -nx, 0, -nz, 0, 0.1, rc.r * .8, rc.g * .8, rc.b * .8);
      g.quad(I0, I1, I2, I3, -nx, 0, -nz);
    }
    if (b.area > 70 && !tile) {
      const eq = new THREE.Color(0xb9bcc0), r2 = rng(id + 99);
      if (pipPoly(P, b.cx, b.cz)) { const s = 1.3 + r2() * 0.6; boxBuf(g, b.cx - s, y1, b.cz - s, b.cx + s, y1 + 2.5, b.cz + s, eq); }
      if (b.area > 160) { const x = b.cx + (r2() - 0.5) * 6, z = b.cz + (r2() - 0.5) * 6; if (pipPoly(P, x, z) && pipPoly(P, x + 1, z + 1)) boxBuf(g, x, y1, z, x + 1.1, y1 + 1.5, z + 1.1, new THREE.Color(0x8a8f95)); }
    }
  }

  /** Beşik çatı: dikdörtgene yakın alçak binalar için kiremit, saçak, alın üçgenleri */
  _gable(c, o, y1, rc, col, uo) {
    const g = c.roofT, w = c.walls[0], pt = (u, v) => [o.ux * u + o.vx * v, o.uz * u + o.vz * v], ov = 0.45, vm = (o.v0 + o.v1) / 2;
    const rh = Math.min(3.2, Math.max(1.2, (o.v1 - o.v0) * 0.3)), ye = y1 - 0.12, yr = y1 + rh, ua = o.u0 - ov, ub = o.u1 + ov;
    const half = (o.v1 - o.v0) / 2 + ov, al = Math.atan2(rh + 0.12, half), sn = Math.sin(al), cs = Math.cos(al);
    for (const sd of [-1, 1]) {
      const ve = sd < 0 ? o.v0 - ov : o.v1 + ov, N = [o.vx * sn * sd, cs, o.vz * sn * sd];
      const P0 = pt(ua, ve), P1 = pt(ub, ve), P2 = pt(ub, vm), P3 = pt(ua, vm), k = 0.85 + 0.15 * (sd + 1) / 2;
      const f = (p, y, uu, vv) => g.vert(p[0], y, p[1], N[0], N[1], N[2], uu, vv, rc.r * k, rc.g * k, rc.b * k), L = ub - ua;
      const a = f(P0, ye, 0, 0), b = f(P1, ye, L / 4, 0), cc = f(P2, yr, L / 4, half / 4), d = f(P3, yr, 0, half / 4);
      g.quad(a, b, cc, d, N[0], N[1], N[2]);
    }
    for (const e of [[o.u0, -1], [o.u1, 1]]) {
      const nx = o.ux * e[1], nz = o.uz * e[1], A = pt(e[0], o.v0), B = pt(e[0], o.v1), M = pt(e[0], vm);
      const a = w.vert(A[0], y1, A[1], nx, 0, nz, 0, y1 / 3.2, col.r, col.g, col.b), b = w.vert(B[0], y1, B[1], nx, 0, nz, 0.5, y1 / 3.2, col.r, col.g, col.b), m = w.vert(M[0], yr - 0.1, M[1], nx, 0, nz, 0.25, (y1 + rh) / 3.2, col.r, col.g, col.b);
      w.tri(a, b, m, nx, 0, nz);
    }
  }

  /** Kavşak: yaya geçidi (zebra) + dur çizgisi */
  _junction(chunk, j) {
    const m = chunk(j.x, j.z).mark; let rad = 0; for (const a of j.arms) rad = Math.max(rad, a.w / 2);
    for (const a of j.arms) {
      if (a.len < 18 || a.cls > 3 || a.w < 5) continue;
      const y = 0.03 + 0.01 * a.cls + 0.016, d0 = rad + 2.0, sx = a.uz, sz = -a.ux, nxp = -a.uz, nzp = a.ux; // sx,sz: gelen şeridin (sağ) yönü
      const n = Math.max(3, Math.floor((a.w - 0.8) / 1.0));
      for (let i = 0; i < n; i++) {
        const off = -a.w / 2 + 0.7 + i * ((a.w - 1.4) / Math.max(1, n - 1)), cx = j.x + a.ux * d0 + nxp * off, cz = j.z + a.uz * d0 + nzp * off;
        const p = (du, dv) => m.vert(cx + a.ux * du + nxp * dv, y, cz + a.uz * du + nzp * dv, 0, 1, 0, 0, 0);
        m.quad(p(0, -0.25), p(3, -0.25), p(3, 0.25), p(0, 0.25), 0, 1, 0);
      }
      const ds = d0 + 3.7, p2 = (dv, du) => m.vert(j.x + a.ux * (ds + du) + sx * dv, y, j.z + a.uz * (ds + du) + sz * dv, 0, 1, 0, 0, 0);
      m.quad(p2(0.15, 0), p2(a.w / 2 - 0.2, 0), p2(a.w / 2 - 0.2, 0.4), p2(0.15, 0.4), 0, 1, 0);
    }
  }

  /** Ağaç ve sokak lambaları (instanced) */
  _props(group, data, bIndex) {
    const r = rng(42), trees = [], lamps = [];
    for (const road of data.roads) {
      if (road.tunnel || road.cls > 3) continue; let carry = 0;
      for (let i = 1; i < road.pts.length; i++) {
        const a = road.pts[i - 1], b = road.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < 1) continue;
        const ux = dx / L, uz = dz / L, nx = -uz, nz = ux, half = road.width / 2; let t = carry;
        for (; t < L; t += 14) {
          const k = Math.round((road.id % 97 + t / 14 + i) % 2), side = k ? 1 : -1, px = a[0] + ux * t, pz = a[1] + uz * t;
          if (((t / 14 | 0) + i) % 2 === 0) { // ağaç
            const off = half + 1.5, x = px + nx * side * off, z = pz + nz * side * off;
            if (road.cls <= 2 && r() < 0.75 && !bIndex.hit(x, z, 2.5)) trees.push([x, z, 0.8 + r() * 0.7, r()]);
          } else if (road.cls >= 1 || r() < 0.5) {
            const x = px + nx * side * (half + 0.7), z = pz + nz * side * (half + 0.7);
            if (!bIndex.hit(x, z, 1.5)) lamps.push([x, z, Math.atan2(-nz * side, -nx * side)]);
          }
        }
        carry = t - L;
      }
    }
    const nT = Math.min(trees.length, this.q.trees), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    this._treeCount = nT;
    if (nT) {
      const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 3, 6).translate(0, 1.5, 0), this.mats.trunk, nT);
      const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1).translate(0, 4.6, 0), this.mats.crown, nT), col = new THREE.Color();
      for (let i = 0; i < nT; i++) {
        const t = trees[i]; p.set(t[0], 0.16, t[1]); s.set(t[2], t[2] * (0.9 + t[3] * 0.4), t[2]); m.compose(p, q, s); trunk.setMatrixAt(i, m); crown.setMatrixAt(i, m);
        col.setHSL(0.24 + t[3] * 0.08, 0.45, 0.28 + t[3] * 0.1); crown.setColorAt(i, col);
      }
      for (const o of [trunk, crown]) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; group.add(o); }
    }
    const nL = Math.min(lamps.length, 2500);
    if (nL) {
      const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 6.4, 6).translate(0, 3.2, 0), this.mats.pole, nL);
      const head = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.16, 0.4).translate(0.5, 6.45, 0), this.mats.lampHead, nL);
      for (let i = 0; i < nL; i++) {
        const l = lamps[i]; p.set(l[0], 0.16, l[1]); e.set(0, -l[2], 0); q.setFromEuler(e); s.set(1, 1, 1); m.compose(p, q, s); pole.setMatrixAt(i, m); head.setMatrixAt(i, m);
        this.lamps.push({ x: l[0], z: l[1], yaw: l[2] });
      }
      for (const o of [pole, head]) { o.castShadow = o === pole; o.frustumCulled = false; group.add(o); }
    }
  }

  /** Takip kamerası. heading: araç yönü (radyan, ileri = (cos,sin) x–z düzleminde) */
  chase(x, z, heading, speed, dt) {
    let dh = heading - this._ch; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    this._ch += dh * (1 - Math.exp(-dt * 5)); const sp = Math.abs(speed), dist = 7.2 + sp * 0.12, h = 2.9 + sp * 0.04, fx = Math.cos(this._ch), fz = Math.sin(this._ch);
    const k = 1 - Math.exp(-dt * 9); this._cp.x += (x - fx * dist - this._cp.x) * k; this._cp.y += (h - this._cp.y) * k; this._cp.z += (z - fz * dist - this._cp.z) * k;
    this.camera.position.copy(this._cp); this.camera.lookAt(x + fx * 7, 1.3, z + fz * 7);
    const fov = 60 + Math.min(sp, 35) * 0.6; if (Math.abs(fov - this._fov) > 0.05) { this._fov += (fov - this._fov) * 0.1; this.camera.fov = this._fov; this.camera.updateProjectionMatrix(); }
  }
  snapCamera(x, z, heading) { this._ch = heading; this._cp.set(x - Math.cos(heading) * 7.2, 2.9, z - Math.sin(heading) * 7.2); }

  /** Her karede çağır: gölge/ışık takibi, gökyüzü, lamba ışık havuzu */
  update(dt, carX, carZ) {
    this._frame++; this._time += dt; this.skyMat.uniforms.t.value = this._time;
    this.sky.position.copy(this.camera.position);
    const tx = Math.round(carX * 2) / 2, tz = Math.round(carZ * 2) / 2;
    this.sun.target.position.set(tx, 0, tz); this.sun.position.set(tx + this.sunDir.x * 220, this.sunDir.y * 220, tz + this.sunDir.z * 220);
    if (this.lampLights.length && this._frame % 10 === 0) {
      if (this.lampFactor < 0.05) { for (const l of this.lampLights) l.intensity = 0; return; }
      const near = []; for (const L of this.lamps) { const d = (L.x - carX) ** 2 + (L.z - carZ) ** 2; if (d < 6400) near.push([d, L]); }
      near.sort((a, b) => a[0] - b[0]);
      this.lampLights.forEach((l, i) => { const n = near[i]; if (n) { l.position.set(n[1].x, 6.2, n[1].z); l.intensity = this.lampFactor * 60; } else l.intensity = 0; });
    }
  }
  render() { this.renderer.render(this.scene, this.camera); }

  dispose() {
    window.removeEventListener('resize', this._onResize); this.clearWorld();
    this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    Object.values(this.mats).forEach(m => m.dispose()); Object.values(this.tex).forEach(t => t.dispose());
    this.renderer.dispose(); this.renderer.domElement.remove();
  }
}
