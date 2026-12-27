// app.js — uygulama akışı: menü (il/ilçe), yükleme, hata ekranı + "Tekrar dene", kontroller, görevler, minimap, oyun döngüsü.
// Kural: tüm async çağrılar try/catch içinde; hata → ekranda sebep. Veri gelmezse demo moda SESSİZCE düşülmez.
import * as THREE from 'three';
import { IL, loadMapData, getDistricts, MapError, buildGraph, largestComponent, buildRoadIndex } from './map.js';
import { GameScene, SceneError } from './scene.js';
import { Car } from './car.js';
import { TrafficSim, TrafficView } from './traffic.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const fmt = (n) => '₺' + Math.round(n).toLocaleString('tr-TR');
const ILMULT = { 34: 1.5, 6: 1.3, 35: 1.3, 16: 1.2, 7: 1.2, 1: 1.15, 42: 1.15, 27: 1.15, 41: 1.15, 33: 1.15, 38: 1.1, 26: 1.1, 55: 1.1, 25: 1.1, 61: 1.1, 21: 1.1, 63: 1.1 };
const PAX = [['Teyze', 1.0, 1.35], ['Öğrenci', 0.9, 1.0], ['Turist', 1.5, 1.25], ['Acelesi var', 1.4, 0.7], ['Esnaf', 1.1, 1.05], ['Doktor', 1.3, 0.8], ['Amca', 1.0, 1.4]];

/* ---------------- Ayarlar / kayıt ---------------- */
const KEY = 'taksi81_m1';
const S = { money: 0, rides: 0, total: 0, q: 'high', tod: 0, places: {} };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { /* bozuk kayıt: varsayılanlar */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) { /* depolama kapalı olabilir */ } };

/* ---------------- Hata ekranı ---------------- */
let errShown = 0;
function showError(title, msg, details = '', buttons = []) {
  $('errT').textContent = title; $('errM').textContent = msg; $('errD').textContent = details;
  const b = $('errB'); b.innerHTML = '';
  for (const bt of buttons) { const el = document.createElement('button'); el.textContent = bt.label; if (bt.primary) el.className = 'y'; el.addEventListener('click', () => { hideError(); try { bt.fn(); } catch (e) { reportError(e); } }); b.appendChild(el); }
  $('errbox').classList.add('show'); hideLoad();
}
const hideError = () => $('errbox').classList.remove('show');
function reportError(e, where = '') {
  const msg = String(e && e.message || e);
  if (/ResizeObserver/.test(msg) || ++errShown > 6) return;
  showError('Bir hata oluştu', (where ? where + ': ' : '') + msg, e && e.stack ? String(e.stack).split('\n').slice(0, 5).join('\n') : '', [{ label: 'Kapat', fn() {} }, { label: 'Menü', fn: openMenu, primary: true }]);
}
window.addEventListener('error', (ev) => reportError(ev.error || ev.message, 'Beklenmeyen hata'));
window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason, 'Beklenmeyen hata (async)'));
function mapErrorScreen(e, retry) {
  if (e instanceof MapError) {
    const det = (e.details || []).map(d => `• ${d.mirror}: ${d.reason}`).join('\n');
    showError('Harita yüklenemedi', e.userMessage, det, [{ label: 'Tekrar dene', fn: retry, primary: true }, { label: 'Menü', fn: openMenu }]);
  } else showError('Sahne kurulamadı', String(e && e.message || e), e && e.cause ? String(e.cause.message || e.cause) : '', [{ label: 'Tekrar dene', fn: retry, primary: true }, { label: 'Menü', fn: openMenu }]);
}

function showWarn(t) { const w = $('warn'); w.textContent = t; w.hidden = false; clearTimeout(showWarn._t); showWarn._t = setTimeout(() => { w.hidden = true; }, 20000); }
$('warn').addEventListener('click', () => { $('warn').hidden = true; });

/* ---------------- Yükleme ekranı / toast / menü ---------------- */
function setLoad(txt, p, sub) { $('load').classList.add('show'); $('ltxt').textContent = txt; $('lfill').style.width = Math.round((p || 0) * 100) + '%'; $('lsub').textContent = sub || ''; }
const hideLoad = () => $('load').classList.remove('show');
let toastT = 0;
function toast(t, ms = 2300) { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), ms); }

