// map.js — OpenStreetMap / Overpass veri katmanı (Three.js'e bağımlı değil)
// Veri gelmezse ASLA sessizce demoya düşmez: MapError fırlatır, arayüz sebebi gösterir.

export const IL = [[1,'Adana',37.0000,35.3213],[2,'Adıyaman',37.7648,38.2786],[3,'Afyonkarahisar',38.7507,30.5567],[4,'Ağrı',39.7191,43.0503],[5,'Amasya',40.6499,35.8353],[6,'Ankara',39.9334,32.8597],[7,'Antalya',36.8969,30.7133],[8,'Artvin',41.1828,41.8183],[9,'Aydın',37.8560,27.8416],[10,'Balıkesir',39.6484,27.8826],[11,'Bilecik',40.1451,29.9792],[12,'Bingöl',38.8854,40.4980],[13,'Bitlis',38.4012,42.1232],[14,'Bolu',40.7392,31.6089],[15,'Burdur',37.7203,30.2908],[16,'Bursa',40.1826,29.0665],[17,'Çanakkale',40.1553,26.4142],[18,'Çankırı',40.6013,33.6134],[19,'Çorum',40.5506,34.9556],[20,'Denizli',37.7765,29.0864],[21,'Diyarbakır',37.9144,40.2306],[22,'Edirne',41.6771,26.5557],[23,'Elazığ',38.6810,39.2264],[24,'Erzincan',39.7500,39.5000],[25,'Erzurum',39.9055,41.2658],[26,'Eskişehir',39.7767,30.5206],[27,'Gaziantep',37.0662,37.3833],[28,'Giresun',40.9128,38.3895],[29,'Gümüşhane',40.4603,39.4814],[30,'Hakkâri',37.5744,43.7408],[31,'Hatay',36.2025,36.1605],[32,'Isparta',37.7648,30.5566],[33,'Mersin',36.8000,34.6333],[34,'İstanbul',41.0370,28.9850],[35,'İzmir',38.4237,27.1428],[36,'Kars',40.6013,43.0975],[37,'Kastamonu',41.3887,33.7827],[38,'Kayseri',38.7312,35.4787],[39,'Kırklareli',41.7333,27.2167],[40,'Kırşehir',39.1425,34.1709],[41,'Kocaeli',40.7654,29.9408],[42,'Konya',37.8746,32.4932],[43,'Kütahya',39.4167,29.9833],[44,'Malatya',38.3552,38.3095],[45,'Manisa',38.6191,27.4289],[46,'Kahramanmaraş',37.5858,36.9371],[47,'Mardin',37.3212,40.7245],[48,'Muğla',37.2153,28.3636],[49,'Muş',38.9462,41.7539],[50,'Nevşehir',38.6939,34.6857],[51,'Niğde',37.9667,34.6833],[52,'Ordu',40.9839,37.8764],[53,'Rize',41.0201,40.5234],[54,'Sakarya',40.7569,30.3783],[55,'Samsun',41.2867,36.3300],[56,'Siirt',37.9333,41.9500],[57,'Sinop',42.0231,35.1531],[58,'Sivas',39.7477,37.0179],[59,'Tekirdağ',40.9833,27.5167],[60,'Tokat',40.3167,36.5500],[61,'Trabzon',41.0015,39.7178],[62,'Tunceli',39.1079,39.5401],[63,'Şanlıurfa',37.1591,38.7969],[64,'Uşak',38.6823,29.4082],[65,'Van',38.4891,43.4089],[66,'Yozgat',39.8181,34.8147],[67,'Zonguldak',41.4564,31.7987],[68,'Aksaray',38.3687,34.0370],[69,'Bayburt',40.2552,40.2249],[70,'Karaman',37.1759,33.2287],[71,'Kırıkkale',39.8468,33.5153],[72,'Batman',37.8812,41.1351],[73,'Şırnak',37.5164,42.4611],[74,'Bartın',41.6344,32.3375],[75,'Ardahan',41.1105,42.7022],[76,'Iğdır',39.9237,44.0450],[77,'Yalova',40.6500,29.2667],[78,'Karabük',41.2061,32.6204],[79,'Kilis',36.7184,37.1212],[80,'Osmaniye',37.0742,36.2476],[81,'Düzce',40.8438,31.1565]].map(([plate,name,lat,lon])=>({plate,name,lat,lon}));