let traffic = null, trafficView = null;
const MAXCARS = { high: 20, medium: 16, low: 12 };
let paused = true, game = null, lastPlace = null, scene3d = null, car = null;
function openMenu() { paused = true; $('bClose').hidden = !game; showProvinces(); $('menu').classList.add('show'); }
function closeMenu() { $('menu').classList.remove('show'); paused = !game; }
function showProvinces(filter = '') {
  const f = filter.toLocaleLowerCase('tr').trim(); let h = '';
  for (const c of IL) { if (f && !c.name.toLocaleLowerCase('tr').includes(f) && String(c.plate) !== f) continue; const p = S.places[c.plate]; h += `<div class="it" data-p="${c.plate}"><span class="pl">${c.plate}</span><span class="nm">${c.name}</span><span class="ea">${p && p.r ? '✔ ' + p.r + ' yolcu' : ''}</span></div>`; }
  $('list').innerHTML = h || '<div class="it"><span class="nm">Sonuç yok</span></div>'; $('flt').style.display = '';
  $('menuSub').textContent = 'Bir il seç, ilçeni seç; gerçek sokaklarda müşteri taşı.';
  $('mstat').textContent = `Gezilen il: ${Object.values(S.places).filter(p => p.r > 0).length}/81 · Kazanç: ${fmt(S.total)} · Yolcu: ${S.rides}`;
}
async function showDistricts(prov) {
  $('list').innerHTML = '<div class="it"><span class="nm">İlçeler yükleniyor…</span></div>'; $('flt').style.display = 'none'; $('menuSub').textContent = prov.name + ' — ilçe seç';
  let res; try { res = await getDistricts(prov); } catch (e) { res = { list: [{ name: 'Merkez', lat: prov.lat, lon: prov.lon }], source: 'center' }; } // getDistricts fırlatmaz; yine de koruma
  let h = '<div class="it" data-back="1"><span class="nm">← İl listesine dön</span></div>';
  if (res.source !== 'api') h += `<div class="note">İlçe listesi internetten alınamadı${res.error ? ' (' + res.error.userMessage + ')' : ''}; ${res.source === 'static' ? 'temel liste' : 'il merkezi'} gösteriliyor.</div>`;
  res.list.forEach((d, i) => { h += `<div class="it" data-d="${i}"><span class="nm">${d.name}</span></div>`; });
  $('list').innerHTML = h; $('list').onclick = (ev) => {
    const el = ev.target.closest('.it'); if (!el) return;
    if (el.dataset.back) { $('list').onclick = onListClick; showProvinces($('flt').value); return; }
    const d = res.list[+el.dataset.d]; if (!d) return; $('list').onclick = onListClick;
    startPlace({ name: d.name === 'Merkez' ? prov.name : `${prov.name} · ${d.name}`, lat: d.lat, lon: d.lon, plate: prov.plate });
  };
}
function onListClick(ev) { const el = ev.target.closest('.it'); if (!el || !el.dataset.p) return; const prov = IL.find(c => String(c.plate) === el.dataset.p); if (prov) showDistricts(prov).catch(reportError); }
$('list').onclick = onListClick;
$('flt').addEventListener('input', (e) => showProvinces(e.target.value));
$('bClose').addEventListener('click', closeMenu);
$('bMenu').addEventListener('click', openMenu);
$('selQ').value = S.q;
$('selQ').addEventListener('change', (e) => { S.q = e.target.value; save(); location.reload(); });
$('bLoc').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Bu tarayıcıda konum desteği yok');
  navigator.geolocation.getCurrentPosition((p) => startPlace({ name: 'Konumum', lat: p.coords.latitude, lon: p.coords.longitude, plate: 0 }).catch(reportError),
    (err) => toast('Konum alınamadı: ' + (err && err.message || 'izin verilmedi')), { timeout: 10000 });
});
$('bTod').addEventListener('click', () => { S.tod = (S.tod + 1) % 3; save(); applyTod(); toast(['☀️ Gündüz', '🌇 Akşam', '🌙 Gece'][S.tod], 1200); });
function applyTod() { if (scene3d) { scene3d.setTimeOfDay(S.tod); if (car) car.setNight(scene3d.lampFactor || 0); if (trafficView) trafficView.setNight(scene3d.lampFactor || 0); } }

/* ---------------- Kontroller ---------------- */
const inp = { l: false, r: false, g: false, b: false, h: false };
function hold(id, key) {
  const el = $(id), on = (e) => { e.preventDefault(); inp[key] = true; el.classList.add('on'); try { el.setPointerCapture(e.pointerId); } catch (_) { /* yoksay */ } };
  const off = () => { inp[key] = false; el.classList.remove('on'); };
  el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off); el.addEventListener('contextmenu', (e) => e.preventDefault());
}
hold('bL', 'l'); hold('bR', 'r'); hold('bG', 'g'); hold('bB', 'b'); hold('bH', 'h');
const KM = { ArrowLeft: 'l', a: 'l', A: 'l', ArrowRight: 'r', d: 'r', D: 'r', ArrowUp: 'g', w: 'g', W: 'g', ArrowDown: 'b', s: 'b', S: 'b', ' ': 'h', Shift: 'h' };
window.addEventListener('keydown', (e) => { const k = KM[e.key]; if (k && e.target.tagName !== 'INPUT') { inp[k] = true; e.preventDefault(); } if ((e.key === 'r' || e.key === 'R') && game && e.target.tagName !== 'INPUT') resetCar(); });
window.addEventListener('keyup', (e) => { const k = KM[e.key]; if (k) inp[k] = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) { for (const k in inp) inp[k] = false; save(); } });
window.addEventListener('pagehide', save);
$('bReset').addEventListener('click', () => { if (game) resetCar(); });

/* ---------------- Korna ---------------- */
let AC = null;
function beep(f = 410, d = 0.4) {
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), o2 = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime; o.type = o2.type = 'square'; o.frequency.value = f; o2.frequency.value = f * 1.26; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(g); o2.connect(g); g.connect(AC.destination); o.start(t); o2.start(t); o.stop(t + d); o2.stop(t + d); } catch (_) { /* ses yoksa sessiz */ }
}
function honk() { if (!game) return; beep(); const c = car.phys; game.traffic.horn(c.x, c.z); }
$('bK').addEventListener('pointerdown', (e) => { e.preventDefault(); honk(); });
window.addEventListener('keydown', (e) => { if ((e.key === 'k' || e.key === 'K') && e.target.tagName !== 'INPUT') honk(); });
function onTrafficHit(e) {
  const c = car.phys; if (!c.collide(c.x + e.push[0], c.z + e.push[1])) { c.x += e.push[0]; c.z += e.push[1]; }
  c.wx *= 0.6; c.wz *= 0.6;
  if (e.severity > 2.5) { S.money = Math.max(0, S.money - 25); if (game.job && game.job.phase === 'ride') game.job.crash++; toast('🚗 Trafiğe çarptın! −₺25', 1500); save(); } else toast('Hafif temas', 900);
}

/* ---------------- Dünya kurulumu ---------------- */
async function startPlace(place) {
  lastPlace = place; paused = true; $('menu').classList.remove('show'); hideError();
  try {
    if (!scene3d) throw new SceneError('3B sahne başlatılamadı (WebGL kullanılamıyor olabilir).');
    setLoad(place.name + ' yükleniyor…', 0.05, 'Gerçek harita verisi indiriliyor');
    const data = await loadMapData(place.lat, place.lon, { onProgress: (t, p) => setLoad(place.name + ' yükleniyor…', p, t), onAttempt: (host, i, n) => setLoad(place.name + ' yükleniyor…', 0.1, `Sunucu ${i}/${n}: ${host}`) });
    await scene3d.buildWorld(data, (t, p) => setLoad(place.name + ' yükleniyor…', p, t));
    setupGame(place, data);
    hideLoad(); closeMenu(); paused = false;
    toast(`🚕 ${place.name} · ${data.stats.roads} yol · ${data.stats.buildings} bina`, 2600);
    if (data.buildingError) setTimeout(() => toast('⚠️ Bina verisi alınamadı: ' + (data.buildingError.userMessage || data.buildingError.message), 3500), 2700);
  } catch (e) { game = null; mapErrorScreen(e, () => startPlace(place)); }
}