export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// Yol sınıfı: 0 sokak … 5 otoyol. width = metre (toplam asfalt genişliği)
const HIGHWAY = {
  motorway:5, motorway_link:5, trunk:4, trunk_link:4, primary:3, primary_link:3,
  secondary:2, secondary_link:2, tertiary:1, tertiary_link:1,
  unclassified:0, residential:0, living_street:0, service:0,
};
export const ROAD_WIDTH = [6.5, 7.5, 9, 11, 13, 15];
export const ROAD_SPEED = [8, 10, 12, 14, 18, 22]; // m/s trafik hızı

/** Kullanıcıya gösterilecek net hata. code: NETWORK | TIMEOUT | SERVER | NO_DATA | BAD_REQUEST | BAD_DATA */
export class MapError extends Error {
  constructor(code, userMessage, details = []) {
    super(userMessage);
    this.name = 'MapError';
    this.code = code;
    this.userMessage = userMessage;
    this.details = details; // [{mirror, reason}]
  }
}

function withTimeout(promise, ms, label) {
  // AbortController kullanılmaz (bazı iOS görüntüleyicilerde "object can not be cloned" hatası verdi)
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}: ${ms / 1000} sn içinde yanıt gelmedi`)), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Overpass sorgusu — SIRAYLA dener (hız sınırına takılmamak için paralel istek yok):
 * birincil sunucu + en fazla 2 yedek. 429/5xx'te kısa bekleyip sıradakine geçer.
 * Hepsi başarısızsa MapError (sebep + sunucu bazlı detay).
 */
export async function overpass(query, { timeoutMs = 25000, mirrors = OVERPASS_MIRRORS, maxMirrors = 3, onAttempt = () => {}, fetchImpl = (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null) } = {}) {
  if (!fetchImpl) throw new MapError('NETWORK', 'Bu tarayıcıda ağ isteği (fetch) desteklenmiyor.');
  const list = mirrors.slice(0, maxMirrors), reasons = [];
  for (let i = 0; i < list.length; i++) {
    const url = list[i], host = url.replace(/^https?:\/\//, '').split('/')[0];
    try {
      onAttempt(host, i + 1, list.length);
      const res = await withTimeout(fetchImpl(url, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query),
      }), timeoutMs, host);
      if (!res.ok) throw Object.assign(new Error(res.status === 429 ? 'çok fazla istek (429)' : res.status >= 500 ? `sunucu meşgul (${res.status})` : `HTTP ${res.status}`), { status: res.status });
      let json;
      try { json = await res.json(); } catch (_) { throw new Error('yanıt JSON değil (sunucu aşırı yüklü olabilir)'); }
      if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error('sorgu zaman aşımına düştü: ' + json.remark);
      if (!Array.isArray(json.elements)) throw new Error('beklenmeyen yanıt biçimi');
      return json.elements;
    } catch (e) {
      reasons.push({ mirror: host, reason: String(e && e.message || e) });
      if (e && (e.status === 429 || e.status === 504) && i < list.length - 1) await sleep(1500);
    }
  }
  const timeout = reasons.every(r => /yanıt gelmedi/.test(r.reason));
  const network = reasons.every(r => /fetch|network|Failed|Load failed|ağ/i.test(r.reason));
  const limited = reasons.some(r => /429/.test(r.reason));
  if (timeout) throw new MapError('TIMEOUT', 'Harita sunucuları zamanında yanıt vermedi. Bölge çok yoğun olabilir.', reasons);
  if (network) throw new MapError('NETWORK', 'Harita sunucularına bağlanılamadı. İnternet bağlantını kontrol et.', reasons);
  if (limited) throw new MapError('RATE_LIMIT', 'Harita sunucuları şu an istek sınırında (429). Birkaç saniye bekleyip tekrar dene.', reasons);
  throw new MapError('SERVER', 'Harita sunucuları veri veremedi.', reasons);
}

/** İlin ilçeleri (admin_level=6). Dönüş: [{name, lat, lon}] — boşsa il merkezi kullanılır. */
export async function fetchDistricts(provinceName, opts) {
  const q = `[out:json][timeout:25];area["name"="${provinceName.replace(/"/g, '')}"]["admin_level"="4"]["boundary"="administrative"]->.il;` +
            `rel(area.il)["admin_level"="6"]["boundary"="administrative"];out center tags;`;
  const els = await overpass(q, opts);
  const out = [];
  for (const e of els) {
    const c = e.center; const name = e.tags && (e.tags['name:tr'] || e.tags.name);
    if (c && name) out.push({ name, lat: c.lat, lon: c.lon });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  return out;
}

/** API'den ilçe listesi gelmezse kullanılan temel yedek (büyükşehir merkez ilçeleri). Diğer iller için "Merkez" yeterli. */
export const STATIC_DISTRICTS = {
  'İstanbul': [['Kadıköy', 40.9907, 29.0290], ['Beşiktaş', 41.0422, 29.0067], ['Fatih', 41.0186, 28.9397], ['Üsküdar', 41.0226, 29.0153], ['Şişli', 41.0602, 28.9877], ['Bakırköy', 40.9819, 28.8772]],
  'Ankara': [['Çankaya', 39.9208, 32.8541], ['Keçiören', 39.9856, 32.8643], ['Mamak', 39.9266, 32.9156], ['Yenimahalle', 39.9667, 32.8120]],
  'İzmir': [['Konak', 38.4189, 27.1287], ['Karşıyaka', 38.4592, 27.1167], ['Bornova', 38.4690, 27.2236], ['Buca', 38.3880, 27.1750]],
  'Bursa': [['Osmangazi', 40.1950, 29.0600], ['Nilüfer', 40.2110, 28.9850], ['Yıldırım', 40.1900, 29.1000]],
  'Antalya': [['Muratpaşa', 36.8841, 30.7056], ['Konyaaltı', 36.8860, 30.6350], ['Kepez', 36.9400, 30.7100]],
  'Sivas': [['Merkez', 39.7477, 37.0179]],
};

/**
 * İlçe listesi — ASLA fırlatmaz. source: 'api' | 'static' | 'center'. Her zaman "Merkez" (il merkezi) ilk sırada.
 */
export async function getDistricts(province, opts) {
  const merkez = { name: 'Merkez', lat: province.lat, lon: province.lon };
  try {
    const api = await fetchDistricts(province.name, opts);
    if (api.length) return { list: [merkez, ...api.filter(d => d.name !== 'Merkez')], source: 'api', error: null };
  } catch (e) { var err = e; }
  const st = (STATIC_DISTRICTS[province.name] || []).filter(d => d[0] !== 'Merkez').map(([name, lat, lon]) => ({ name, lat, lon }));
  return { list: [merkez, ...st], source: st.length ? 'static' : 'center', error: err || null };
}

/** Enlem/boylam → yerel metre. x: doğu, z: güney (Three.js'te y yukarı). */
export function makeProjector(lat0, lon0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), kz = 110574;
  return {
    lat0, lon0,
    toLocal: (lat, lon) => [(lon - lon0) * kx, -(lat - lat0) * kz],
    toGeo: (x, z) => [lat0 - z / kz, lon0 + x / kx],
  };
}

function polyArea2(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }

function parseRoads(els, proj) {
  const roads = [], fuel = [];
  for (const el of els) {
    const t = el.tags || {};
    if (el.type === 'way' && t.highway && el.geometry) {
      const cls = HIGHWAY[t.highway]; if (cls === undefined) continue;
      if (t.highway === 'service' && /^(driveway|parking_aisle|drive-through|emergency_access)$/.test(t.service || '')) continue;
      if (t.area === 'yes') continue;
      const pts = [], ids = [];
      el.geometry.forEach((g, i) => { if (g) { pts.push(proj.toLocal(g.lat, g.lon)); ids.push(el.nodes ? el.nodes[i] : null); } });
      if (pts.length < 2) continue;
      const tunnel = t.tunnel && t.tunnel !== 'no', bridge = t.bridge && t.bridge !== 'no';
      roads.push({
        id: el.id, cls, pts, ids, name: t.name || t['name:tr'] || '',
        oneway: t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout',
        lanes: parseInt(t.lanes, 10) || 0, tunnel: !!tunnel, bridge: !!bridge,
        width: t.highway === 'service' ? 4.6 : ROAD_WIDTH[cls],
      });
    } else if (t.amenity === 'fuel') {
      const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon;
      if (la !== undefined && lo !== undefined) { const [x, z] = proj.toLocal(la, lo); fuel.push({ x, z, name: t.name || t.brand || 'Akaryakıt' }); }
    }
  }
  return { roads, fuel };
}