function setupGame(place, data) {
  clearMarkers();
  const graph = buildGraph(data.roads), comp = largestComponent(graph), roadIdx = buildRoadIndex(data.roads), bIndex = scene3d.world.bIndex;
  if (comp.length < 20) throw new MapError('NO_DATA', 'Bu bölgedeki yol ağı çok küçük/parçalı. Başka bir ilçe seç.', [{ mirror: 'OSM', reason: `bağlı yol düğümü: ${comp.length}` }]);
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  for (const r of data.roads) { if (r.tunnel) continue; const p = paths[r.cls]; r.pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); }
  game = { place, data, graph, comp, roadIdx, bIndex, paths, job: null, callT: 1.5, start: null, radius: data.stats.roadRadius + 60 };
  let best = comp[0], bd = 1e18; for (const i of comp) { const n = graph[i], d = n.x * n.x + n.z * n.z; if (n.adj.length >= 2 && d < bd) { bd = d; best = i; } }
  game.start = graph[best];
  if (trafficView) { trafficView.dispose(); trafficView = null; }
  traffic = new TrafficSim(graph, comp, { max: MAXCARS[S.q] || 16 }); game.traffic = traffic;
  car.phys.collide = (x, z) => !!bIndex.hit(x, z);
  car.phys.onCrash = (k) => { toast('💥 Çarptın!', 1100); if (game && game.job && game.job.phase === 'ride') game.job.crash++; };
  resetCar(); applyTod();
  traffic.fill({ x: car.phys.x, z: car.phys.z, h: car.phys.h });
  trafficView = new TrafficView(scene3d, traffic); trafficView.setNight(scene3d.lampFactor || 0);
  trafficView.loadTemplate().catch(() => { /* şablon yoksa hafif yedek araç kalır */ });
  const rec = S.places[place.plate]; if (place.plate && !rec) S.places[place.plate] = { r: 0, e: 0 }; save();
}
function resetCar() {
  const n = game.start; let h = 0; if (n.adj.length) { const t = game.graph[n.adj[0].to]; h = Math.atan2(t.z - n.z, t.x - n.x); }
  car.phys.reset(n.x, n.z, h); scene3d.snapCamera(n.x, n.z, h);
}