function parseBuildings(els, proj) {
  const out = [], seen = new Set();
  for (const el of els) {
    const t = el.tags || {};
    if (el.type !== 'way' || !el.geometry || !(t.building || t['building:part'])) continue;
    if (seen.has(el.id)) continue; seen.add(el.id);
    let pts = [];
    for (const g of el.geometry) if (g) pts.push(proj.toLocal(g.lat, g.lon));
    if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3 || pts.length > 80) continue;
    let area = polyArea2(pts); if (Math.abs(area) < 6) continue;
    if (area < 0) { pts.reverse(); area = -area; }   // her zaman (x,z) düzleminde saat yönünün tersi
    let h = parseFloat(t.height); const lv = parseFloat(t['building:levels']);
    let est = false;
    if (!(h > 0)) { if (lv > 0) h = lv * 3.1 + 1; else { const fl = 1 + (Math.abs(el.id | 0) % 5) + (area > 250 ? 1 : 0) + (area > 600 ? 2 : 0) + (area > 1500 ? 2 : 0); h = fl * 3.1 + 1; est = true; } }
    const minH = parseFloat(t.min_height) || 0;
    let cx = 0, cz = 0; for (const p of pts) { cx += p[0]; cz += p[1]; } cx /= pts.length; cz /= pts.length;
    out.push({ id: el.id, pts, area, cx, cz, height: Math.min(Math.max(h, 3), 120), minHeight: minH, estimated: est, kind: t.building, levels: lv > 0 ? lv : 0, roofColor: t['roof:colour'] || '', wallColor: t['building:colour'] || '' });
  }
  return out;
}

/**
 * Seçilen konum için gerçek harita verisi.
 * @returns {{origin, projector, roads, fuel, buildings, stats}}
 * @throws {MapError} — demo moda düşmez.
 */
export async function loadMapData(lat, lon, { roadRadius = 1000, buildingRadius = 480, onProgress = () => {}, ...opts } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new MapError('BAD_REQUEST', 'Geçersiz konum koordinatı.');
  const proj = makeProjector(lat, lon);
  const hw = Object.keys(HIGHWAY).join('|');
  onProgress('Yollar indiriliyor…', 0.1);
  const roadQ = `[out:json][timeout:30];way["highway"~"^(${hw})$"](around:${roadRadius},${lat},${lon});out geom;` +
                `nwr["amenity"="fuel"](around:${roadRadius + 200},${lat},${lon});out center;`;
  const roadEls = await overpass(roadQ, opts);
  const { roads, fuel } = parseRoads(roadEls, proj);
  if (roads.length < 5) throw new MapError('NO_DATA', 'Bu konumda yeterli yol verisi bulunamadı. Başka bir ilçe/mahalle seç.', [{ mirror: 'OSM', reason: `${roads.length} yol bulundu` }]);
  onProgress('Binalar indiriliyor…', 0.45);
  let buildings = [], buildingError = null;
  try {
    const bEls = await overpass(`[out:json][timeout:30];way["building"](around:${buildingRadius},${lat},${lon});out geom;`, opts);
    buildings = parseBuildings(bEls, proj);
  } catch (e) { buildingError = e; } // bina yoksa oyun yollarla devam eder; hata arayüze bildirilir
  onProgress('Veri işlendi', 0.7);
  return {
    origin: { lat, lon }, projector: proj, roads, fuel, buildings, buildingError,
    stats: { roads: roads.length, buildings: buildings.length, fuel: fuel.length, roadRadius, buildingRadius },
  };
}

/** Yol düğümlerinden komşuluk grafı (trafik/müşteri seçimi için). Çıktı: nodes[{x,z,adj:[{to,len,cls,name}]}] */
export function buildGraph(roads) {
  const idx = new Map(), nodes = [];
  const get = (id, p) => { const k = id ?? `${p[0].toFixed(1)},${p[1].toFixed(1)}`; let i = idx.get(k); if (i === undefined) { i = nodes.length; nodes.push({ x: p[0], z: p[1], adj: [] }); idx.set(k, i); } return i; };
  for (const r of roads) {
    for (let i = 1; i < r.pts.length; i++) {
      const a = get(r.ids[i - 1], r.pts[i - 1]), b = get(r.ids[i], r.pts[i]); if (a === b) continue;
      const len = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].z - nodes[a].z); if (len < 0.5) continue;
      nodes[a].adj.push({ to: b, len, cls: r.cls, name: r.name }); if (!r.oneway) nodes[b].adj.push({ to: a, len, cls: r.cls, name: r.name });
    }
  }
  return nodes;
}

/** Bina ızgara indeksi: çarpışma ve ağaç/lamba yerleşimi için. hit(x,z,r) → bina | null */
export function buildBuildingIndex(buildings, cell = 64) {
  const grid = new Map(), key = (a, b) => a * 100003 + b;
  buildings.forEach((b, i) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of b.pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    b.bbox = [x0, z0, x1, z1];
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++)
      for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
        const k = key(cx, cz); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i);
      }
  });
  const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const distEdge = (pts, x, z) => { let m = 1e9; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; m = Math.min(m, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)); } return m; };
  return {
    hit(x, z, r = 0) {
      const arr = grid.get(key(Math.floor(x / cell), Math.floor(z / cell))); if (!arr) return null;
      for (const i of arr) { const b = buildings[i], bb = b.bbox; if (x < bb[0] - r || x > bb[2] + r || z < bb[1] - r || z > bb[3] + r) continue; if (inside(b.pts, x, z) || (r > 0 && distEdge(b.pts, x, z) < r)) return b; }
      return null;
    },
  };
}

/** Yola uzaklık sorguları (yol üstünde mi, sokak adı): query(x,z) → {off, road}. off: yol kenarına uzaklık (m, ≤0 yol üstü). */
export function buildRoadIndex(roads, cell = 64) {
  const grid = new Map(), segs = [], key = (a, b) => a * 100003 + b;
  for (const r of roads) { if (r.tunnel) continue; for (let i = 1; i < r.pts.length; i++) segs.push({ ax: r.pts[i - 1][0], az: r.pts[i - 1][1], bx: r.pts[i][0], bz: r.pts[i][1], w: r.width, road: r }); }
  segs.forEach((s, i) => {
    const m = s.w / 2 + 3;
    for (let cx = Math.floor((Math.min(s.ax, s.bx) - m) / cell); cx <= Math.floor((Math.max(s.ax, s.bx) + m) / cell); cx++)
      for (let cz = Math.floor((Math.min(s.az, s.bz) - m) / cell); cz <= Math.floor((Math.max(s.az, s.bz) + m) / cell); cz++) { const k = key(cx, cz); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i); }
  });
  const out = { off: 1e9, road: null };
  return {
    query(x, z) {
      let best = 1e9, br = null; const arr = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
      if (arr) for (const i of arr) { const s = segs[i], dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz || 1; let t = ((x - s.ax) * dx + (z - s.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; const d = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z) - s.w / 2; if (d < best) { best = d; br = s.road; } }
      out.off = best; out.road = br; return out;
    },
  };
}

/** Grafın en büyük bağlı bileşeni (görev noktaları ulaşılabilir olsun): düğüm indeks dizisi */
export function largestComponent(nodes) {
  const comp = new Int32Array(nodes.length).fill(-1); let best = [], id = 0;
  for (let s = 0; s < nodes.length; s++) {
    if (comp[s] >= 0) continue; const st = [s], cur = []; comp[s] = id;
    while (st.length) { const u = st.pop(); cur.push(u); for (const e of nodes[u].adj) if (comp[e.to] < 0) { comp[e.to] = id; st.push(e.to); } }
    if (cur.length > best.length) best = cur; id++;
  }
  return best;
}

/** Kavşaklar: 3+ kolun buluştuğu düğümler. arms: kavşaktan DIŞARI bakan birim yön (ux,uz), kol uzunluğu, yol genişliği/sınıfı */
export function buildJunctions(roads) {
  const map = new Map();
  for (const r of roads) {
    if (r.tunnel) continue;
    for (let i = 0; i < r.pts.length; i++) {
      const id = r.ids[i]; if (id == null) continue;
      let j = map.get(id); if (!j) map.set(id, j = { x: r.pts[i][0], z: r.pts[i][1], arms: [] });
      for (const k of [i - 1, i + 1]) {
        if (k < 0 || k >= r.pts.length) continue;
        const dx = r.pts[k][0] - r.pts[i][0], dz = r.pts[k][1] - r.pts[i][1], L = Math.hypot(dx, dz); if (L < 1) continue;
        j.arms.push({ ux: dx / L, uz: dz / L, len: L, w: r.width, cls: r.cls, oneway: r.oneway });
      }
    }
  }
  return [...map.values()].filter(j => j.arms.length >= 3);
}