/* ---------------- Görevler (yolcu al / bırak) ---------------- */
let mk = null;
function makeMarkers() {
  const g = new THREE.Group(), mat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 70, 16, 1, true).translate(0, 35, 0), mat(0xffd23a, 0.35));
  const ring = new THREE.Mesh(new THREE.RingGeometry(13, 14.5, 40).rotateX(-Math.PI / 2).translate(0, 0.25, 0), mat(0xffd23a, 0.7));
  const prog = new THREE.Mesh(new THREE.CircleGeometry(13, 40).rotateX(-Math.PI / 2).translate(0, 0.22, 0), mat(0x40e070, 0.35)); prog.scale.setScalar(0.001);
  const pax = new THREE.Group(), body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.1, 8).translate(0, 0.55, 0), new THREE.MeshStandardMaterial({ color: 0xd04040 }));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8).translate(0, 1.3, 0), new THREE.MeshStandardMaterial({ color: 0xe5b98f })), arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 6).translate(0.3, 1.45, 0), body.material); arm.rotation.z = -0.4;
  pax.add(body, head, arm); pax.traverse(o => { o.castShadow = true; });
  const flag = new THREE.Group(); flag.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 6, 6).translate(0, 3, 0), new THREE.MeshStandardMaterial({ color: 0xdddddd })), new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 0.05).translate(0.95, 5.3, 0), new THREE.MeshStandardMaterial({ color: 0xe63946 })));
  g.add(beacon, ring, prog, pax, flag); g.visible = false; scene3d.scene.add(g); return { g, beacon, ring, prog, pax, flag, mat };
}
function clearMarkers() { if (mk) mk.g.visible = false; }
function pickNode(minD, maxD, named) {
  const { graph, comp } = game, c = car.phys;
  for (let t = 0; t < 300; t++) { const n = graph[comp[(Math.random() * comp.length) | 0]], d = Math.hypot(n.x - c.x, n.z - c.z); if (d < minD || d > maxD || !n.adj.length) continue; if (named && !n.adj.some(a => a.name)) continue; return n; }
  return null;
}
function newCall() {
  const n = pickNode(150, 700, false) || pickNode(60, 3000, false); if (!n) { game.callT = 3; return; }
  const e = n.adj[0], t = game.graph[e.to], L = Math.hypot(t.x - n.x, t.z - n.z) || 1, off = ROAD_HALF(e.cls) + 1.6;
  const type = PAX[(Math.random() * PAX.length) | 0];
  game.job = { phase: 'pickup', x: n.x - (t.z - n.z) / L * off, z: n.z + (t.x - n.x) / L * off, type, expire: 60, hold: 0, crash: 0 };
}
const ROAD_HALF = (c) => [6.5, 7.5, 9, 11, 13, 15][c] / 2;
function startRide() {
  const j = game.job, n = (function () { const c = car.phys; const save0 = [c.x, c.z]; c.x = j.x; c.z = j.z; const r = pickNode(400, 1300, true) || pickNode(150, 3000, false); c.x = save0[0]; c.z = save0[1]; return r; })();
  if (!n) { game.job = null; game.callT = 2; return; }
  const name = (n.adj.find(a => a.name) || {}).name || 'bu bölge', dist = Math.hypot(n.x - j.x, n.z - j.z);
  Object.assign(j, { phase: 'ride', x: n.x, z: n.z, name, dist, T: (dist * 1.35 / 7 + 35) * j.type[2], hold: 0 }); j.left = j.T;
  toast(`🙋 ${j.type[0]}: ${name} civarına gidelim`, 3200);
}
function finishRide() {
  const j = game.job, late = j.left < 0, km = j.dist / 1000 * 1.3, ilm = ILMULT[game.place.plate] || 1;
  let base = (40 + km * 25) * ilm * j.type[1]; if (late) base *= 0.75;
  const tip = late ? 0 : base * 0.4 * clamp(j.left / j.T, 0, 1) * (j.crash ? 0.4 : 1); const total = Math.round(base) + Math.round(tip);
  S.money += total; S.total += total; S.rides++; const rec = S.places[game.place.plate]; if (rec) { rec.r++; rec.e += total; }
  toast(`+${fmt(total)}${tip ? ' (bahşiş ' + fmt(tip) + ')' : late ? ' (geç kaldın)' : ''}`, 2600); save(); game.job = null; game.callT = 2.5;
}
function updateJob(dt) {
  if (!game.job) { game.callT -= dt; if (game.callT <= 0) newCall(); return; }
  const j = game.job, c = car.phys, d = Math.hypot(j.x - c.x, j.z - c.z), slow = c.speed < 3;
  j.hold = d < 15 && slow ? j.hold + dt : Math.max(0, j.hold - dt * 2);
  if (j.phase === 'pickup') { j.expire -= dt; if (j.hold > 1) startRide(); else if (j.expire <= 0) { toast('Müşteri başka taksiye bindi'); game.job = null; game.callT = 2; } }
  else { j.left -= dt; if (j.hold > 1) finishRide(); }
}
function updateMarkers(t) {
  if (!mk) mk = makeMarkers(); const j = game && game.job; mk.g.visible = !!j; if (!j) return;
  const pick = j.phase === 'pickup'; mk.g.position.set(j.x, 0, j.z); mk.pax.visible = pick; mk.flag.visible = !pick;
  const col = pick ? 0xffd23a : 0xff4040; mk.beacon.material.color.setHex(col); mk.ring.material.color.setHex(col);
  mk.ring.scale.setScalar(1 + 0.05 * Math.sin(t * 4)); mk.prog.scale.setScalar(Math.max(0.001, clamp(j.hold / 1, 0, 1)));
}

/* ---------------- HUD + minimap ---------------- */
const mmc = $('mm'), mx = mmc.getContext('2d'), HC = {}, V3 = new THREE.Vector3();
const setT = (id, t) => { if (HC[id] !== t) { HC[id] = t; $(id).textContent = t; } };
const setH = (id, h) => { if (HC[id] !== h) { HC[id] = h; $(id).innerHTML = h; } };
function hud() {
  const c = car.phys; setT('money', fmt(S.money)); setT('where', '📍 ' + game.place.name);
  $('speed').firstChild.nodeValue = String(Math.round(c.speed * 3.6));
  const q = game.roadIdx.query(c.x, c.z); c.offroad = q.off > 1.5; setT('street', q.road && q.off < 8 ? '🛣️ ' + (q.road.name || 'Sokak') : '');
  const j = game.job; let h;
  if (!j) h = '🔎 Müşteri aranıyor…';
  else if (j.phase === 'pickup') h = `<b>🙋 ${j.type[0]}</b> bekliyor<small>⏳ ${Math.max(0, Math.ceil(j.expire))} sn · yanına gelip dur</small>`;
  else h = `<b>🏁 ${j.name} civarı</b><small>⏱ ${Math.max(0, Math.ceil(j.left))} sn${j.left < 0 ? ' · geç kaldın!' : ''}</small>`;
  setH('job', h);
  const ar = $('arrow'), tg = $('tag');
  if (j) {
    const dx = j.x - c.x, dz = j.z - c.z, dd = Math.round(Math.hypot(dx, dz)), rel = wrap(Math.atan2(dz, dx) - c.h), em = j.phase === 'pickup' ? '🙋' : '🏁';
    ar.style.display = 'block'; $('arrowA').style.transform = `rotate(${rel.toFixed(2)}rad)`; setT('arrowT', `${em} ${dd} m`);
    V3.set(j.x, 9, j.z).project(scene3d.camera); const sx = (V3.x * 0.5 + 0.5) * innerWidth, sy = (-V3.y * 0.5 + 0.5) * innerHeight;
    if (V3.z < 1 && sx > 20 && sx < innerWidth - 20 && sy > 120 && sy < innerHeight - 200 && dd > 25) { tg.style.display = 'block'; tg.style.transform = `translate(${sx | 0}px,${sy | 0}px) translate(-50%,-100%)`; setT('tag', `${em} ${dd} m`); } else tg.style.display = 'none';
  } else { ar.style.display = 'none'; tg.style.display = 'none'; }
}
function minimap() {
  const R = 60, s = 0.22, c = car.phys, g = game; mx.setTransform(1, 0, 0, 1, 0, 0); mx.clearRect(0, 0, 120, 120);
  mx.save(); mx.beginPath(); mx.arc(R, R, R - 1, 0, 6.2832); mx.clip(); mx.fillStyle = 'rgba(16,21,31,.86)'; mx.fillRect(0, 0, 120, 120);
  mx.translate(R, R); mx.rotate(-Math.PI / 2 - c.h); mx.scale(s, s); mx.translate(-c.x, -c.z); mx.lineCap = mx.lineJoin = 'round';
  for (let k = 0; k < 6; k++) { mx.strokeStyle = k >= 3 ? '#f5c518' : k >= 1 ? '#aab4c8' : '#6f7b93'; mx.lineWidth = Math.max(g.data.roads.length ? [6.5, 7.5, 9, 11, 13, 15][k] * 1.1 : 6, 2.2 / s); mx.stroke(g.paths[k]); }
  mx.fillStyle = '#9fb4d6';
  for (const t of g.traffic.cars) { if (!t.active || Math.abs(t.x - c.x) > 300 || Math.abs(t.z - c.z) > 300) continue; mx.save(); mx.translate(t.x, t.z); mx.rotate(t.h); mx.beginPath(); mx.moveTo(7 / s, 0); mx.lineTo(-5 / s, 3.6 / s); mx.lineTo(-5 / s, -3.6 / s); mx.closePath(); mx.fill(); mx.restore(); }
  for (const f of g.data.fuel) { mx.fillStyle = '#22c55e'; mx.beginPath(); mx.arc(f.x, f.z, 4 / s, 0, 6.2832); mx.fill(); }
  mx.restore();
  const j = g.job; if (j) {
    const dx = j.x - c.x, dz = j.z - c.z, ph = -Math.PI / 2 - c.h, cs = Math.cos(ph), sn = Math.sin(ph); let rx = (dx * cs - dz * sn) * s, ry = (dx * sn + dz * cs) * s; const d = Math.hypot(rx, ry), lim = R - 8; if (d > lim) { rx *= lim / d; ry *= lim / d; }
    mx.fillStyle = j.phase === 'pickup' ? '#f5c518' : '#ef4444'; mx.strokeStyle = '#fff'; mx.lineWidth = 2; mx.beginPath(); mx.arc(R + rx, R + ry, 5, 0, 6.2832); mx.fill(); mx.stroke();
  }
  mx.fillStyle = '#fff'; mx.beginPath(); mx.moveTo(R, R - 8); mx.lineTo(R + 6, R + 7); mx.lineTo(R, R + 3); mx.lineTo(R - 6, R + 7); mx.closePath(); mx.fill();
  mx.strokeStyle = 'rgba(255,255,255,.35)'; mx.lineWidth = 2; mx.beginPath(); mx.arc(R, R, R - 1, 0, 6.2832); mx.stroke();
  // kuzey işareti: 3B yönle aynı dönüş (kuzey = -z). Başlangıç açısı/yön 3B kameradaki ile birebir aynı.
  { const ph = -Math.PI / 2 - c.h, nxs = Math.sin(ph), nys = -Math.cos(ph); mx.fillStyle = '#ff5a5a'; mx.font = 'bold 12px sans-serif'; mx.textAlign = 'center'; mx.textBaseline = 'middle'; mx.fillText('K', R + nxs * (R - 9), R + nys * (R - 9)); }
}

/* ---------------- Döngü ---------------- */
let last = 0, frameN = 0, loopErr = '';
function frame(ts) {
  requestAnimationFrame(frame);
  try {
    const dt = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts; if (!scene3d || !car) return;
    if (game && !paused && !document.hidden) {
      const c = car.phys;
      car.update(dt, { steer: (inp.r ? 1 : 0) - (inp.l ? 1 : 0), throttle: inp.g ? 1 : 0, brake: inp.b ? 1 : 0, hand: inp.h });
      const d = Math.hypot(c.x, c.z); if (d > game.radius) { c.x *= game.radius / d; c.z *= game.radius / d; c.wx *= 0.5; c.wz *= 0.5; toast('Harita sınırı, geri dön', 1200); }
      const evs = game.traffic.update(dt, { x: c.x, z: c.z, h: c.h, vf: c.vf, speed: c.speed }); for (const e of evs) onTrafficHit(e);
      trafficView.sync(dt);
      updateJob(dt); updateMarkers(ts / 1000); hud(); if (++frameN % 3 === 0) minimap();
      scene3d.chase(c.x, c.z, c.h, c.speed, dt); scene3d.update(dt, c.x, c.z);
    }
    if (scene3d) scene3d.render();
  } catch (e) { const m = String(e && e.message || e); if (m !== loopErr) { loopErr = m; reportError(e, 'Oyun döngüsü'); } }
}

/* ---------------- Açılış ---------------- */
async function boot() {
  try {
    scene3d = new GameScene($('stage'), { quality: S.q, onError: (e) => showError('Grafik hatası', e.message, '', [{ label: 'Yenile', fn: () => location.reload(), primary: true }]) });
    car = new Car(scene3d.scene); scene3d.setTimeOfDay(S.tod); car.setNight(scene3d.lampFactor || 0);
    $('hud').hidden = false;
    const yaw = (parseFloat(new URLSearchParams(location.search).get('yaw')) || 0) * Math.PI / 180;
    car.loadModel(undefined, { yaw }).then(r => { if (r.source === 'fallback') showWarn('⚠️ Araç modeli yüklenemedi, yedek model kullanılıyor.\n' + (r.tried || []).map(t => t.url + ' → ' + t.error).join('\n')); else toast('🚕 Araç modeli yüklendi', 1200); }).catch((e) => showWarn('⚠️ Araç modeli hatası: ' + (e && e.message || e)));
    window.__taksi = { scene3d, car, get game() { return game; } };
  } catch (e) {
    showError('3B sahne başlatılamadı', String(e && e.message || e), e && e.cause ? String(e.cause.message || e.cause) : '', [{ label: 'Tekrar dene', fn: () => location.reload(), primary: true }]);
    return;
  }
  requestAnimationFrame(frame); openMenu();
}
boot().catch((e) => reportError(e, 'Açılış'));
