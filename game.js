'use strict';
/* LorenzMinen – kindgerechtes Aufbauspiel in der Schweiz:
   Minen graben, Rohstoffe hacken, in der Presse formen, Häuser bauen.
   Eine Datei, kein Build-Schritt. Spielstand lokal (localStorage) oder via Cloudflare Worker (window.MINEN_API). */

const API = (typeof window !== 'undefined' && window.MINEN_API) || '';

/* ================= Helfer ================= */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function hash2(x, y, s = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y, s) => noise(x, y, s) * 0.6 + noise(x * 2.1, y * 2.1, s + 7) * 0.3 + noise(x * 4.3, y * 4.3, s + 13) * 0.1;
function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16), t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  const m = c => Math.round(c + (t - c) * p);
  return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
}
function pickW(w, r) {
  let tot = 0; for (const k in w) tot += w[k];
  let q = r() * tot; for (const k in w) { q -= w[k]; if (q <= 0) return k; }
  return Object.keys(w)[0];
}
function inPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= Spieldaten ================= */
// Rohstoffe (Liste kann einfach erweitert werden: Eintrag hier + in POOLS)
const RAW = {
  holz:         { n: 'Holz',         c: '#a0642d', s: 'log' },
  gestein:      { n: 'Gestein',      c: '#8e8e8e', s: 'rock',    hp: 2 },
  lehm:         { n: 'Lehm',         c: '#b07a4a', s: 'lump',    hp: 2 },
  ton:          { n: 'Ton',          c: '#d0885a', s: 'lump',    hp: 2 },
  salz:         { n: 'Salz',         c: '#f2f2f2', s: 'cube',    hp: 2 },
  eisen:        { n: 'Eisen',        c: '#9aa7b5', s: 'ore',     hp: 3 },
  kupfer:       { n: 'Kupfer',       c: '#d9733a', s: 'ore',     hp: 3 },
  nickel:       { n: 'Nickel',       c: '#c9c79c', s: 'ore',     hp: 3 },
  silber:       { n: 'Silber',       c: '#e4ebf3', s: 'ore',     hp: 3 },
  gold:         { n: 'Gold',         c: '#ffcc33', s: 'ore',     hp: 4 },
  graphit:      { n: 'Graphit',      c: '#4a515c', s: 'cube',    hp: 3 },
  pyrit:        { n: 'Pyrit',        c: '#d8b84a', s: 'cube',    hp: 3 },
  bergkristall: { n: 'Bergkristall', c: '#dff3ff', s: 'crystal', hp: 4 },
  rubin:        { n: 'Rubin',        c: '#e0115f', s: 'gem',     hp: 5 },
  smaragd:      { n: 'Smaragd',      c: '#2ecc71', s: 'gem',     hp: 5 },
  diamant:      { n: 'Diamant',      c: '#a8ecff', s: 'gem',     hp: 6 },
};
const GEMS = ['rubin', 'smaragd', 'diamant', 'gold', 'bergkristall'];
// Was die Presse aus Rohstoffen formt
const PROD = {
  bretter:   { n: 'Bretter',       s: 'plank', c: '#d39a55', in: { holz: 1 }, out: 2 },
  schrauben: { n: 'Schrauben',     e: '🔩', in: { eisen: 1 }, out: 4 },
  steinblock:{ n: 'Steinblock',    s: 'block', c: '#a5a5a5', in: { gestein: 3 }, out: 1 },
  ziegel:    { n: 'Ziegel',        e: '🧱', in: { ton: 2, lehm: 1 }, out: 3 },
  glas:      { n: 'Glas',          e: '🪟', in: { gestein: 2, bergkristall: 1 }, out: 3 },
  draht:     { n: 'Kupferdraht',   s: 'coil', c: '#d9733a', in: { kupfer: 1 }, out: 3 },
  muenzen:   { n: 'Goldmünzen',    e: '🪙', in: { gold: 1 }, out: 3 },
  bleistift: { n: 'Bleistifte',    e: '✏️', in: { graphit: 1, holz: 1 }, out: 4 },
  stuhl:     { n: 'Stuhl',         e: '🪑', in: { bretter: 2, schrauben: 4 }, out: 1 },
  tisch:     { n: 'Tisch',         s: 'table', c: '#b5793a', in: { bretter: 3, schrauben: 4 }, out: 1 },
  glocke:    { n: 'Kuhglocke',     e: '🔔', in: { kupfer: 2, nickel: 1 }, out: 1 },
  lampe:     { n: 'Laterne',       e: '🏮', in: { glas: 1, eisen: 1, draht: 2 }, out: 1 },
  besteck:   { n: 'Silberbesteck', e: '🍴', in: { silber: 2, nickel: 1 }, out: 1 },
  feuerwerk: { n: 'Feuerwerk',     e: '🎆', in: { pyrit: 2, salz: 1, graphit: 1 }, out: 2 },
  uhr:       { n: 'Schweizer Uhr', e: '⌚', in: { gold: 1, silber: 1, bergkristall: 1, schrauben: 2 }, out: 1 },
  ring:      { n: 'Diamantring',   e: '💍', in: { silber: 1, diamant: 1 }, out: 1 },
  krone:     { n: 'Krone',         e: '👑', in: { gold: 3, rubin: 1, smaragd: 1, diamant: 1 }, out: 1 },
};
const ITEM = Object.assign({}, RAW, PROD, { bombe: { n: 'Bombe', e: '💣', c: '#333' }, superbombe: { n: 'Bomben-Bonus', e: '♾️', c: '#e63946' } });
const BOOM = { bombe: 2, superbombe: 4 }; // Hack-Treffer für Bomben-Felder
// Was man im Wohnland bauen kann
const BUILD = {
  weg:     { n: 'Steinweg', ic: '🪨', d: 'path', cost: { gestein: 1 }, walk: 1, on: 'land' },
  baum:    { n: 'Baum pflanzen', e: '🌱', cost: { holz: 1 } },
  zaun:    { n: 'Zaun', ic: '🪵', d: 'fence', cost: { holz: 2 } },
  garten:  { n: 'Blumengarten', e: '🌷', cost: { lehm: 2, holz: 1 }, walk: 1 },
  bruecke: { n: 'Brücke', ic: '🌉', d: 'bridge', cost: { bretter: 3, schrauben: 2 }, walk: 1, on: 'water' },
  huette:  { n: 'Hütte', e: '🛖', cost: { bretter: 4, schrauben: 2 } },
  brunnen: { n: 'Brunnen', e: '⛲', cost: { steinblock: 3, draht: 2 } },
  presse:  { n: 'Presse', ic: '🏭', d: 'press', cost: { eisen: 5, schrauben: 6, steinblock: 2 } },
  haus:    { n: 'Haus', e: '🏠', cost: { bretter: 6, ziegel: 6, glas: 2, stuhl: 1, tisch: 1 } },
  laden:   { n: 'Laden', e: '🏪', cost: { bretter: 6, ziegel: 6, glas: 3, muenzen: 6 } },
  schule:  { n: 'Schule', e: '🏫', cost: { ziegel: 10, bretter: 4, bleistift: 8, tisch: 2 } },
  chalet:  { n: 'Chalet', e: '🏡', cost: { bretter: 10, ziegel: 8, glas: 4, lampe: 1, glocke: 1 } },
  hotel:   { n: 'Hotel', e: '🏨', cost: { ziegel: 12, glas: 6, stuhl: 2, besteck: 2, lampe: 2 } },
  kirche:  { n: 'Kirche', e: '⛪', cost: { steinblock: 8, glas: 4, glocke: 1, uhr: 1 } },
  bahnhof: { n: 'Bahnhof', e: '🚉', cost: { eisen: 12, schrauben: 10, glas: 4, uhr: 1 } },
  kapelle: { n: 'Hochzeitskapelle', e: '💒', cost: { steinblock: 6, glas: 4, ring: 2, glocke: 1 } },
  schloss: { n: 'Schloss', e: '🏰', cost: { steinblock: 12, ziegel: 10, glas: 6, krone: 1, feuerwerk: 2 } },
  // Selbst-Bau: einzelne Blöcke, daraus baut man eigene Häuser, Türme, Mauern … (blk = Farbe, p = Muster)
  holzwand:  { n: 'Holzwand',    blk: '#c8904a', p: 'plank', cost: { bretter: 1 } },
  mauer:     { n: 'Steinmauer',  blk: '#a5a5a5', p: 'brick', cost: { steinblock: 1 } },
  ziegelw:   { n: 'Ziegelmauer', blk: '#c0553a', p: 'brick', cost: { ziegel: 1 } },
  fenster:   { n: 'Fenster',     blk: '#a8dcf5', p: 'glass', cost: { glas: 1 } },
  dach:      { n: 'Dach',        blk: '#b8322a', p: 'roof',  cost: { ziegel: 1, bretter: 1 } },
  goldblock: { n: 'Goldblock',   blk: '#ffcc33', p: 'glass', cost: { muenzen: 2 } },
  tuer:      { n: 'Tür',         blk: '#8a5a32', p: 'door',  cost: { bretter: 2, schrauben: 1 }, walk: 1 },
  boden:     { n: 'Holzboden',   blk: '#d39a55', p: 'plank', cost: { bretter: 1 }, walk: 1 },
  teppich:   { n: 'Teppich',     blk: '#e63946', p: 'rug',   cost: { lehm: 1, salz: 1 }, walk: 1 },
};
// Häuser, in die man hineingehen kann: Innenraum Breite × Höhe
const ROOM = { huette: [5, 3], haus: [8, 5], laden: [8, 5], schule: [10, 6], chalet: [9, 6], hotel: [12, 7], kirche: [10, 7], kapelle: [8, 6], bahnhof: [12, 6], schloss: [18, 12] };
// Einrichtung für drinnen (Tisch hat kein Emoji → Sprite aus der Presse)
const DECO = {
  stuhl:   { n: 'Stuhl',       e: '🪑', cost: { stuhl: 1 } },
  tisch:   { n: 'Tisch',               cost: { tisch: 1 } },
  regal:   { n: 'Bücherregal', e: '📚', cost: { bretter: 3, schrauben: 2 } },
  bett:    { n: 'Bett',        e: '🛏️', cost: { bretter: 4, lehm: 2 } },
  sofa:    { n: 'Sofa',        e: '🛋️', cost: { bretter: 3, lehm: 3 } },
  pflanze: { n: 'Topfpflanze', e: '🪴', cost: { ton: 1, holz: 1 } },
  bild:    { n: 'Bild',        e: '🖼️', cost: { bretter: 1, glas: 1 } },
  laterne: { n: 'Laterne',     e: '🏮', cost: { lampe: 1 } },
  wanduhr: { n: 'Wanduhr',     e: '🕰️', cost: { uhr: 1 } },
  wanne:   { n: 'Badewanne',   e: '🛁', cost: { steinblock: 2, draht: 2 } },
  klavier: { n: 'Klavier',     e: '🎹', cost: { bretter: 4, draht: 3 } },
};
const bdef = id => BUILD[id] || DECO[id];
const inRoom = () => S.p.scene === 'mine' && !!curMine().room;
const tot = id => (S.totals[id] || 0);
const built = t => (S.built[t] || 0) > 0;
const QUESTS = [
  { t: 'Stell dich vor einen Baum 🌲 und drück E. Sammle 6 Holz!', ok: () => tot('holz') >= 6 },
  { t: 'Grabe eine Mine: drück 5× E vor einem grauen Berg ⛰️ (oder Q für eine 💣)', ok: () => Object.values(S.mines).some(m => !m.room) },
  { t: 'Stell dich auf die Mine, spring mit der Leertaste hinein und hacke 5 Gestein', ok: () => tot('gestein') >= 5 },
  { t: 'Finde 3 Eisen in der Mine', ok: () => tot('eisen') >= 3 },
  { t: 'Geh zur Presse 🏭, drück E und presse Bretter und Schrauben', ok: () => tot('bretter') >= 1 && tot('schrauben') >= 1 },
  { t: 'Baue eine Hütte 🛖 – drück B', ok: () => built('huette'), need: () => BUILD.huette.cost },
  { t: 'Presse einen Stuhl 🪑 und einen Tisch', ok: () => tot('stuhl') >= 1 && tot('tisch') >= 1, need: () => ({ stuhl: 1, tisch: 1 }) },
  { t: 'Sammle Ton und Lehm und presse Ziegel 🧱', ok: () => tot('ziegel') >= 1, need: () => ({ ziegel: 1 }) },
  { t: 'Baue eine Brücke über einen Fluss 🌉', ok: () => built('bruecke'), need: () => BUILD.bruecke.cost },
  { t: 'Grabe eine Mine nah am Fluss 💧 und pumpe das Wasser ab ⛽', ok: () => S.pumped >= 1 },
  { t: 'Baue ein Haus 🏠', ok: () => built('haus'), need: () => BUILD.haus.cost },
  { t: 'Finde Bergkristall und Gold und presse eine Schweizer Uhr ⌚', ok: () => tot('uhr') >= 1, need: () => ({ uhr: 1 }) },
  { t: 'Baue eine Kirche ⛪ oder einen Bahnhof 🚉', ok: () => built('kirche') || built('bahnhof'), need: () => BUILD.bahnhof.cost },
  { t: 'Presse eine Krone 👑 (Gold, Rubin, Smaragd, Diamant)', ok: () => tot('krone') >= 1, need: () => ({ krone: 1 }) },
  { t: 'Baue das Schloss 🏰 – dann bist du Meister-Baumeister!', ok: () => built('schloss'), need: () => BUILD.schloss.cost },
];

/* ================= Welt: die Schweiz ================= */
const W = 150, H = 100;
const T = { OUT: 0, LAKE: 1, RIVER: 2, GRASS: 3, MOUNT: 4, SNOW: 5 };
const REG = ['Mittelland', 'Jura', 'Alpen'];
const terrain = new Uint8Array(W * H), region = new Uint8Array(W * H), inside = new Uint8Array(W * H);
const lonX = lon => (lon - 5.6) / 5.2 * W, latY = lat => (48 - lat) / 2.4 * H;
const idx = (x, y) => y * W + x;
const inMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
// ponytail: grob vereinfachte Landesgrenze (lon/lat), reicht für Spielkarte
const CH = [[7.59,47.59],[7.95,47.55],[8.23,47.61],[8.45,47.57],[8.57,47.62],[8.62,47.8],[8.87,47.7],[9.2,47.66],[9.56,47.54],[9.53,47.27],[9.6,47.06],[9.88,46.95],[10.12,46.84],[10.47,46.87],[10.49,46.62],[10.27,46.58],[10.05,46.23],[9.72,46.3],[9.45,46.5],[9.27,46.3],[9.05,45.83],[8.85,45.95],[8.7,46.1],[8.45,46.25],[8.44,46.46],[8.1,46.26],[7.87,45.92],[7.55,45.98],[7.04,45.93],[6.8,46.13],[6.8,46.43],[6.5,46.45],[6.22,46.31],[5.96,46.14],[6.13,46.56],[6.43,46.92],[6.85,47.15],[7.0,47.48],[7.5,47.45]].map(([a, b]) => [lonX(a), latY(b)]);
// Seen: lon, lat, Radius x/y in Feldern, Drehung
const LAKES = [[6.55,46.44,11.5,2.6,-6],[6.84,46.9,7,1.5,-38],[7.17,47.08,2.6,0.9,-35],[7.74,46.71,3.2,0.9,22],[7.98,46.73,2.6,0.8,-18],[8.45,47.0,5,1.2,0],[8.7,47.25,5,0.9,32],[9.2,47.12,2.8,0.7,0],[9.35,47.6,11,3,-25],[8.7,46.05,1.4,5,12],[8.96,45.98,2.2,0.8,-20]];
// Flüsse: Rhein, Aare, Rhone, Reuss, Limmat, Ticino, Inn
const RIVERS = [
  [[8.65,46.63],[9.0,46.75],[9.5,46.85],[9.53,47.0],[9.55,47.3],[9.6,47.5]],
  [[9.0,47.68],[8.6,47.66],[8.25,47.6],[7.9,47.56],[7.6,47.58],[7.55,48.0]],
  [[7.63,46.74],[7.48,46.95],[7.3,47.05],[7.2,47.08]],
  [[7.25,47.13],[7.53,47.21],[7.9,47.35],[8.05,47.39],[8.23,47.6]],
  [[8.4,46.57],[8.0,46.4],[7.6,46.3],[7.2,46.2],[7.0,46.15],[6.92,46.38]],
  [[6.18,46.25],[5.6,46.1]],
  [[8.6,46.6],[8.6,46.95]],
  [[8.31,47.05],[8.25,47.45],[8.23,47.55]],
  [[8.54,47.36],[8.3,47.47],[8.23,47.52]],
  [[8.6,46.53],[8.95,46.2],[8.82,46.12]],
  [[9.75,46.4],[10.1,46.65],[10.45,46.9],[10.8,47.05]],
];
const CITIES = [['Zürich',8.54,47.37],['Bern',7.45,46.95],['Genf',6.14,46.2],['Basel',7.59,47.55],['Luzern',8.31,47.05],['Lugano',8.95,46.0],['St. Gallen',9.37,47.42],['Lausanne',6.63,46.52],['Chur',9.53,46.85],['Sion',7.36,46.23],['Matterhorn',7.66,45.98]];
const COUNTRIES = [['DEUTSCHLAND',8.6,47.88],['FRANKREICH',6.0,47.15],['ITALIEN',8.3,45.72],['ÖSTERREICH',10.4,47.3]];
let START = { x: 0, y: 0, press: [0, 0] };

function genTerrain() {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) inside[idx(x, y)] = inPoly(x + .5, y + .5, CH) ? 1 : 0;
  const ax0 = lonX(6.8), ay0 = latY(46.5), ax1 = lonX(9.7), ay1 = latY(47.12), alpW = lonX(6.75);
  const j0 = [lonX(6.05), latY(46.4)], j1 = [lonX(7.6), latY(47.45)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (!inside[i]) { terrain[i] = T.OUT; continue; }
    const depth = y - (ay0 + (ay1 - ay0) * (x - ax0) / (ax1 - ax0));
    const reg = depth > 0 && x > alpW ? 2 : distSeg(x, y, j0, j1) < 5 ? 1 : 0;
    region[i] = reg;
    const m = fbm(x / 6, y / 6, 1);
    let t = T.GRASS;
    if (reg === 2) { const th = 0.6 - Math.min(depth, 25) * 0.005; if (m > th) t = depth > 10 && m > th + 0.1 ? T.SNOW : T.MOUNT; }
    else if (reg === 1 ? m > 0.6 : m > 0.8) t = T.MOUNT;
    terrain[i] = t;
  }
  for (const [lo, la, rx, ry, a] of LAKES) {
    const cx = lonX(lo), cy = latY(la), c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180), R = Math.ceil(Math.max(rx, ry)) + 2;
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      if (!inMap(x, y)) continue;
      const dx = x + .5 - cx, dy = y + .5 - cy, u = dx * c + dy * s, v = -dx * s + dy * c;
      if ((u / rx) ** 2 + (v / ry) ** 2 < 0.85 + noise(x / 2, y / 2, 9) * 0.3) terrain[idx(x, y)] = T.LAKE;
    }
  }
  const setRiver = (x, y) => { if (inMap(x, y) && terrain[idx(x, y)] !== T.LAKE) terrain[idx(x, y)] = T.RIVER; };
  for (const line of RIVERS) {
    let px = null, py = null;
    for (let k = 0; k < line.length - 1; k++) {
      const x0 = lonX(line[k][0]), y0 = latY(line[k][1]), x1 = lonX(line[k + 1][0]), y1 = latY(line[k + 1][1]);
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3);
      for (let s = 0; s <= n; s++) {
        const x = Math.floor(x0 + (x1 - x0) * s / n), y = Math.floor(y0 + (y1 - y0) * s / n);
        if (px !== null && x !== px && y !== py) setRiver(px, y); // 4-verbunden: kein diagonales Schlupfloch
        setRiver(x, y); px = x; py = y;
      }
    }
  }
  // Start bei Bern: Platz frei machen, Presse hinstellen, Gurten-Hügel davor
  const bx = Math.round(lonX(7.45)), by = Math.round(latY(46.95));
  const dry = (x, y) => terrain[idx(x, y)] !== T.RIVER && terrain[idx(x, y)] !== T.LAKE;
  for (let y = by - 3; y <= by + 3; y++) for (let x = bx - 3; x <= bx + 3; x++) if (dry(x, y)) terrain[idx(x, y)] = T.GRASS;
  let best = null;
  for (let y = by - 3; y <= by + 3; y++) for (let x = bx - 3; x <= bx + 3; x++)
    if (terrain[idx(x, y)] === T.GRASS && (!best || Math.hypot(x - bx, y - by) < Math.hypot(best[0] - bx, best[1] - by))) best = [x, y];
  const [sx, sy] = best;
  for (let y = sy + 4; y <= sy + 5; y++) for (let x = sx - 1; x <= sx + 1; x++) if (dry(x, y)) terrain[idx(x, y)] = T.MOUNT;
  const press = [[2, -1], [-2, -1], [2, 1], [-2, 1], [0, -2], [0, 2]].map(([dx, dy]) => [sx + dx, sy + dy]).find(([x, y]) => terrain[idx(x, y)] === T.GRASS);
  START = { x: sx, y: sy, press };
}

function genObjects() {
  const o = {};
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (terrain[i] !== T.GRASS || !inside[i] || (Math.abs(x - START.x) <= 3 && Math.abs(y - START.y) <= 3)) continue;
    const r = hash2(x, y, 5), f = fbm(x / 5, y / 5, 3), alp = region[i] === 2;
    if (r < (f > 0.6 ? 0.65 : 0.05) * (alp ? 0.7 : 1)) o[i] = { k: 'tree', v: hash2(x, y, 6) < (alp ? 0.8 : 0.4) ? 0 : 1 };
    else if (r > (alp ? 0.95 : 0.982)) o[i] = { k: 'rock' };
  }
  for (const dy of [-2, 0, 2]) { const i = idx(START.x - 4, START.y + dy); if (terrain[i] === T.GRASS) o[i] = { k: 'tree', v: 1 }; }
  o[idx(START.press[0], START.press[1])] = { k: 'b', t: 'presse' };
  return o;
}

/* ================= Minen ================= */
const MW = 24, MH = 16, WATER_DT = 2.5;
const mi = (x, y) => y * MW + x;
// Typische Rohstoffe je Region – daraus wird jede Mine "kalibriert"
const POOLS = [
  { lehm: 15, ton: 15, kupfer: 10, nickel: 8, silber: 4, graphit: 6, salz: 5, pyrit: 4, gold: 2, bergkristall: 4 },
  { salz: 16, ton: 12, lehm: 12, pyrit: 6, nickel: 6, graphit: 5, kupfer: 4, silber: 2 },
  { bergkristall: 12, gold: 6, silber: 6, diamant: 3, smaragd: 4, rubin: 3, pyrit: 6, graphit: 5, kupfer: 5, nickel: 3 },
];
const N1 = ['Glitzer', 'Rumpel', 'Funkel', 'Kicher', 'Brummel', 'Schatz', 'Zwergen', 'Wackel', 'Pling', 'Kuller', 'Murmel', 'Blitz'];
const N2 = ['stollen', 'grotte', 'loch', 'höhle', 'mine', 'schacht'];

function mineMix(reg, bomb, r) {
  const mix = { gestein: 30 + r() * 15, eisen: 10 + r() * 10 };
  const pool = Object.assign({}, POOLS[reg]);
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) { const k = pickW(pool, r); mix[k] = pool[k] * (0.6 + r() * 0.9); delete pool[k]; }
  if (bomb) { for (const g of GEMS) if (mix[g]) mix[g] *= 2; const g = GEMS[Math.floor(r() * GEMS.length)]; mix[g] = (mix[g] || 0) + 6; }
  const sum = Object.values(mix).reduce((a, b) => a + b, 0);
  for (const k in mix) mix[k] = Math.max(1, Math.round(mix[k] / sum * 100));
  return mix;
}
// Zellen: '#' Wand, '.' Boden, 'L' Leiter (Ausgang), 'P' Pumpe, 'S' Wasserrohr, 'o' Felsbrocken, sonst Rohstoff-Id, 'bombe' oder 'superbombe' (nur in Bomben-Minen, 1×)
function genMine(mix, wet, r, bomb) {
  const N = MW * MH, c = new Array(N), hp = new Array(N).fill(0), rev = new Array(N).fill(0), w = new Array(N).fill(0);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const i = mi(x, y);
    if (x === 0 || y === 0 || x === MW - 1 || y === MH - 1) c[i] = '#';
    else if (x <= 7 && y <= 2) c[i] = '.';
    else { const q = r(); c[i] = q < 0.025 ? 'bombe' : q < 0.065 ? 'o' : q < 0.1 ? '.' : pickW(mix, r); }
    hp[i] = BOOM[c[i]] || (RAW[c[i]] ? RAW[c[i]].hp : 0);
  }
  if (bomb) { const i = mi(9 + Math.floor(r() * (MW - 10)), 3 + Math.floor(r() * (MH - 4))); c[i] = 'superbombe'; hp[i] = BOOM.superbombe; }
  c[mi(2, 1)] = 'L'; c[mi(4, 1)] = 'P'; if (wet) c[mi(7, 0)] = 'S';
  const m = { c, hp, rev, w };
  for (let i = 0; i < N; i++) if (open(m.c[i])) revealAround(m, i);
  return m;
}
// Erdloch in der Wiese: winzige Grube (4×3) ohne Pumpe, wächst nach HOLE_LIFE Sekunden wieder zu
const HOLE_LIFE = 180;
function genHole(mix, r) {
  mix = Object.assign({}, mix, { lehm: (mix.lehm || 0) + 100 }); // Wiesenboden: gut die Hälfte ist Lehm
  const N = MW * MH, c = new Array(N).fill('#'), hp = new Array(N).fill(0), rev = new Array(N).fill(0), w = new Array(N).fill(0);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) { const i = mi(x, y); c[i] = y === 1 && x <= 3 ? '.' : pickW(mix, r); hp[i] = RAW[c[i]] ? RAW[c[i]].hp : 0; }
  c[mi(2, 1)] = 'L';
  const m = { c, hp, rev, w };
  for (let i = 0; i < N; i++) if (open(m.c[i])) revealAround(m, i);
  return m;
}
// Innenraum: Wände '#', Boden '.', Tür 'L' (Ausgang), ausserhalb ' '; Möbel = DECO-Id
function genRoom(rw, rh) {
  const N = MW * MH, c = new Array(N).fill(' ');
  for (let y = 0; y <= rh + 1; y++) for (let x = 0; x <= rw + 1; x++) c[mi(x, y)] = x === 0 || y === 0 || x === rw + 1 || y === rh + 1 ? '#' : '.';
  c[mi(2, 1)] = 'L';
  return { c, hp: new Array(N).fill(0), rev: new Array(N).fill(1), w: new Array(N).fill(0) };
}
const open = c => c === '.' || c === 'L' || c === 'P';
function revealAround(m, i) {
  const x = i % MW, y = (i / MW) | 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < MW && yy < MH) m.rev[mi(xx, yy)] = 1; }
}
// Wasser rinnt vom Rohr aus in den nächsten freien Boden
function flood(m) {
  const start = mi(7, 1); if (m.c[start] !== '.') return -1;
  const seen = new Uint8Array(MW * MH), q = [start]; seen[start] = 1;
  while (q.length) {
    const i = q.shift(); if (!m.w[i]) { m.w[i] = 1; return i; }
    for (const [dx, dy] of D4) { const j = i + dx + dy * MW; if (!seen[j] && m.c[j] === '.') { seen[j] = 1; q.push(j); } }
  }
  return -1;
}
// Pumpe saugt das Wasser, das ihr am nächsten ist
function drain(m, max = 15) {
  const seen = new Uint8Array(MW * MH), q = [], got = [];
  for (const [dx, dy] of D4) { const j = mi(4 + dx, 1 + dy); if (m.c[j] === '.') { seen[j] = 1; q.push(j); } }
  while (q.length && got.length < max) {
    const i = q.shift(); if (m.w[i]) { m.w[i] = 0; got.push(i); }
    for (const [dx, dy] of D4) { const j = i + dx + dy * MW; if (!seen[j] && m.c[j] === '.') { seen[j] = 1; q.push(j); } }
  }
  return got;
}
// Was fehlt für etwas? Produkte werden in Rohstoffe aufgelöst.
function missing(cost, inv) {
  const have = Object.assign({}, inv), out = {};
  (function need(c, mult) {
    for (const id in c) {
      let n = c[id] * mult; const use = Math.min(have[id] || 0, n);
      have[id] = (have[id] || 0) - use; n -= use;
      if (n <= 0) continue;
      if (PROD[id]) need(PROD[id].in, Math.ceil(n / PROD[id].out)); else out[id] = (out[id] || 0) + n;
    }
  })(cost, 1);
  return out;
}

/* ================= Browser-Teil ================= */
let S = null, P = null, cred = null;
let cv, ctx, dpr = 1, VW = 0, VH = 0, TS = 40, zoom = 1, zoomT = 1;
let keys = new Set(), padDir = null, tiltDir = null, tilt0 = null, mouse = [0, 0], lastCam = [0, 0, 40];
let parts = [], bombs = [], cows = [], clouds = [], log = [];
let dig = { i: -1, n: 0 }, actCd = 0, secAcc = 0, hintAcc = 0, shake = 0, muted = false;
let buildMode = null, modalKind = null, modalFn = null, curPress = -1, pressAnim = {}, pressQ = '';
let barKey = '', changed = new Set(), mapCanvas = null;
const $ = s => document.querySelector(s);

/* ---------- Bilder ---------- */
const EF = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const spriteCache = {}, iconCache = {}, urlCache = {};
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function emo(e) {
  if (spriteCache[e]) return spriteCache[e];
  const c = mkCanvas(96, 96), g = c.getContext('2d');
  g.font = `76px ${EF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(e, 48, 54);
  return (spriteCache[e] = c);
}
function itemIcon(id) {
  if (iconCache[id]) return iconCache[id];
  const it = ITEM[id], c = mkCanvas(64, 64), g = c.getContext('2d');
  if (it.e) g.drawImage(emo(it.e), 0, 0, 64, 64); else drawShape(g, it.s, it.c);
  return (iconCache[id] = c);
}
const iconURL = id => urlCache[id] || (urlCache[id] = itemIcon(id).toDataURL());
const ico = id => `<img class="ic" src="${iconURL(id)}" alt="${ITEM[id].n}" title="${ITEM[id].n}">`;
function drawShape(g, s, col) {
  const dk = shade(col, -0.45), lt = shade(col, 0.55);
  g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = dk;
  const poly = pts => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); };
  const fs = f => { g.fillStyle = f; g.fill(); g.stroke(); };
  const circ = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); };
  switch (s) {
    case 'gem':
      poly([[18, 12], [46, 12], [58, 26], [32, 56], [6, 26]]); fs(col);
      g.fillStyle = lt; poly([[18, 12], [32, 12], [24, 26], [6, 26]]); g.fill();
      g.lineWidth = 1.5; g.beginPath(); g.moveTo(6, 26); g.lineTo(58, 26); g.moveTo(24, 26); g.lineTo(32, 56); g.lineTo(40, 26); g.stroke();
      break;
    case 'crystal':
      g.strokeStyle = '#7fb3d5';
      for (const [x, b, w, h] of [[16, 54, 12, 30], [48, 54, 11, 26], [32, 58, 14, 46]]) {
        poly([[x - w / 2, b], [x - w / 2, b - h + 9], [x, b - h], [x + w / 2, b - h + 9], [x + w / 2, b]]); fs(col);
        g.fillStyle = 'rgba(255,255,255,.9)'; poly([[x - w / 2, b], [x - w / 2, b - h + 9], [x, b - h], [x, b]]); g.fill();
      }
      break;
    case 'ore':
      g.strokeStyle = '#333'; poly([[8, 40], [14, 16], [36, 8], [56, 18], [60, 42], [40, 58], [16, 56]]); fs('#5d5d66');
      g.strokeStyle = dk;
      for (const [x, y, r] of [[24, 28, 10], [44, 24, 8], [38, 44, 10], [19, 46, 6]]) { circ(x, y, r); fs(col); }
      break;
    case 'cube':
      g.beginPath(); g.roundRect ? g.roundRect(12, 12, 40, 40, 8) : g.rect(12, 12, 40, 40); fs(col);
      g.fillStyle = lt; poly([[16, 16], [40, 16], [16, 40]]); g.fill();
      break;
    case 'lump':
      g.beginPath(); g.ellipse(32, 36, 24, 18, 0, 0, 7); fs(col);
      g.fillStyle = lt; g.beginPath(); g.ellipse(24, 30, 8, 5, -0.4, 0, 7); g.fill();
      break;
    case 'rock':
      poly([[8, 44], [14, 22], [30, 12], [50, 18], [58, 40], [44, 54], [20, 54]]); fs(col);
      g.fillStyle = lt; poly([[16, 24], [30, 15], [28, 30]]); g.fill();
      break;
    case 'log':
      g.beginPath(); g.roundRect ? g.roundRect(6, 22, 46, 24, 8) : g.rect(6, 22, 46, 24); fs(col);
      g.beginPath(); g.ellipse(50, 34, 8, 12, 0, 0, 7); fs('#e6b878');
      g.beginPath(); g.ellipse(50, 34, 3, 5, 0, 0, 7); g.stroke();
      break;
    case 'plank':
      for (const y of [16, 36]) { g.beginPath(); g.rect(6, y, 52, 12); fs(col); g.fillStyle = dk; circ(12, y + 6, 2); g.fill(); circ(52, y + 6, 2); g.fill(); }
      break;
    case 'coil':
      g.lineWidth = 5; g.strokeStyle = col;
      for (let k = 0; k < 4; k++) { g.beginPath(); g.ellipse(18 + k * 9, 32, 7, 18, 0, 0, 7); g.stroke(); }
      break;
    case 'block':
      g.beginPath(); g.rect(10, 12, 44, 40); fs(col);
      g.lineWidth = 2; g.beginPath(); g.moveTo(10, 32); g.lineTo(54, 32); g.moveTo(32, 12); g.lineTo(32, 32); g.moveTo(22, 32); g.lineTo(22, 52); g.moveTo(42, 32); g.lineTo(42, 52); g.stroke();
      break;
    case 'table':
      g.beginPath(); g.rect(6, 18, 52, 10); fs(col);
      g.beginPath(); g.rect(12, 28, 6, 26); fs(col); g.beginPath(); g.rect(46, 28, 6, 26); fs(col);
      break;
  }
}

/* ---------- Ton (Web Audio, ohne Dateien) ---------- */
let AC = null, acTimer = 0;
const SFX = { hit: [220, 120, .08, 'square'], chop: [320, 160, .1, 'triangle'], coin: [660, 1320, .12, 'sine'], jump: [300, 750, .2, 'sine'],
  boom: [110, 30, .6, 'sawtooth'], build: [440, 880, .25, 'triangle'], splash: [900, 200, .25, 'sine'], pop: [500, 900, .07, 'sine'],
  bonk: [150, 90, .12, 'square'], moo: [180, 120, .5, 'sawtooth'], slurp: [300, 1200, .35, 'sine'] };
function sfx(k, delay = 0) {
  if (muted) return;
  try {
    AC = AC || new AudioContext();
    AC.resume().catch(() => {}); // schläft nach 1 s Stille wieder ein (Akku)
    clearTimeout(acTimer); acTimer = setTimeout(sleepAudio, 1000 + (delay + SFX[k][2]) * 1000);
    const [f0, f1, d, type] = SFX[k], o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d);
    g.gain.setValueAtTime(k === 'boom' ? 0.3 : 0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d + 0.02);
  } catch (e) { /* kein Ton – egal */ }
}
const sleepAudio = () => { if (AC) AC.suspend().catch(() => {}); };
const fanfare = () => [0, 0.12, 0.24, 0.4].forEach((d, i) => sfx(i === 3 ? 'build' : 'coin', d));

/* ---------- Partikel & Effekte ---------- */
function part(o) { o.life = o.life || 1; o.max = o.life; parts.push(o); }
function chips(x, y, col, n = 6) { for (let k = 0; k < n; k++) part({ t: 'sq', x, y, vx: rnd(-2.5, 2.5), vy: rnd(-4, -1), g: 12, col, s: rnd(.07, .15), life: rnd(.4, .8) }); }
function floatText(x, y, txt, icon, col) { part({ t: 'txt', x, y, vx: 0, vy: -1.1, txt, icon, col, life: 1.5 }); }
function confetti(x, y, n = 40) { const cs = ['#e63946', '#ffd23f', '#52c45a', '#4cc9f0', '#f72585', '#fff']; for (let k = 0; k < n; k++) part({ t: 'conf', x, y, vx: rnd(-4, 4), vy: rnd(-8, -3), g: 9, r: rnd(0, 6), col: cs[k % cs.length], life: rnd(1, 2) }); }
function hearts(x, y) { for (let k = 0; k < 4; k++) part({ t: 'emo', e: '❤️', x: x + rnd(-.3, .3), y, vx: rnd(-.5, .5), vy: rnd(-2, -1), s: .4, life: 1.2 }); }
function rocket(x, y) { part({ t: 'circ', x, y, vx: rnd(-1, 1), vy: -9, col: '#fff', s: .08, life: rnd(.6, .9), burst: true }); }
function updateParts(dt) {
  for (const p of parts) {
    p.life -= dt; p.vy += (p.g || 0) * dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.r !== undefined) p.r += dt * 8;
    if (p.burst && p.life <= 0) {
      const col = ['#ff4d6d', '#ffd23f', '#4cc9f0', '#80ed99', '#c77dff'][Math.floor(Math.random() * 5)];
      for (let k = 0; k < 36; k++) { const a = k / 36 * Math.PI * 2, v = rnd(2.5, 4.5); part({ t: 'circ', x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 2, col, s: .07, life: rnd(.8, 1.4) }); }
      sfx('pop');
    }
  }
  parts = parts.filter(p => p.life > 0);
  if (parts.length > 900) parts.splice(0, parts.length - 900);
}

/* ---------- UI-Helfer ---------- */
function toast(msg, cls = '') {
  const d = document.createElement('div'); d.className = 'toast ' + cls; d.innerHTML = msg;
  $('#toasts').appendChild(d);
  setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 400); }, 3500);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
}
const canAfford = cost => Object.entries(cost).every(([id, n]) => (S.inv[id] || 0) >= n);
function spend(cost) { for (const id in cost) { S.inv[id] -= cost[id]; changed.add(id); } renderBar(); }
function gain(id, n, x, y) {
  S.inv[id] = (S.inv[id] || 0) + n; S.totals[id] = (S.totals[id] || 0) + n;
  log.push([S.time, id, n]); changed.add(id);
  if (x !== undefined) { floatText(x, y, `+${n} ${ITEM[id].n}`, id); sfx(GEMS.includes(id) ? 'coin' : 'pop'); }
  renderBar();
}
const costHTML = cost => Object.entries(cost).map(([id, n]) => `<span class="cost ${(S.inv[id] || 0) < n ? 'lack' : ''}">${ico(id)}${n}</span>`).join('');
const inf = id => id === 'bombe' && S.infBomb;
function renderBar() {
  const ids = [...Object.keys(RAW), 'bombe', ...Object.keys(PROD).filter(id => S.inv[id] > 0)];
  const key = ids.map(id => S.inv[id] || 0).join() + ids.length + !!S.infBomb;
  if (key === barKey) return; barKey = key;
  $('#bar').innerHTML = ids.map(id => `<div class="res ${S.inv[id] || inf(id) ? '' : 'zero'} ${changed.has(id) ? 'pop' : ''}" title="${ITEM[id].n}"><img src="${iconURL(id)}" alt="">${inf(id) ? '∞' : S.inv[id] || 0}</div>`).join('');
  changed.clear();
}
let questKey = '';
function renderQuest() {
  const q = QUESTS[S.done];
  let h = q ? `🎯 <b>Aufgabe ${S.done + 1}/${QUESTS.length}:</b> ${q.t}` : '🏆 Alle Aufgaben geschafft! Bau weiter an deinem Traumland!';
  if (q && q.need) { const m = missing(q.need(), S.inv); const ids = Object.keys(m); if (ids.length) h += `<div class="need">Dir fehlt noch: ${ids.map(id => `<span>${ico(id)} ${m[id]} ${ITEM[id].n}</span>`).join('')}</div>`; }
  if (h !== questKey) { questKey = h; $('#quest').innerHTML = h; }
}
const modalOpen = () => !$('#modal').hidden;
function openModal(kind, fn) { modalKind = kind; modalFn = fn; $('#mbody').innerHTML = fn(); $('#modal').hidden = false; }
function refreshModal() { if (modalOpen() && modalFn) { const b = $('.box'), st = b.scrollTop; $('#mbody').innerHTML = modalFn(); b.scrollTop = st; } }
function closeModal() { $('#modal').hidden = true; modalKind = null; modalFn = null; }

/* ---------- Spielstand ---------- */
function freshState(name, avatar) {
  return { v: 1, name, avatar, time: 0, inv: { bombe: 1 }, totals: {}, objs: genObjects(), mines: {}, nextMine: 1, built: {},
    p: { x: START.x, y: START.y, scene: 'world', mine: 0, wx: START.x, wy: START.y }, done: 0, pumped: 0, hist: [0] };
}
let cloudWarned = false;
async function saveCloud(keepalive = false) {
  if (!S || !cred) return;
  try { await api('save', { name: cred.name, code: cred.code, save: S }, keepalive); cloudWarned = false; }
  catch (e) { if (!cloudWarned) { cloudWarned = true; toast('📡 Speichern ging nicht – prüfe das Internet', 'bad'); } }
}
async function api(path, body, keepalive = false) {
  if (!API) throw new Error('kein Server');
  const data = JSON.stringify(body);
  // keepalive-Anfragen dürfen max. 64 KB haben, sonst schlägt fetch sofort fehl
  const r = await fetch(API.replace(/\/$/, '') + '/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: data, keepalive: keepalive && data.length < 60000 });
  if (!r.ok) { const e = new Error('api ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

/* ---------- Welt-Abfragen ---------- */
const objAt = (x, y) => inMap(x, y) ? S.objs[idx(x, y)] : undefined;
const curMine = () => S.mines[S.p.mine];
function walkable(x, y) {
  if (S.p.scene === 'mine') { if (x < 0 || y < 0 || x >= MW || y >= MH) return false; const c = curMine().c[mi(x, y)]; return c === '.' || c === 'L'; }
  if (!inMap(x, y)) return false;
  const o = objAt(x, y);
  if (o) { if (o.k === 'mine' || o.k === 'sapling' || o.k === 'stump') return true; if (o.k === 'b') return !!BUILD[o.t].walk; return false; }
  return terrain[idx(x, y)] === T.GRASS;
}
// Darf man drüberspringen? (Felsen, Flüsse, Zäune, Wasser in der Mine …)
function low(x, y) {
  if (S.p.scene === 'mine') { if (x < 0 || y < 0 || x >= MW || y >= MH) return false; const c = curMine().c[mi(x, y)]; return c === 'o' || c === '.' || c === 'L'; }
  if (!inMap(x, y)) return false;
  const o = objAt(x, y);
  if (o) return ['rock', 'stump', 'sapling', 'mine'].includes(o.k) || (o.k === 'b' && ['zaun', 'garten', 'weg', 'bruecke'].includes(o.t));
  return terrain[idx(x, y)] === T.RIVER || terrain[idx(x, y)] === T.GRASS;
}
const inWater = () => S.p.scene === 'mine' && curMine().w[mi(S.p.x, S.p.y)];
function nearRiver(x, y, d) { for (let yy = y - d; yy <= y + d; yy++) for (let xx = x - d; xx <= x + d; xx++) if (inMap(xx, yy) && terrain[idx(xx, yy)] === T.RIVER) return true; return false; }
const facing = () => [S.p.x + P.dir[0], S.p.y + P.dir[1]];

/* ---------- Bewegen & Springen ---------- */
function startAnim(nx, ny, dur, jump) { P.fx = P.rx; P.fy = P.ry; P.tx = nx; P.ty = ny; P.t = 0; P.dur = dur; P.jump = jump; S.p.x = nx; S.p.y = ny; }
function tryMove(dx, dy) {
  P.dir = [dx, dy];
  const nx = S.p.x + dx, ny = S.p.y + dy;
  if (!walkable(nx, ny)) return;
  const wet = inWater();
  startAnim(nx, ny, wet ? 0.34 : 0.16, false);
  if (wet) { for (let k = 0; k < 3; k++) part({ t: 'circ', x: nx + .5, y: ny + .8, vx: rnd(-1, 1), vy: rnd(-2, -.5), g: 6, col: '#8fd3ff', s: .05, life: .5 }); }
}
function jump() {
  if (P.t < P.dur) return;
  const [fx, fy] = facing();
  if (S.p.scene === 'world') {
    const here = objAt(S.p.x, S.p.y), front = objAt(fx, fy);
    if (here && here.k === 'mine') return enterMine(here.id);
    if (front && front.k === 'mine') { P.dir = [fx - S.p.x, fy - S.p.y]; return enterMine(front.id); }
    if (front && front.k === 'b' && ROOM[front.t]) return enterHouse(idx(fx, fy));
  } else if (curMine().c[mi(S.p.x, S.p.y)] === 'L') return exitMine();
  const lx = S.p.x + P.dir[0] * 2, ly = S.p.y + P.dir[1] * 2;
  if ((walkable(fx, fy) || low(fx, fy)) && walkable(lx, ly)) { startAnim(lx, ly, 0.45, true); sfx('jump'); }
  else if (walkable(fx, fy)) { startAnim(fx, fy, 0.35, true); sfx('jump'); }
  else { startAnim(S.p.x, S.p.y, 0.3, true); sfx('jump'); }
}
function enterHouse(i) {
  const o = S.objs[i];
  if (o.room == null || !S.mines[o.room]) {
    const id = S.nextMine++, [rw, rh] = ROOM[o.t];
    S.mines[id] = Object.assign({ id, x: i % W, y: (i / W) | 0, room: true, name: BUILD[o.t].n, lastT: S.time }, genRoom(rw, rh));
    o.room = id;
  }
  enterMine(o.room);
}
function enterMine(id) {
  const m = S.mines[id];
  S.p.wx = m.x; S.p.wy = m.y; S.p.scene = 'mine'; S.p.mine = id;
  if (m.wet) { const n = Math.min(80, Math.floor((S.time - (m.lastT || S.time)) / WATER_DT)); for (let k = 0; k < n; k++) flood(m); }
  parts = []; resetP(2, 1); P.dir = [0, 1]; sfx('jump');
  toast(m.room ? `🏠 Willkommen in deinem ${esc(m.name)}! Drück B zum Einrichten 🛋️` : `⛏️ ${esc(m.name)}${m.wet ? ' – 💧 hier rinnt Wasser rein!' : ''}`);
}
function exitMine() {
  const m = curMine(); m.lastT = S.time;
  S.p.scene = 'world';
  const below = walkable(m.x, m.y + 1);
  resetP(m.x, below ? m.y + 1 : m.y); P.dir = [0, 1]; parts = []; sfx('jump');
  if (!m.room && !m.c.some(c => RAW[c] || BOOM[c])) toast('Diese Mine ist leer! Grab eine neue ⛏️');
}
function resetP(x, y) { S.p.x = x; S.p.y = y; Object.assign(P, { fx: x, fy: y, tx: x, ty: y, rx: x, ry: y, t: 0, dur: 0, jump: false, jh: 0 }); }

/* ---------- Hacke / Benutzen ---------- */
function act() {
  if (!S || P.t < P.dur) return;
  P.swing = 1;
  const [tx, ty] = facing();
  if (buildMode) return placeAt(tx, ty);
  if (S.p.scene === 'world') actWorld(tx, ty); else actMine(tx, ty);
}
function hitCount(i, need) { if (dig.i !== i) dig = { i, n: 0 }; dig.n++; if (dig.n >= need) { dig = { i: -1, n: 0 }; return true; } return false; }
function actWorld(x, y) {
  if (!inMap(x, y)) return;
  const i = idx(x, y), o = S.objs[i], cx = x + .5, cy = y + .5;
  const cow = cows.find(c => Math.round(c.x) === x && Math.round(c.y) === y);
  if (cow) { hearts(cx, cy - .5); sfx('moo'); floatText(cx, cy - .6, 'Muuuh! 🐄'); return; }
  if (o) {
    switch (o.k) {
      case 'tree':
        chips(cx, cy - .3, '#3f8f3a'); chips(cx, cy, '#a0642d', 3); sfx('chop'); shake = .15;
        if (hitCount(i, 3)) {
          S.objs[i] = { k: 'stump', t: S.time }; gain('holz', 2 + Math.floor(Math.random() * 2), cx, cy - .5);
          if (Math.random() < 0.05) { gain('bombe', 1, cx, cy - 1.2); toast('💣 Du hast eine Bombe gefunden! Drück Q, um eine Mine zu sprengen.', 'good'); }
        }
        return;
      case 'rock':
        chips(cx, cy, '#8e8e8e'); sfx('hit');
        if (hitCount(i, 3)) { delete S.objs[i]; gain('gestein', 2, cx, cy - .5); }
        return;
      case 'sapling': floatText(cx, cy - .5, 'Ich wachse noch! 🌱'); return;
      case 'stump': floatText(cx, cy - .5, 'Hier wächst bald ein Baum'); return;
      case 'mine': floatText(cx, cy - .5, 'Leertaste = reinspringen!'); return;
      case 'b':
        if (o.t === 'presse') return openPress(i);
        if (ROOM[o.t]) return enterHouse(i);
        hearts(cx, cy - .8); sfx('pop'); return;
    }
  }
  const t = terrain[i];
  if (t === T.MOUNT || t === T.SNOW) {
    chips(cx, cy, t === T.SNOW ? '#ffffff' : '#9b9590', 8); sfx('hit'); shake = .25;
    floatText(cx, cy - .4, '⛏️'.repeat(Math.min(dig.i === i ? dig.n + 1 : 1, 5)));
    if (hitCount(i, 5)) { const m = makeMine(x, y, false); confetti(cx, cy); fanfare(); showMineToast(m); }
  } else if (t === T.RIVER || t === T.LAKE) {
    for (let k = 0; k < 8; k++) part({ t: 'circ', x: cx, y: cy, vx: rnd(-2, 2), vy: rnd(-4, -1), g: 10, col: '#8fd3ff', s: .06, life: .6 }); sfx('splash');
  } else if (t === T.OUT) {
    toast('Das ist Ausland – hier wird nicht gegraben 😉');
  } else {
    chips(cx, cy, '#8a5a32', 4); sfx('hit');
    if (hitCount(i, 3)) { const m = makeMine(x, y, false, true); chips(cx, cy, '#5a3d2a', 10); floatText(cx, cy - .5, 'Ein Loch! Leertaste = reinhüpfen 🕳️'); toast(`🕳️ ${esc(m.name)} gegraben – hüpf rein, bevor es zuwächst!`); }
  }
}
function actMine(x, y) {
  const m = curMine(), j = mi(x, y), c = m.c[j], cx = x + .5, cy = y + .5;
  if (c === 'P') return pump(m);
  if (DECO[c]) { hearts(cx, cy - .6); sfx('pop'); return; }
  if (inWater()) { floatText(S.p.x + .5, S.p.y, 'Zu nass! 💦'); toast('💦 Zu nass zum Hacken! Geh zur Pumpe ⛽ und drück E.'); return; }
  if (RAW[c] || BOOM[c]) {
    m.hp[j]--; chips(cx, cy, ITEM[c].c, 6); chips(cx, cy, '#6e4c33', 3); sfx('hit'); shake = .1;
    if (m.hp[j] <= 0) mineCell(m, j, true);
  } else if (c === 'o') floatText(cx, cy - .4, 'Spring drüber! 🦘');
  else if (c === '#' || c === 'S') { sfx('bonk'); floatText(cx, cy, 'Bonk! Zu hart'); shake = .2; }
}
function mineCell(m, j, show) {
  const c = m.c[j], x = j % MW + .5, y = ((j / MW) | 0) + .5;
  m.c[j] = '.'; m.hp[j] = 0; revealAround(m, j);
  if (c === 'bombe') { gain('bombe', 1, show ? x : undefined, y); if (show) toast('💣 Eine Bombe! Mit Q kannst du sie zünden.', 'good'); }
  else if (c === 'superbombe') { S.infBomb = true; barKey = ''; renderBar(); confetti(x, y, 30); sfx('coin'); toast('♾️ BOMBEN-BONUS! Ab jetzt hast du unendlich viele Bomben 💣', 'good'); }
  else if (RAW[c]) { gain(c, 1, show ? x : undefined, y); if (show && GEMS.includes(c)) confetti(x, y, 15); }
}
function pump(m) {
  const got = drain(m);
  if (!got.length) { floatText(4.5, 1, 'Alles trocken! 👍'); return; }
  for (const i of got) { const x = i % MW + .5, y = ((i / MW) | 0) + .5; part({ t: 'circ', x, y, vx: (4.5 - x) * 1.5, vy: (1.5 - y) * 1.5, col: '#4cc9f0', s: .12, life: .66 }); }
  S.pumped++; sfx('slurp'); floatText(4.5, .8, `-${got.length} 💧`, null, '#1d6fb8');
}
function makeMine(x, y, bomb, hole = false) {
  const id = S.nextMine++, r = rng(x * 7919 + y * 104729 + id * 31 + (bomb ? 999 : 0));
  const reg = region[idx(x, y)], mix = mineMix(reg, bomb, r), wet = !hole && nearRiver(x, y, 4);
  const name = hole ? N1[Math.floor(r() * N1.length)] + 'loch' : N1[Math.floor(r() * N1.length)] + N2[Math.floor(r() * N2.length)];
  const m = Object.assign({ id, x, y, reg, bomb, wet, mix, name, lastT: S.time }, hole ? { hole, born: S.time } : {}, hole ? genHole(mix, r) : genMine(mix, wet, r, bomb));
  S.mines[id] = m; S.objs[idx(x, y)] = { k: 'mine', id };
  return m;
}
function showMineToast(m) {
  const top = Object.entries(m.mix).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, p]) => `${ico(id)}${p}%`).join(' ');
  toast(`🎉 Neue Mine <b>${esc(m.name)}</b> (${REG[m.reg]})${m.wet ? ' 💧 nass!' : ''}<br>${top}`, 'good');
}

/* ---------- Bomben & Feuerwerk ---------- */
function placeBomb() {
  if (!S.infBomb && (S.inv.bombe || 0) < 1) return toast('Du hast keine Bombe 💣 – such in Bäumen und Minen!');
  const [x, y] = facing();
  if (S.p.scene === 'world') {
    const i = idx(x, y);
    if (!inMap(x, y) || !inside[i] || S.objs[i] || ![T.GRASS, T.MOUNT, T.SNOW].includes(terrain[i])) return toast('Hier geht das nicht – such freies Gras oder einen Berg');
    bombs.push({ scene: 'world', x, y, t: 2 });
  } else {
 if (inRoom()) return toast('Keine Bomben im Haus! 🏠');
    const c = curMine().c[mi(x, y)];
    if (c === '#' || c === 'S' || c === 'L' || c === 'P') return toast('Die Bombe braucht Platz vor dir');
    bombs.push({ scene: S.p.mine, x, y, t: 1.6 });
  }
  if (!S.infBomb) S.inv.bombe--; changed.add('bombe'); renderBar(); sfx('pop');
}
function explode(b) {
  const here = b.scene === 'world' ? S.p.scene === 'world' : S.p.scene === 'mine' && S.p.mine === b.scene;
  if (here) {
    shake = 1; sfx('boom');
    part({ t: 'ring', x: b.x + .5, y: b.y + .5, r: 3, col: '#ff9f1c', life: .5 });
    for (let k = 0; k < 30; k++) part({ t: 'circ', x: b.x + .5, y: b.y + .5, vx: rnd(-5, 5), vy: rnd(-5, 5), col: ['#ffd23f', '#ff7b00', '#555'][k % 3], s: rnd(.1, .25), life: rnd(.4, .9) });
  }
  if (b.scene === 'world') {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = b.x + dx, y = b.y + dy, o = objAt(x, y), i = idx(x, y);
      if (!o) continue;
      if (o.k === 'tree') { S.objs[i] = { k: 'stump', t: S.time }; gain('holz', 2, x + .5, y); }
      if (o.k === 'rock') { delete S.objs[i]; gain('gestein', 2, x + .5, y); }
    }
    const i = idx(b.x, b.y);
    if (!S.objs[i] && [T.GRASS, T.MOUNT, T.SNOW].includes(terrain[i])) { const m = makeMine(b.x, b.y, true); confetti(b.x + .5, b.y + .5); showMineToast(m); }
  } else {
    const m = S.mines[b.scene];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = b.x + dx, y = b.y + dy; if (x <= 0 || y <= 0 || x >= MW - 1 || y >= MH - 1) continue;
      const j = mi(x, y), c = m.c[j];
      if (RAW[c] || BOOM[c]) mineCell(m, j, here); else if (c === 'o') { m.c[j] = '.'; revealAround(m, j); }
    }
  }
}
function fireworks() {
  if ((S.inv.feuerwerk || 0) < 1) return toast('Kein Feuerwerk 🎆 – presse welches aus Pyrit, Salz und Graphit!');
  S.inv.feuerwerk--; changed.add('feuerwerk'); renderBar();
  for (let k = 0; k < 5; k++) setTimeout(() => rocket(S.p.x + .5 + rnd(-3, 3), S.p.y + .5), k * 250);
  sfx('jump');
}

/* ---------- Presse ---------- */
function openPress(i) {
  curPress = i; pressQ = '';
  openModal('press', () => `<h2>🏭 Presse</h2><p class="sub">Leg Rohstoffe rein – die Presse quetscht neue Sachen daraus!</p><input id="pq" class="pq" placeholder="🔎 Was willst du pressen? (Enter = pressen)" autocomplete="off" value="${pressQ}"><div class="recipes">${pressList()}</div>`);
  setTimeout(() => { const q = $('#pq'); if (q) q.focus(); }); // ponytail: nach dem E-Tastendruck fokussieren, sonst landet das "e" im Feld
}
const pressHits = () => Object.entries(PROD).filter(([id, p]) => (p.n + ' ' + id).toLowerCase().includes(pressQ.toLowerCase().trim()));
const pressList = () => pressHits().map(([id, p]) => { const ok = canAfford(p.in); return `<div class="rec ${ok ? '' : 'no'}">${costHTML(p.in)}<span class="arrow">➜</span><span class="out">${ico(id)}<b>${p.out}× ${p.n}</b></span><button class="btn" data-press="${id}" ${ok ? '' : 'disabled'}>Pressen!</button><button class="btn y" data-press5="${id}" ${ok ? '' : 'disabled'}>5×</button></div>`; }).join('') || '<p class="sub">Gibt es nicht 🤷</p>';
function doPress(id, times) {
  const p = PROD[id], x = curPress % W + .5, y = Math.floor(curPress / W);
  let n = 0;
  while (n < times && canAfford(p.in)) { spend(p.in); n++; }
  if (!n) return;
  pressAnim[curPress] = 0.9; sfx('bonk'); setTimeout(() => sfx('coin'), 350);
  gain(id, p.out * n, x, y - .5);
  for (let k = 0; k < 6; k++) part({ t: 'circ', x: x + rnd(-.4, .4), y: y, vx: rnd(-.5, .5), vy: rnd(-1.5, -.5), col: 'rgba(255,255,255,.8)', s: .15, life: 1, grow: 1 });
  const r = $('.recipes'); if (r) r.innerHTML = pressList(); // nur Liste neu, Suchfeld behält Fokus
}

/* ---------- Bauen ---------- */
function openBuild() {
  const ups = inRoom() ? [] : [...new Set(Object.values(S.objs).filter(o => o.k === 'b').map(o => o.t))];
  const card = ([id, b]) => { const ok = canAfford(b.cost) || (!b.blk && ups.some(t => t !== id && canAfford(upCost(t, id)))); return `<div class="bld ${ok ? 'ok' : 'no'}" data-build="${ok ? id : ''}">${b.blk ? `<span class="e"><i class="blk" style="background:${b.blk}"></i></span>` : `<span class="e">${b.e || b.ic}</span>`}<b>${b.n}</b>${b.walk && b.blk ? ' <small>(begehbar)</small>' : ''}<br>${costHTML(b.cost)}</div>`; };
  if (inRoom()) return openModal('build', () => `<h2>🛋️ Einrichten</h2><p class="sub">Wähle ein Möbelstück und klicke auf einen Platz im Raum.</p><div class="builds">` +
    Object.entries(DECO).map(([id, d]) => { const ok = canAfford(d.cost); return `<div class="bld ${ok ? 'ok' : 'no'}" data-build="${ok ? id : ''}"><span class="e">${d.e || ico(id)}</span><b>${d.n}</b><br>${costHTML(d.cost)}</div>`; }).join('') +
    `<div class="bld ok" data-build="abriss"><span class="e">🧹</span><b>Wegräumen</b><br><small>Du bekommst alles zurück</small></div></div>`);
  if (S.p.scene !== 'world') return toast('Bauen kannst du nur draussen ☀️');
  const all = Object.entries(BUILD);
  openModal('build', () => `<h2>🏗️ Bauen</h2><p class="sub">Wähle etwas aus und klicke dann auf einen Platz im Land (oder drück E vor einem Feld). Klick auf ein Gebäude, das schon steht = ausbauen ⬆️ (du zahlst nur die Differenz).</p><div class="builds">` +
    all.filter(([, b]) => !b.blk).map(card).join('') +
    `<div class="bld ok" data-build="abriss"><span class="e">🧹</span><b>Abreissen</b><br><small>Du bekommst alles zurück</small></div></div>` +
    `<h2>🧱 Selbst-Bau</h2><p class="sub">Bau dein eigenes Haus Block für Block! Maus gedrückt halten und ziehen = viele Blöcke auf einmal. Türen, Böden und Teppiche kann man betreten.</p><div class="builds">` +
    all.filter(([, b]) => b.blk).map(card).join('') + '</div>');
}
// Ausbauen: ein Gebäude auf ein bestehendes setzen – man zahlt nur, was fürs neue noch fehlt, der Rest kommt zurück
const upCost = (from, to) => { const c = {}, f = BUILD[from].cost, t = BUILD[to].cost; for (const id in t) if (t[id] > (f[id] || 0)) c[id] = t[id] - (f[id] || 0); return c; };
function canUpgrade(type, x, y) {
  if (inRoom() || !inMap(x, y)) return false;
  const o = S.objs[idx(x, y)], b = BUILD[type], a = o && o.k === 'b' && BUILD[o.t];
  if (!a || o.t === type || type === 'baum' || b.blk || a.blk || b.on || a.on) return false;
  if (!b.walk && x === S.p.x && y === S.p.y) return false;
  return o.t !== 'presse' || Object.values(S.objs).filter(q => q.k === 'b' && q.t === 'presse').length > 1;
}
function upgradeAt(x, y) {
  const i = idx(x, y), o = S.objs[i], from = o.t, to = buildMode, fc = BUILD[from].cost, tc = BUILD[to].cost;
  spend(upCost(from, to));
  for (const id in fc) if (fc[id] > (tc[id] || 0)) gain(id, fc[id] - (tc[id] || 0));
  const m = o.room != null && S.mines[o.room];
  if (m) {
    const r = ROOM[to] && genRoom(...ROOM[to]);
    m.c.forEach((c, j) => { if (!DECO[c]) return; if (r && r.c[j] === '.') r.c[j] = c; else for (const id in DECO[c].cost) gain(id, DECO[c].cost[id]); }); // Möbel ziehen mit, was nicht passt, kommt zurück
    if (r) Object.assign(m, r, { name: BUILD[to].n }); else { delete S.mines[o.room]; delete o.room; }
  }
  buildAnim(to, upCost(from, to), true);
  o.t = to; S.built[from] = Math.max(0, (S.built[from] || 0) - 1); S.built[to] = (S.built[to] || 0) + 1;
  confetti(x + .5, y + .5, 40); sfx('build'); shake = .25;
  toast(`⬆️ ${BUILD[from].n} ausgebaut zu ${BUILD[to].n}!`);
  buildMode = null;
}
function canPlace(type, x, y) {
  if (inRoom()) return x >= 0 && y >= 0 && x < MW && y < MH && curMine().c[mi(x, y)] === '.' && !(x === S.p.x && y === S.p.y);
  if (!inMap(x, y)) return false;
  const i = idx(x, y), t = terrain[i], b = BUILD[type];
  if (!inside[i] || (S.objs[i] && S.objs[i].k !== 'stump')) return false; // Baumstumpf darf überbaut werden
  if (!b.walk && x === S.p.x && y === S.p.y) return false;
  if (b.on === 'water') return t === T.RIVER || t === T.LAKE;
  if (b.on === 'land') return t === T.GRASS || t === T.MOUNT || t === T.SNOW;
  return t === T.GRASS;
}
function placeRoom(x, y) {
  const m = curMine(), j = x >= 0 && y >= 0 && x < MW && y < MH ? mi(x, y) : -1, c = j < 0 ? '' : m.c[j];
  if (buildMode === 'abriss') {
    if (!DECO[c]) return toast('Hier steht kein Möbelstück');
    m.c[j] = '.'; for (const id in DECO[c].cost) gain(id, DECO[c].cost[id]);
    chips(x + .5, y + .5, '#c8904a', 12); sfx('bonk'); return;
  }
  const d = DECO[buildMode];
  if (!canAfford(d.cost)) { toast('Dafür hast du nicht genug 😕'); buildMode = null; return; }
  if (!canPlace(buildMode, x, y)) { sfx('bonk'); return toast('Da ist kein freier Platz'); }
  spend(d.cost); m.c[j] = buildMode; buildAnim(buildMode, d.cost);
  confetti(x + .5, y + .5, 20); sfx('build');
  if (!canAfford(d.cost)) buildMode = null;
}
function placeAt(x, y) {
  if (inRoom()) return placeRoom(x, y);
  if (!inMap(x, y)) return;
  const i = idx(x, y);
  if (buildMode === 'abriss') {
    const o = S.objs[i];
    if (!o || (o.k !== 'b' && o.k !== 'sapling')) return toast('Hier ist nichts zum Abreissen');
    if (o.k === 'sapling') { delete S.objs[i]; gain('holz', 1, x + .5, y); return; }
    if (o.t === 'presse' && Object.values(S.objs).filter(q => q.k === 'b' && q.t === 'presse').length <= 1) return toast('Die letzte Presse bleibt stehen! 🏭');
    if (o.room != null && S.mines[o.room]) { for (const c of S.mines[o.room].c) if (DECO[c]) for (const id in DECO[c].cost) gain(id, DECO[c].cost[id]); delete S.mines[o.room]; }
    delete S.objs[i]; S.built[o.t] = Math.max(0, (S.built[o.t] || 0) - 1);
    for (const id in BUILD[o.t].cost) gain(id, BUILD[o.t].cost[id]);
    chips(x + .5, y + .5, '#c8904a', 12); sfx('bonk'); return;
  }
  if (canUpgrade(buildMode, x, y)) {
    if (!canAfford(upCost(S.objs[i].t, buildMode))) { sfx('bonk'); return toast('Für den Ausbau hast du nicht genug 😕'); }
    return upgradeAt(x, y);
  }
  const b = BUILD[buildMode];
  if (!canAfford(b.cost)) { toast('Dafür hast du nicht genug 😕'); buildMode = null; return; }
  if (!canPlace(buildMode, x, y)) { sfx('bonk'); return toast(b.on === 'water' ? 'Die Brücke muss aufs Wasser 🌊' : 'Da geht das nicht – such freies Gras in der Schweiz'); }
  spend(b.cost);
  S.objs[i] = buildMode === 'baum' ? { k: 'sapling', t: S.time } : { k: 'b', t: buildMode };
  S.built[buildMode] = (S.built[buildMode] || 0) + 1;
  if (!b.blk) buildAnim(buildMode, b.cost); // ponytail: Selbst-Bau-Blöcke ohne Dialog, sonst nervt Ziehen
  confetti(x + .5, y + .5, 30); sfx('build'); shake = .2;
  if (!canAfford(b.cost)) buildMode = null;
}

/* ---------- Bau-Animation (Dialog, Schritt für Schritt) ---------- */
// Wandmaterial nach Baukosten: erstes vorhandenes gewinnt
const WALL = [['steinblock', '#a9a9a6', 'stone'], ['ziegel', '#c0553a', 'brick'], ['bretter', '#c8904a', 'plank'], ['eisen', '#8d99ae', 'steel']];
const ROOF = { ziegel: '#b8322a', bretter: '#7a4b2a', eisen: '#5f6f86', steinblock: '#5d6470' };
const BIGB = ['brunnen', 'presse'];
let banim = null;
function buildAnim(type, cost, up) {
  const b = bdef(type), big = !!ROOM[type] || BIGB.includes(type), ids = Object.keys(cost);
  const total = ids.reduce((a, id) => a + cost[id], 0), wall = WALL.find(w => cost[w[0]]) || WALL[2];
  const extras = ids.filter(id => !WALL.some(w => w[0] === id) && id !== 'glas' && id !== 'schrauben');
  const steps = big ? [
    ['📐', 'Vermessen', 'Pflöcke einschlagen, Schnur spannen'], ['🚜', 'Baugrube ausheben', 'Der Bagger gräbt das Loch'],
    ['🪣', 'Fundament giessen', 'Beton fliesst in die Grube'], ['🚚', 'Material anliefern', 'Der Lastwagen bringt alles'],
    ['🧱', 'Mauern hochziehen', 'Reihe für Reihe – mit Gerüst und Kran'], ['🪚', 'Dachstuhl & Dach', 'Erst Balken, dann Ziegel'],
    ...(cost.glas ? [['🪟', 'Fenster & Türe', 'Glas einsetzen, Türe einhängen']] : []),
    ...(extras.length ? [['✨', 'Einrichten', 'Die letzten Teile kommen rein']] : []),
    ['🎉', up ? 'Ausgebaut!' : 'Fertig!', 'Gerüst weg – Band durchschneiden!']]
    : [['📦', 'Material holen', 'Alles auf die Werkbank'], ['📏', 'Messen & Anzeichnen', 'Zweimal messen, einmal sägen'],
      ['🪚', 'Zuschneiden', 'Säge, Feile, Bohrer'], ['🔨', 'Zusammenbauen', 'Teil für Teil, Schraube für Schraube'],
      ['🧽', 'Feinschliff', 'Schleifen und polieren'], ['🎉', 'Fertig!', '']];
  const icon = b.e || b.ic ? emo(b.e || b.ic) : itemIcon(type);
  banim = { type, b, big, cost, ids, total, wall, extras, steps, icon, t: 0, dur: big ? 1.5 : 1.1, last: performance.now(), dust: [] };
  openModal('anim', () => `<h2>${up ? '⬆️' : '🏗️'} ${b.n} wird ${up ? 'ausgebaut' : 'gebaut'}</h2><canvas id="bcv" style="width:100%;aspect-ratio:9/5;border-radius:16px;display:block"></canvas><div id="bsteps" class="bsteps"></div><p style="text-align:right;margin:8px 0 0"><button class="btn y" data-skip>⏩ Überspringen</button></p>`);
  requestAnimationFrame(banimLoop);
}
function banimLoop(now) {
  const a = banim; if (!a || modalKind !== 'anim') return (banim = null);
  const dt = Math.min(.05, (now - a.last) / 1000); a.t += dt; a.last = now;
  const n = a.steps.length, si = Math.min(n - 1, Math.floor(a.t / a.dur)), k = Math.min(1, a.t / a.dur - si);
  if (si !== a.si) { sfx(si === n - 1 ? 'build' : 'coin'); if (si === n - 1) for (let q = 0; q < 90; q++) a.dust.push({ x: 360 + rnd(-40, 40), y: 120, vx: rnd(-220, 220), vy: rnd(-320, -60), g: 400, c: ['#e63946', '#ffd23f', '#52c45a', '#4cc9f0', '#f72585'][q % 5], l: rnd(1.5, 2.5), r: rnd(0, 6), conf: 1 }); }
  if (si !== a.si || !$('#bsteps').innerHTML) { a.si = si;
    $('#bsteps').innerHTML = a.steps.map((s, i) => `<span class="${i < si ? 'ok' : i === si ? 'on' : ''}">${i < si ? '✅' : s[0]} ${s[1]}</span>`).join('') + `<div class="bnow"><b>Schritt ${si + 1}/${n}:</b> ${a.steps[si][1]}${a.steps[si][2] ? ' – ' + a.steps[si][2] : ''}</div>`; }
  const cv = $('#bcv'); if (!cv) return (banim = null);
  const r = pixelRatio(); if (cv.width !== 720 * r) { cv.width = 720 * r; cv.height = 400 * r; }
  const g = cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0);
  (a.big ? drawSite : drawBench)(g, a, si, k, a.t);
  for (const d of a.dust) { d.l -= dt; d.vy += d.g * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.r += 6 * dt; g.globalAlpha = Math.max(0, Math.min(1, d.l)); g.fillStyle = d.c; if (d.conf) { g.save(); g.translate(d.x, d.y); g.rotate(d.r); g.fillRect(-5, -2.5, 10, 5); g.restore(); } else { g.beginPath(); g.arc(d.x, d.y, d.s, 0, 7); g.fill(); } }
  g.globalAlpha = 1; a.dust = a.dust.filter(d => d.l > 0 && d.y < 420);
  if (a.t > n * a.dur + 1.4) return closeModal();
  requestAnimationFrame(banimLoop);
}
const ease = k => k * k * (3 - 2 * k);
function sky(g, night) {
  const sg = g.createLinearGradient(0, 0, 0, 300); sg.addColorStop(0, '#8ecdf7'); sg.addColorStop(1, '#dff1ff'); g.fillStyle = sg; g.fillRect(0, 0, 720, 400);
  g.fillStyle = '#fff3b0'; g.beginPath(); g.arc(620, 60, 28, 0, 7); g.fill();
  g.fillStyle = '#9fb3c8'; g.beginPath(); g.moveTo(0, 240); [[80, 150], [150, 210], [230, 120], [330, 220], [420, 140], [520, 215], [610, 130], [720, 200], [720, 300], [0, 300]].forEach(p => g.lineTo(...p)); g.fill();
  g.fillStyle = '#fff'; for (const [x, y] of [[80, 150], [230, 120], [420, 140], [610, 130]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x - 22, y + 24); g.lineTo(x - 6, y + 18); g.lineTo(x + 8, y + 26); g.lineTo(x + 22, y + 22); g.fill(); }
}
// Bauarbeiter mit Hammer: hämmert im Takt
function worker(g, x, y, t, s = 1, tool = '🔨') {
  g.save(); g.translate(x, y); g.scale(s, s);
  g.fillStyle = '#3a5a8c'; g.fillRect(-7, -16, 5, 16); g.fillRect(2, -16, 5, 16);
  g.fillStyle = '#ff8c1a'; rrg(g, -10, -36, 20, 22, 5); g.fill(); g.fillStyle = '#d6ff3a'; g.fillRect(-10, -28, 20, 3);
  g.fillStyle = '#f2c79a'; g.beginPath(); g.arc(0, -44, 9, 0, 7); g.fill();
  g.fillStyle = '#2b2d42'; g.fillRect(2, -46, 2, 3);
  g.fillStyle = '#ffc61a'; g.beginPath(); g.ellipse(0, -50, 11, 7, 0, Math.PI, 0); g.fill(); g.fillRect(-12, -51, 24, 3);
  const sw = Math.sin(t * 12) * .7 - .3; g.save(); g.translate(8, -32); g.rotate(sw);
  g.strokeStyle = '#ff8c1a'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, 0); g.lineTo(10, 6); g.stroke();
  g.font = `20px ${EF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(tool, 16, 2); g.restore();
  g.restore();
}
function rrg(g, x, y, w, h, rad) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, rad); else g.rect(x, y, w, h); }
function puff(a, x, y, c, n = 1) { for (let q = 0; q < n; q++) a.dust.push({ x, y, vx: rnd(-40, 40), vy: rnd(-60, -10), g: 60, c, l: rnd(.4, .9), s: rnd(2, 5) }); }
function wallPattern(g, kind, col, x0, y0, w, h) {
  g.fillStyle = col; g.fillRect(x0, y0, w, h); g.strokeStyle = shade(col, -.35); g.lineWidth = 1.2;
  if (kind === 'brick' || kind === 'stone') {
    const bw = kind === 'brick' ? 22 : 34, bh = kind === 'brick' ? 10 : 16;
    for (let y = y0 + h, row = 0; y > y0; y -= bh, row++) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke();
      for (let x = x0 + (row % 2 ? bw / 2 : 0); x < x0 + w; x += bw) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, Math.max(y0, y - bh)); g.stroke(); }
      if (kind === 'stone') { g.fillStyle = 'rgba(255,255,255,.12)'; for (let x = x0 + (row % 2 ? bw / 2 : 0) + 4; x < x0 + w - 8; x += bw) g.fillRect(x, y - bh + 3, 8, 3); } }
  } else if (kind === 'plank') {
    for (let y = y0 + h; y > y0; y -= 12) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke(); g.strokeStyle = shade(col, -.15); g.beginPath(); g.moveTo(x0 + (y * 7) % 40, y - 6); g.lineTo(x0 + (y * 7) % 40 + 30, y - 5); g.stroke(); g.strokeStyle = shade(col, -.35); }
  } else { for (let x = x0; x <= x0 + w; x += 30) { g.fillStyle = '#4a5568'; g.fillRect(x - 2, y0, 4, h); } for (let y = y0 + h; y > y0; y -= 30) g.fillRect(x0, y - 2, w, 4); }
}
function drawSite(g, a, si, k, t) {
  const at = name => { const i = a.steps.findIndex(s => s[1] === name); return i < 0 ? (si >= a.steps.length - 1 ? 1 : 0) : si > i ? 1 : si < i ? 0 : k; };
  const GY = 300, hw = clamp(150 + a.total * 4, 170, 330), hh = clamp(90 + a.total * 2.2, 100, 165), x0 = 360 - hw / 2, x1 = 360 + hw / 2, top = GY - hh;
  const done = si === a.steps.length - 1 ? k : 0;
  sky(g);
  g.fillStyle = '#7cc35e'; g.fillRect(0, GY, 720, 100); g.fillStyle = '#6aae4f'; for (let x = 0; x < 720; x += 14) g.fillRect(x, GY + 4 + (x * 13) % 30, 3, 6);
  // 1 Vermessen
  const pv = at('Vermessen');
  if (pv > 0 && done < 1) { g.globalAlpha = 1 - done; const pegs = [x0, x1, x0 + 20, x1 - 20];
    pegs.forEach((x, i) => { if (pv * 4 > i) { g.fillStyle = '#c8904a'; g.fillRect(x - 2, GY - 14 + (i > 1 ? 8 : 0), 4, 18); g.fillStyle = '#e63946'; g.fillRect(x - 3, GY - 16 + (i > 1 ? 8 : 0), 6, 4); } });
    g.strokeStyle = '#fff'; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, GY - 12); g.lineTo(x0 + (x1 - x0) * ease(pv), GY - 12); g.stroke(); g.globalAlpha = 1; }
  if (si === 0) { g.strokeStyle = '#555'; g.lineWidth = 2; const tx = x0 - 70; g.beginPath(); g.moveTo(tx, GY - 30); g.lineTo(tx - 12, GY); g.moveTo(tx, GY - 30); g.lineTo(tx + 12, GY); g.moveTo(tx, GY - 30); g.lineTo(tx, GY); g.stroke(); g.fillStyle = '#ffcc33'; g.fillRect(tx - 9, GY - 42, 18, 12); g.fillStyle = '#4cc9f0'; g.fillRect(tx + 6, GY - 39, 6, 6); worker(g, tx - 26, GY, t * .2, 1, '📏'); g.fillStyle = '#e63946'; g.beginPath(); g.arc(x1, GY - 30 - Math.abs(Math.sin(t * 3)) * 4, 4, 0, 7); g.fill(); }
  // 2 Baugrube + 3 Fundament
  const pd = at('Baugrube ausheben'), pf = at('Fundament giessen'), depth = 34;
  if (pd > 0) { g.fillStyle = '#6b4a2b'; g.fillRect(x0, GY, hw, depth * pd); g.fillStyle = '#8a6239'; g.beginPath(); g.moveTo(x1 + 30, GY); g.quadraticCurveTo(x1 + 70, GY - 50 * pd * (1 - done), x1 + 110, GY); g.fill(); }
  if (si === 1) { const ex = x1 + 140, sw = Math.sin(t * 3); g.fillStyle = '#333'; rrg(g, ex - 40, GY - 18, 80, 18, 9); g.fill(); g.fillStyle = '#ffb703'; g.fillRect(ex - 34, GY - 44, 60, 26); g.fillStyle = '#bde0fe'; g.fillRect(ex - 26, GY - 70, 26, 26); g.strokeStyle = '#ffb703'; g.lineWidth = 7; g.lineCap = 'round';
    const jx = ex - 70 - sw * 15, jy = GY - 90 + sw * 10, bx = x1 - 30 - sw * 30, by = GY + depth * pd * .7 - Math.max(0, sw) * 40; g.beginPath(); g.moveTo(ex - 30, GY - 40); g.lineTo(jx, jy); g.lineTo(bx, by); g.stroke(); g.fillStyle = '#555'; g.beginPath(); g.moveTo(bx - 12, by); g.lineTo(bx + 12, by); g.lineTo(bx + 6, by + 14); g.lineTo(bx - 10, by + 12); g.fill(); if (Math.random() < .3) puff(a, bx, by, '#8a6239', 2); }
  if (pf > 0) { g.fillStyle = '#b9b9b4'; g.fillRect(x0, GY + depth * (1 - pf), hw, depth * pf); g.fillStyle = '#d0d0cb'; g.fillRect(x0 - 6, GY - 6 * pf, hw + 12, 6 * pf); }
  if (si === 2) { const mx = x1 + 120; g.fillStyle = '#e63946'; rrg(g, mx - 60, GY - 50, 40, 34, 6); g.fill(); g.fillStyle = '#333'; for (const wx of [mx - 45, mx, mx + 35]) { g.beginPath(); g.arc(wx, GY - 8, 10, 0, 7); g.fill(); }
    g.save(); g.translate(mx + 10, GY - 44); g.rotate(-.25); g.fillStyle = '#eee'; g.beginPath(); g.ellipse(0, 0, 38, 22, 0, 0, 7); g.fill(); g.strokeStyle = '#e63946'; g.lineWidth = 4; for (let q = 0; q < 4; q++) { const ph = (t * 3 + q * 1.6) % 6.3 - 3.1; g.beginPath(); g.moveTo(ph * 11, -20); g.lineTo(ph * 11 + 10, 20); g.stroke(); } g.restore();
    g.strokeStyle = '#888'; g.lineWidth = 6; g.beginPath(); g.moveTo(mx - 28, GY - 50); g.lineTo(x1 - 10, GY - 10); g.stroke(); g.fillStyle = '#aaa'; for (let q = 0; q < 3; q++) { g.beginPath(); g.arc(x1 - 12, GY - 6 + ((t * 80 + q * 9) % 26), 3, 0, 7); g.fill(); } }
  // Kran + Gerüst (Mauern bis Einrichten)
  const pw = at('Mauern hochziehen'), pr = at('Dachstuhl & Dach'), site = pw > 0 ? 1 - done : 0;
  const wallH = hh * ease(pw), rh = hh * .5, apex = top - rh;
  if (site > 0) { g.globalAlpha = site; const cx = x1 + 80; g.strokeStyle = '#ffb703'; g.lineWidth = 3; g.beginPath(); for (let y = GY; y > apex - 60; y -= 18) { g.moveTo(cx - 8, y); g.lineTo(cx + 8, y - 18); g.moveTo(cx + 8, y); g.lineTo(cx - 8, y - 18); } g.stroke(); g.fillStyle = '#ffb703'; g.fillRect(cx - 9, apex - 60, 4, GY - apex + 60); g.fillRect(cx + 5, apex - 60, 4, GY - apex + 60);
    g.fillRect(x0 - 40, apex - 66, cx - x0 + 90, 8); g.fillStyle = '#555'; g.fillRect(cx + 30, apex - 64, 24, 18);
    const hx = x0 + hw * (.5 + .45 * Math.sin(t * .9)), hy = apex - 20 + Math.sin(t * 1.7) * 14; g.strokeStyle = '#333'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, apex - 58); g.lineTo(hx, hy); g.stroke();
    if (si < a.steps.length - 1 && a.ids.length) g.drawImage(itemIcon(a.ids[Math.floor(t / 2) % a.ids.length]), hx - 13, hy, 26, 26); g.globalAlpha = 1; }
  // 4 Material anliefern
  const pm = at('Material anliefern'), use = Math.max(pw, pr * .5 + .5 * (pr > 0));
  if (si === 3) { const tx = -160 + ease(Math.min(1, k * 2)) * 260; g.fillStyle = '#2a9d8f'; rrg(g, tx, GY - 56, 110, 40, 6); g.fill(); g.fillStyle = '#e9c46a'; rrg(g, tx + 110, GY - 50, 40, 34, 6); g.fill(); g.fillStyle = '#bde0fe'; g.fillRect(tx + 122, GY - 46, 20, 14); g.fillStyle = '#333'; for (const wx of [tx + 20, tx + 80, tx + 130]) { g.beginPath(); g.arc(wx, GY - 12, 11, 0, 7); g.fill(); } if (k < .5) puff(a, tx - 4, GY - 10, 'rgba(120,120,120,.6)'); }
  if (pm > 0 && use < 1) { a.ids.forEach((id, i) => { const kk = clamp(pm * a.ids.length - i, 0, 1), px = 30 + (i % 4) * 40, py = GY + 30 + Math.floor(i / 4) * 34 - (1 - ease(kk)) * 60, left = Math.ceil(a.cost[id] * (1 - use));
      if (kk <= 0 || left <= 0) return; g.drawImage(itemIcon(id), px, py - 28, 30, 30); g.font = '700 12px Fredoka,sans-serif'; g.fillStyle = '#2b2d42'; g.textAlign = 'center'; g.fillText('×' + left, px + 15, py + 12); }); }
  // 5 Mauern
  if (pw > 0) { g.save(); g.beginPath(); g.rect(x0, GY - wallH, hw, wallH); g.clip(); wallPattern(g, a.wall[2], a.wall[1], x0, top, hw, hh); g.restore();
    if (pw < 1) { const ry = GY - wallH; g.fillStyle = a.wall[1]; const bx = x0 + ((t * 120) % hw); g.fillRect(bx, ry - 10, 20, 10); if (Math.random() < .2) puff(a, bx + 10, ry, '#ddd'); }
    if (site > 0) { g.globalAlpha = site; g.strokeStyle = '#8d6e4a'; g.lineWidth = 3; const sh = Math.min(hh + 20, wallH + 30); for (const sx of [x0 - 16, x1 + 16]) { g.beginPath(); g.moveTo(sx, GY); g.lineTo(sx, GY - sh); g.stroke(); }
      for (let y = GY - 30; y > GY - sh; y -= 32) { g.fillStyle = '#c8904a'; g.fillRect(x0 - 22, y, 16, 4); g.fillRect(x1 + 6, y, 16, 4); g.strokeStyle = 'rgba(141,110,74,.6)'; g.beginPath(); g.moveTo(x0 - 16, y); g.lineTo(x0 - 16 + 0, y + 30); g.stroke(); }
      if (si >= 4) { worker(g, x0 - 14, GY - Math.min(sh - 10, wallH), t, .8); worker(g, x1 + 14, GY - Math.min(sh - 10, wallH * .6), t + 1.3, .8, '🔧'); } g.globalAlpha = 1; } }
  // 6 Dach
  if (pr > 0) { const ov = 16, beams = 9, sb = Math.min(beams, Math.floor(pr * 2 * beams)); g.strokeStyle = '#7a4b2a'; g.lineWidth = 4;
    for (let q = 0; q <= sb; q++) { const fx = x0 - ov + (hw + 2 * ov) * q / beams; g.beginPath(); g.moveTo(fx, top); g.lineTo(360, apex); g.stroke(); }
    if (sb > 0) { g.beginPath(); g.moveTo(x0 - ov, top); g.lineTo(x1 + ov, top); g.stroke(); }
    const tp = clamp(pr * 2 - 1, 0, 1); if (tp > 0) { const rc = ROOF[a.wall[0]] || '#b8322a'; g.save(); g.beginPath(); g.moveTo(x0 - ov, top); g.lineTo(360, apex); g.lineTo(x1 + ov, top); g.closePath(); g.clip(); g.beginPath(); g.rect(0, top - rh * tp, 720, rh * tp + 2); g.clip();
      g.fillStyle = rc; g.fillRect(0, apex, 720, rh + 2); g.strokeStyle = shade(rc, -.3); g.lineWidth = 1.5; for (let y = top; y > apex; y -= 9) { g.beginPath(); g.moveTo(0, y); g.lineTo(720, y); g.stroke(); for (let x = (y % 18 ? 0 : 7); x < 720; x += 14) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 9); g.stroke(); } } g.restore();
      if (tp >= 1) { g.fillStyle = shade(rc, -.4); g.fillRect(x0 - ov - 2, top - 3, hw + 2 * ov + 4, 5); g.fillStyle = '#8a8a8a'; g.fillRect(x1 - 50, apex + rh * .35 - 30, 16, 30); } } }
  // 7 Fenster & Türe
  const pg = at('Fenster & Türe');
  if (pg > 0) { const nw = Math.min(8, Math.max(2, a.cost.glas || 0)), cols = Math.min(4, Math.ceil(nw / 2)), rows = Math.ceil(nw / cols);
    for (let q = 0; q < nw; q++) { const kk = clamp(pg * nw - q, 0, 1); if (kk <= 0) continue; const c = q % cols, rw = Math.floor(q / cols), wx = x0 + hw * (c + .5) / cols - 14 + (c >= cols / 2 ? 10 : -10) * (cols > 1), wy = top + 18 + rw * (hh - 50) / Math.max(1, rows);
      g.fillStyle = '#fff'; g.fillRect(wx - 3, wy - 3, 34, 34); g.globalAlpha = kk; g.fillStyle = '#a8dcf5'; g.fillRect(wx, wy, 28, 28); g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.moveTo(wx + 4, wy + 24); g.lineTo(wx + 14, wy + 4); g.lineTo(wx + 19, wy + 4); g.lineTo(wx + 9, wy + 24); g.fill(); g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(wx + 13, wy, 2, 28); g.fillRect(wx, wy + 13, 28, 2); }
    const dh = Math.min(52, hh * .45), dk = clamp(pg * 2 - .5, 0, 1); g.fillStyle = '#5a3a24'; g.fillRect(352, GY - dh, 32, dh); g.save(); g.translate(352, GY - dh); g.scale(dk, 1); g.fillStyle = '#8a5a32'; g.fillRect(0, 0, 32, dh); g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(26, dh / 2, 3, 0, 7); g.fill(); g.restore(); }
  // 8 Einrichten: Extras fliegen rein und schmücken die Fassade
  const pe = at('Einrichten');
  if (pe > 0) a.extras.forEach((id, i) => { const kk = clamp(pe * a.extras.length - i, 0, 1); if (kk <= 0) return; const tx = x0 + hw * (i + .5) / a.extras.length - 14, ty = top - 30 - (i % 2) * 18, sx = 40, sy = GY + 40, e = ease(kk);
    g.drawImage(itemIcon(id), sx + (tx - sx) * e, sy + (ty - sy) * e - Math.sin(e * Math.PI) * 80, 28, 28); });
  // 9 Fertig: Band, Gebäude-Abzeichen
  if (done > 0) { g.strokeStyle = '#e63946'; g.lineWidth = 5; const cut = k > .35; g.beginPath(); g.moveTo(x0 - 30, GY - 20); g.lineTo(cut ? 340 : x1 + 30, cut ? GY - 4 : GY - 20); if (cut) { g.moveTo(380, GY - 4); g.lineTo(x1 + 30, GY - 20); } g.stroke(); worker(g, 360, GY + 46, k < .35 ? t : 0, 1, '✂️');
    const s = 70 + Math.sin(t * 6) * 6 * done; g.globalAlpha = ease(done); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(80, 80, 50, 0, 7); g.fill(); g.drawImage(a.icon, 80 - s / 2, 80 - s / 2, s, s); g.globalAlpha = 1; }
}
function drawBench(g, a, si, k, t) {
  // Werkstatt: Holzwand, Werkbank, Werkzeug
  g.fillStyle = '#e8d3b0'; g.fillRect(0, 0, 720, 400); g.fillStyle = '#d9c09a'; for (let x = 0; x < 720; x += 48) g.fillRect(x, 0, 3, 260);
  g.fillStyle = '#6b4a2b'; g.fillRect(0, 300, 720, 100); g.fillStyle = '#9b6a3c'; rrg(g, 110, 250, 500, 26, 6); g.fill(); g.fillStyle = '#7a4b2a'; g.fillRect(130, 276, 18, 80); g.fillRect(572, 276, 18, 80);
  g.font = `34px ${EF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; ['🪚', '🔨', '🔧', '📏', '🪛'].forEach((e, i) => g.fillText(e, 150 + i * 105, 70 + (i % 2) * 12));
  const sh = Math.sin(t * 2) * 2; g.fillStyle = '#ffffff55'; g.fillRect(560 + sh, 110, 80, 60); g.strokeStyle = '#7a4b2a'; g.lineWidth = 4; g.strokeRect(560, 110, 80, 60);
  const n = a.steps.length, done = si === n - 1;
  // 1 Material auf die Bank, wird beim Bauen verbraucht
  const take = si >= 3 ? (si > 3 ? 1 : k) : 0;
  a.ids.forEach((id, i) => { const kk = si > 0 ? 1 : clamp(k * a.ids.length - i, 0, 1), left = Math.ceil(a.cost[id] * (1 - take)); if (kk <= 0 || left <= 0) return; const px = 140 + i * 44, py = 250 - (1 - ease(kk)) * 200;
    g.drawImage(itemIcon(id), px, py - 34, 34, 34); g.font = '700 13px Fredoka,sans-serif'; g.fillStyle = '#2b2d42'; g.fillText('×' + left, px + 17, py + 8); });
  // 2 Anzeichnen: Bleistiftlinie
  if (si >= 1 && si < 4) { const L = si > 1 ? 1 : k; g.setLineDash([8, 6]); g.strokeStyle = '#2b2d42'; g.lineWidth = 2; g.beginPath(); g.moveTo(380, 244); g.lineTo(380 + 180 * L, 244); g.stroke(); g.setLineDash([]); if (si === 1) { g.font = `28px ${EF}`; g.fillText('✏️', 390 + 180 * L, 232); } }
  // 3 Zuschneiden: Säge hin und her, Späne
  if (si === 2) { const sx = 470 + Math.sin(t * 14) * 30; g.font = `48px ${EF}`; g.fillText('🪚', sx, 228); if (Math.random() < .6) puff(a, 470, 248, Math.random() < .5 ? '#e9c46a' : '#c8904a', 2); }
  // 4 Zusammenbauen: Ding wächst von unten nach oben, Hammer schlägt an der Kante
  const pb = si > 3 ? 1 : si === 3 ? k : 0, S2 = 150, bx = 470 - S2 / 2, by = 250 - S2;
  if (pb > 0) { g.save(); g.beginPath(); g.rect(bx - 10, by + S2 * (1 - pb), S2 + 20, S2 * pb); g.clip(); g.drawImage(a.icon, bx, by, S2, S2); g.restore();
    if (si === 3) { const ey = by + S2 * (1 - pb); g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 2; g.setLineDash([4, 4]); g.strokeRect(bx, by, S2, S2 * (1 - pb)); g.setLineDash([]); const hit = Math.sin(t * 12) > .8;
      g.save(); g.translate(bx + S2 + 10, ey); g.rotate(Math.sin(t * 12) * .6); g.font = `36px ${EF}`; g.fillText('🔨', 10, -10); g.restore(); if (hit) { puff(a, bx + S2, ey, '#ffd23f', 3); } } }
  // 5 Feinschliff: Funkeln kreist
  if (si === 4) for (let q = 0; q < 5; q++) { const an = t * 3 + q * 1.26; g.font = `${18 + 6 * Math.sin(t * 5 + q)}px ${EF}`; g.fillText('✨', 470 + Math.cos(an) * 95, 175 + Math.sin(an) * 85); }
  if (si >= 1) worker(g, 260, 300, si === 2 || si === 3 ? t : t * .1, 1.6, si === 2 ? '🪚' : si === 4 ? '🧽' : '🔨');
  if (done) { g.font = '700 30px Fredoka,sans-serif'; g.fillStyle = '#2b2d42'; g.fillText(`${a.b.n} ist fertig!`, 470, 300 + 40 * ease(Math.min(1, k * 2)) - 20); }
}

/* ---------- Kühe & Wolken (nur zur Freude) ---------- */
function initCritters() {
  cows = [];
  for (let k = 0; k < 400 && cows.length < 14; k++) {
    const x = START.x + Math.floor(rnd(-25, 25)), y = START.y + Math.floor(rnd(-18, 18));
    if (inMap(x, y) && terrain[idx(x, y)] === T.GRASS && !S.objs[idx(x, y)]) cows.push({ x, y, tx: x, ty: y, t: rnd(0, 3), f: 1 });
  }
  clouds = Array.from({ length: 8 }, () => ({ x: rnd(0, W), y: rnd(0, H), s: rnd(2, 4), v: rnd(.3, .8) }));
}
function updateCritters(dt) {
  for (const c of cows) {
    c.t -= dt;
    if (c.t <= 0) { c.t = rnd(1.5, 5); const [dx, dy] = D4[Math.floor(Math.random() * 4)]; const nx = Math.round(c.x) + dx, ny = Math.round(c.y) + dy; if (inMap(nx, ny) && terrain[idx(nx, ny)] === T.GRASS && !S.objs[idx(nx, ny)]) { c.tx = nx; c.ty = ny; if (dx) c.f = dx; } }
    c.x += clamp(c.tx - c.x, -dt, dt); c.y += clamp(c.ty - c.y, -dt, dt);
  }
  for (const c of clouds) { c.x += c.v * dt; if (c.x > W + 6) { c.x = -6; c.y = rnd(0, H); } }
}

/* ---------- Spiel-Takt ---------- */
function update(dt) {
  S.time += dt;
  zoom += (zoomT - zoom) * Math.min(1, dt * 10);
  if (P.t < P.dur) P.t = Math.min(P.dur, P.t + dt);
  const k = P.dur ? P.t / P.dur : 1, e = k * k * (3 - 2 * k);
  P.rx = P.fx + (P.tx - P.fx) * e; P.ry = P.fy + (P.ty - P.fy) * e;
  P.jh = P.jump ? Math.sin(Math.PI * k) * 0.9 : 0;
  if (P.jump && k >= 1) { P.jump = false; for (let n = 0; n < 6; n++) part({ t: 'circ', x: P.rx + .5 + rnd(-.3, .3), y: P.ry + .95, vx: rnd(-1.5, 1.5), vy: rnd(-1, 0), col: S.p.scene === 'world' ? 'rgba(255,255,255,.7)' : 'rgba(160,120,80,.7)', s: .08, life: .4 }); }
  if (P.t >= P.dur && !modalOpen()) {
    const d = padDir || tiltDir || (keys.has('ArrowUp') || keys.has('w') ? [0, -1] : keys.has('ArrowDown') || keys.has('s') ? [0, 1] : keys.has('ArrowLeft') || keys.has('a') ? [-1, 0] : keys.has('ArrowRight') || keys.has('d') ? [1, 0] : null);
    if (d) tryMove(d[0], d[1]);
  }
  actCd -= dt;
  if ((keys.has('e') || keys.has('Enter')) && actCd <= 0 && !modalOpen() && !buildMode) { act(); actCd = 0.28; }
  P.swing = Math.max(0, P.swing - dt * 4);
  P.idle = P.t < P.dur || P.swing > 0 ? 0 : (P.idle || 0) + dt;
  shake = Math.max(0, shake - dt * 2.5);
  for (const b of bombs) { b.t -= dt; if (b.t <= 0) explode(b); }
  bombs = bombs.filter(b => b.t > 0);
  for (const k2 in pressAnim) { pressAnim[k2] -= dt; if (pressAnim[k2] <= 0) delete pressAnim[k2]; }
  updateParts(dt); updateCritters(dt);
  if (S.p.scene === 'mine') {
    const m = curMine();
    if (m.wet) { m.wa = (m.wa || 0) + dt; while (m.wa > WATER_DT) { m.wa -= WATER_DT; const i = flood(m); if (i >= 0) part({ t: 'circ', x: i % MW + .5, y: ((i / MW) | 0) + .5, vx: 0, vy: -1, col: '#bfe9ff', s: .15, life: .5, amb: 1 }); } }
    if (m.c.some(c => c === 'S') && Math.random() < dt * 3) part({ t: 'circ', x: 7.5 + rnd(-.1, .1), y: 1, vx: 0, vy: 2, g: 6, col: '#4cc9f0', s: .06, life: .4, amb: 1 });
  }
  hintAcc += dt; if (hintAcc > .15) { hintAcc = 0; $('#esc').hidden = !buildMode || modalOpen(); const h = hintText(); if ($('#hint').textContent !== h) $('#hint').textContent = h; }
  secAcc += dt; if (secAcc >= 1) { secAcc -= 1; tick1(); }
}
let sec = 0;
function tick1() {
  sec++;
  let trees = 0;
  for (const k in S.objs) {
    const o = S.objs[k];
    if (o.k === 'tree') trees++;
    else if (o.k === 'stump' && S.time - o.t > 40) S.objs[k] = { k: 'sapling', t: S.time };
    else if (o.k === 'sapling' && S.time - o.t > 50) S.objs[k] = { k: 'tree', v: Math.random() < .5 ? 0 : 1 };
    else if (o.k === 'mine' && S.mines[o.id].hole && S.time - S.mines[o.id].born > HOLE_LIFE && !(S.p.scene === 'mine' && S.p.mine === o.id)) { delete S.mines[o.id]; delete S.objs[k]; }
  }
  // ponytail: Wald breitet sich langsam aus, gedeckelt bei 4000 Bäumen
  if (trees < 4000 && Math.random() < 0.3) {
    const x = Math.floor(Math.random() * W), y = Math.floor(Math.random() * H), i = idx(x, y);
    if (terrain[i] === T.GRASS && inside[i] && !S.objs[i] && D4.some(([dx, dy]) => objAt(x + dx, y + dy)?.k === 'tree')) S.objs[i] = { k: 'sapling', t: S.time };
  }
  while (S.done < QUESTS.length && QUESTS[S.done].ok()) {
    S.done++; fanfare(); confetti(P.rx + .5, P.ry, 60);
    toast(`🏆 Aufgabe geschafft! ${S.done < QUESTS.length ? 'Nächste Aufgabe oben links 🎯' : 'DU BIST MEISTER-BAUMEISTER! 👑'}`, 'good');
  }
  renderQuest();
  log = log.filter(l => S.time - l[0] <= 300);
  if (sec % 30 === 0) { S.hist.push(Object.values(S.totals).reduce((a, b) => a + b, 0)); if (S.hist.length > 60) S.hist.shift(); }
  if (sec % 120 === 0) saveCloud();
  if (modalKind === 'cockpit') refreshModal();
}
function hintText() {
  if (modalOpen()) return '';
  if (buildMode) return buildMode === 'abriss' ? '🧹 Klick auf ein Gebäude zum Abreissen – Esc/✖ = fertig' : `🏗️ ${bdef(buildMode).n}: Klick auf einen Platz (oder E) – Esc/✖ = fertig`;
  const [x, y] = facing();
  if (S.p.scene === 'world') {
    const here = objAt(S.p.x, S.p.y);
    if (here && here.k === 'mine') return `🕳️ ${S.mines[here.id].name} – Leertaste: reinspringen!`;
    if (cows.some(c => Math.round(c.x) === x && Math.round(c.y) === y)) return 'E: Kuh streicheln 🐄';
    const o = objAt(x, y);
    if (o) return { tree: 'E: Baum fällen 🪓', rock: 'E: Felsen zerhacken · Leertaste: drüberspringen', mine: 'Leertaste: in die Mine springen!', sapling: '🌱 Der Baum wächst noch …', stump: 'Baumstumpf – hier wächst bald ein Baum',
      b: o.t === 'presse' ? 'E: Presse benutzen 🏭' : ROOM[o.t] ? `E: in ${BUILD[o.t].n} hineingehen 🚪` : `😍 ${BUILD[o.t] ? BUILD[o.t].n : ''}` }[o.k] || '';
    const t = inMap(x, y) ? terrain[idx(x, y)] : T.OUT;
    if (t === T.MOUNT || t === T.SNOW) return 'E: Mine in den Berg graben ⛏️ (5×)';
    if (t === T.RIVER) return 'Leertaste: über den Fluss springen 🦘';
    if (t === T.GRASS) return 'E: Loch in die Wiese graben 🕳️ (3×)';
    return '';
  }
  const m = curMine(), c = m.c[mi(S.p.x, S.p.y)], f = m.c[mi(x, y)];
  if (m.room) return c === 'L' ? '🚪 Leertaste: raus aus dem Haus' : DECO[f] ? `😍 ${DECO[f].n}` : 'B: einrichten 🛋️';
  if (c === 'L') return '⬆️ Leertaste: raus aus der Mine';
  if (f === 'P') return '⛽ E: Wasser abpumpen';
  if (inWater()) return '💦 Zu nass! Geh zur Pumpe ⛽ und drück E';
  if (RAW[f]) return `E: ${RAW[f].n} abbauen`;
  if (BOOM[f]) return f === 'bombe' ? 'E: Da glänzt etwas … 💣' : 'E: Da funkelt etwas Besonderes … ✨';
  if (f === 'o') return 'Leertaste: über den Felsbrocken springen';
  return '';
}

/* ---------- Zeichnen ---------- */
function rr(x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
function drawE(e, cx, by, size, rot = 0, sx = 1) { const s = emo(e); ctx.save(); ctx.translate(cx, by); if (rot) ctx.rotate(rot); if (sx !== 1) ctx.scale(sx, 1); ctx.drawImage(s, -size / 2, -size * 0.95, size, size); ctx.restore(); }
function tri(ax, ay, bx, by, cx, cy) { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx, cy); ctx.closePath(); ctx.fill(); }
function camera(ts) {
  const sk = shake * ts * 0.25;
  return [(P.rx + .5) * ts - VW / 2 + rnd(-sk, sk), (P.ry + .5) * ts - VH / 2 + rnd(-sk, sk)];
}
function render() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!S) return renderTitle();
  if (S.p.scene === 'world') renderWorld(); else renderMine();
}
function renderTitle() {
  ctx.fillStyle = '#bfe4ff'; ctx.fillRect(0, 0, VW, VH);
  if (!mapCanvas) {
    mapCanvas = mkCanvas(W * 4, H * 4); const g = mapCanvas.getContext('2d');
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { g.fillStyle = ['#e4ead6', '#4fb0e8', '#46a3e6', '#8fd16a', '#9b9590', '#f4f7fa'][terrain[idx(x, y)]]; g.fillRect(x * 4, y * 4, 4, 4); }
  }
  const s = Math.max(VW / mapCanvas.width, VH / mapCanvas.height) * (1.1 + Math.sin(performance.now() / 4000) * 0.05);
  ctx.globalAlpha = .8; ctx.drawImage(mapCanvas, (VW - mapCanvas.width * s) / 2, (VH - mapCanvas.height * s) / 2, mapCanvas.width * s, mapCanvas.height * s); ctx.globalAlpha = 1;
}
const GRASS_COL = [['#8fd16a', '#8acb64', '#94d670'], ['#7cc35e', '#77bd59', '#82c964'], ['#97cc7e', '#91c678', '#9dd284']];
function drawTile(x, y, sx, sy, ts, tm, det) {
  const i = idx(x, y), t = terrain[i], h = hash2(x, y, 2), s = ts + 0.7;
  if (t === T.OUT) { ctx.fillStyle = h < .5 ? '#e4ead6' : '#dee5cf'; ctx.fillRect(sx, sy, s, s); return; }
  if (t === T.LAKE || t === T.RIVER) {
    ctx.fillStyle = t === T.LAKE ? '#4fb0e8' : '#46a3e6'; ctx.fillRect(sx, sy, s, s);
    if (det && h > 0.55) { const w = Math.sin(tm * 2 + x * .9 + y * 1.3); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = ts * .05; ctx.beginPath(); ctx.arc(sx + ts * (.2 + h * .5), sy + ts * (.45 + .12 * w), ts * .14, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
    return;
  }
  ctx.fillStyle = GRASS_COL[region[i]][Math.floor(h * 3)]; ctx.fillRect(sx, sy, s, s);
  if (t === T.GRASS) {
    if (det && h > 0.93) { ctx.fillStyle = ['#fff', '#ffd23f', '#ff7eb6'][Math.floor(h * 1000) % 3]; ctx.beginPath(); ctx.arc(sx + ts * hash2(x, y, 3), sy + ts * hash2(x, y, 4), ts * .06, 0, 7); ctx.fill(); }
    return;
  }
  if (!det) { ctx.fillStyle = t === T.SNOW ? '#eef3f7' : '#9b9590'; ctx.fillRect(sx, sy, s, s); return; }
  const top = sy + ts * (.02 + h * .15), mx = sx + ts * (.4 + h * .2), L = sx - ts * .06, R = sx + ts * 1.06, B = sy + ts;
  ctx.fillStyle = '#8a847f'; tri(L, B, mx, top, R, B);
  ctx.fillStyle = '#aaa39d'; tri(L, B, mx, top, mx, B);
  if (t === T.SNOW) {
    const f = .38, ly = top + (B - top) * f;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(mx, top); ctx.lineTo(mx + (L - mx) * f, ly); ctx.lineTo(mx - ts * .08, ly - ts * .07); ctx.lineTo(mx, ly + ts * .03); ctx.lineTo(mx + ts * .1, ly - ts * .06); ctx.lineTo(mx + (R - mx) * f, ly); ctx.closePath(); ctx.fill();
  }
}
function drawObj(o, x, y, sx, sy, ts, tm, det) {
  const cx = sx + ts / 2, by = sy + ts;
  const shadow = (w) => { ctx.fillStyle = 'rgba(0,0,0,.15)'; ctx.beginPath(); ctx.ellipse(cx, by - ts * .1, ts * w, ts * .13, 0, 0, 7); ctx.fill(); };
  switch (o.k) {
    case 'tree': if (!det) { ctx.fillStyle = o.v ? '#3d9a3a' : '#2f7d3a'; ctx.beginPath(); ctx.arc(cx, sy + ts / 2, ts * .45, 0, 7); ctx.fill(); return; }
      shadow(.35); drawE(o.v ? '🌳' : '🌲', cx, by, ts * 1.3, Math.sin(tm * 1.5 + x * .7 + y) * .04); return;
    case 'sapling': drawE('🌱', cx, by, ts * .7, Math.sin(tm * 3 + x) * .1); return;
    case 'stump': ctx.fillStyle = '#8a5a32'; ctx.beginPath(); ctx.ellipse(cx, by - ts * .3, ts * .22, ts * .14, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#d9a86a'; ctx.beginPath(); ctx.ellipse(cx, by - ts * .34, ts * .16, ts * .09, 0, 0, 7); ctx.fill(); return;
    case 'rock': shadow(.3); drawE('🪨', cx, by, ts * .85); return;
    case 'mine': {
      const m = S.mines[o.id];
      if (m.hole) { // schrumpft, während es zuwächst
        const k = clamp(1 - (S.time - m.born) / HOLE_LIFE, .25, 1);
        ctx.fillStyle = '#7a5536'; ctx.beginPath(); ctx.ellipse(cx, sy + ts * .55, ts * .45 * k, ts * .3 * k, 0, 0, 7); ctx.fill();
        ctx.fillStyle = '#1b120c'; ctx.beginPath(); ctx.ellipse(cx, sy + ts * .58, ts * .33 * k, ts * .2 * k, 0, 0, 7); ctx.fill();
        return;
      }
      ctx.fillStyle = '#7a5536'; ctx.beginPath(); ctx.ellipse(cx, by - ts * .05, ts * .52, ts * .75, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#1b120c'; ctx.beginPath(); ctx.ellipse(cx, by - ts * .05, ts * .28, ts * .48, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#d39a55'; ctx.fillRect(cx - ts * .34, by - ts * .55, ts * .09, ts * .5); ctx.fillRect(cx + ts * .25, by - ts * .55, ts * .09, ts * .5); ctx.fillRect(cx - ts * .38, by - ts * .62, ts * .76, ts * .1);
      if (m.bomb) { ctx.globalAlpha = .5 + .5 * Math.sin(tm * 4 + o.id); drawE('✨', cx + ts * .3, sy + ts * .3, ts * .4); ctx.globalAlpha = 1; }
      if (m.wet && det) { const k = (tm * 1.2 + o.id * .37) % 1; ctx.fillStyle = '#46a3e6'; ctx.beginPath(); ctx.arc(cx - ts * .1, sy + ts * (.2 + k * .6), ts * .07, 0, 7); ctx.fill(); }
      if (det && Math.abs(x - S.p.x) + Math.abs(y - S.p.y) <= 4) label(m.name + (m.wet ? ' 💧' : ''), cx, sy - ts * .05, Math.max(11, ts * .3));
      return;
    }
    case 'b': {
      const b = BUILD[o.t];
      if (b.blk) return drawBlock(b, sx, sy, ts);
      if (b.e) { shadow(.4); drawE(b.e, cx, by, ts * (o.t === 'garten' ? .9 : 1.3), o.t === 'garten' ? Math.sin(tm * 2 + x) * .06 : 0);
        if (det && ['huette', 'haus', 'chalet', 'hotel', 'schloss'].includes(o.t) && Math.random() < .01) part({ t: 'circ', x: x + .7, y: y - .2, vx: .3, vy: -.6, col: 'rgba(230,230,230,.7)', s: .1, life: 2, grow: 1, amb: 1 });
        return; }
      if (b.d === 'path') { ctx.fillStyle = '#d8cbb3'; ctx.fillRect(sx + ts * .05, sy + ts * .05, ts * .9, ts * .9); ctx.fillStyle = '#b8a88d'; for (const [a, c] of [[.3, .3], [.7, .4], [.4, .72], [.75, .78]]) { ctx.beginPath(); ctx.ellipse(sx + ts * a, sy + ts * c, ts * .12, ts * .08, 0, 0, 7); ctx.fill(); } return; }
      if (b.d === 'fence') { ctx.fillStyle = '#a0642d'; ctx.fillRect(sx, sy + ts * .4, ts, ts * .08); ctx.fillRect(sx, sy + ts * .65, ts, ts * .08); ctx.fillStyle = '#c8904a'; for (const a of [.15, .75]) ctx.fillRect(sx + ts * a, sy + ts * .25, ts * .1, ts * .65); return; }
      if (b.d === 'bridge') { ctx.fillStyle = '#c8904a'; ctx.fillRect(sx - 1, sy + ts * .1, ts + 2, ts * .8); ctx.strokeStyle = '#8a5a32'; ctx.lineWidth = Math.max(1, ts * .03); for (let k = 1; k < 5; k++) { ctx.beginPath(); ctx.moveTo(sx + ts * k / 5, sy + ts * .1); ctx.lineTo(sx + ts * k / 5, sy + ts * .9); ctx.stroke(); } ctx.fillStyle = '#8a5a32'; ctx.fillRect(sx - 1, sy + ts * .08, ts + 2, ts * .07); ctx.fillRect(sx - 1, sy + ts * .85, ts + 2, ts * .07); return; }
      if (b.d === 'press') {
        const a = pressAnim[idx(x, y)] || 0, down = a > 0 ? Math.sin((1 - a / .9) * Math.PI) : 0;
        shadow(.45);
        ctx.fillStyle = '#5c6b7a'; rr(sx + ts * .08, by - ts * .38, ts * .84, ts * .32, ts * .06); ctx.fill();
        ctx.fillStyle = '#7d8c9b'; ctx.fillRect(sx + ts * .12, sy - ts * .35, ts * .12, ts * 1.0); ctx.fillRect(sx + ts * .76, sy - ts * .35, ts * .12, ts * 1.0);
        ctx.fillStyle = '#e63946'; rr(sx + ts * .06, sy - ts * .45, ts * .88, ts * .18, ts * .05); ctx.fill();
        ctx.fillStyle = '#c0c8d0'; ctx.fillRect(cx - ts * .06, sy - ts * .28, ts * .12, ts * (.2 + down * .3));
        ctx.fillStyle = '#ffd23f'; rr(sx + ts * .26, sy - ts * .1 + down * ts * .3, ts * .48, ts * .14, ts * .04); ctx.fill();
        if (det) { ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(8, ts * .15)}px Fredoka,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('PRESSE', cx, sy - ts * .36); }
        return;
      }
    }
  }
}
// Selbst-Bau-Block: begehbar = flach, sonst Würfel mit dunkler Vorderseite
function shade(hex, k) { const n = parseInt(hex.slice(1), 16); return `rgb(${(n >> 16) * k | 0},${(n >> 8 & 255) * k | 0},${(n & 255) * k | 0})`; }
function drawBlock(b, sx, sy, ts) {
  const lw = Math.max(1, ts * .03), top = b.walk ? sy : sy - ts * .3, h = b.walk ? ts : ts * .95;
  if (!b.walk) { ctx.fillStyle = shade(b.blk, .65); ctx.fillRect(sx, sy + ts * .65, ts, ts * .35); }
  ctx.fillStyle = b.blk; ctx.fillRect(sx, top, ts, h);
  ctx.strokeStyle = shade(b.blk, .7); ctx.lineWidth = lw; ctx.beginPath();
  if (b.p === 'plank') for (let k = 1; k < 4; k++) { ctx.moveTo(sx, top + h * k / 4); ctx.lineTo(sx + ts, top + h * k / 4); }
  if (b.p === 'brick') for (let k = 1; k < 4; k++) { const y = top + h * k / 4; ctx.moveTo(sx, y); ctx.lineTo(sx + ts, y); const o = k % 2 ? .25 : .75; ctx.moveTo(sx + ts * o, y - h / 4); ctx.lineTo(sx + ts * o, y); }
  if (b.p === 'roof') for (let k = 0; k < 4; k++) { const x = sx + ts * k / 4; ctx.moveTo(x, top + h); ctx.lineTo(x + ts / 8, top); }
  if (b.p === 'door') { ctx.rect(sx + ts * .15, top + ts * .08, ts * .7, h - ts * .16); }
  if (b.p === 'rug') { ctx.rect(sx + ts * .12, top + ts * .12, ts * .76, h - ts * .24); }
  ctx.stroke();
  if (b.p === 'glass') { ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.moveTo(sx + ts * .15, top + h * .8); ctx.lineTo(sx + ts * .55, top + h * .15); ctx.lineTo(sx + ts * .7, top + h * .15); ctx.lineTo(sx + ts * .3, top + h * .8); ctx.fill(); }
  if (b.p === 'door') { ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.arc(sx + ts * .7, top + h * .55, ts * .05, 0, 7); ctx.fill(); }
}
function label(txt, cx, cy, fs, col = '#2b2d42') {
  ctx.font = `700 ${fs}px Fredoka,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(3, fs * .25); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(txt, cx, cy); ctx.fillStyle = col; ctx.fillText(txt, cx, cy);
}
function drawPlayer(ts, camX, camY) {
  const sx = (P.rx + .5) * ts - camX, by = (P.ry + 1) * ts - camY, u = ts, now = performance.now() / 1000;
  const walking = P.t < P.dur && !P.jump, ph = walking ? P.t / P.dur * Math.PI * 2 : 0;
  const bob = walking ? Math.abs(Math.sin(ph / 2)) * u * .08 : Math.sin(now * 2.5) * u * .012;
  const lift = P.jh * u + bob, flip = P.dir[0] < 0 ? -1 : 1, sleepy = P.idle > 6;
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(sx, by - u * .1, u * .3 * (1 - P.jh * .35), u * .1, 0, 0, 7); ctx.fill();
  ctx.save(); ctx.translate(sx, by - u * .08 - lift);
  // Strecken in der Luft, Stauchen beim Hacken
  const st = 1 + P.jh * .12 - P.swing * .06; ctx.scale(flip / Math.sqrt(st), st);
  const limb = (x1, y1, x2, y2, col, w) => { ctx.strokeStyle = col; ctx.lineWidth = u * w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1 * u, y1 * u); ctx.lineTo(x2 * u, y2 * u); ctx.stroke(); };
  // Grubenlampe leuchtet in der Mine
  if (S.p.scene === 'mine') { ctx.fillStyle = 'rgba(255,236,150,.16)'; ctx.beginPath(); ctx.moveTo(.16 * u, -.86 * u); ctx.lineTo(1.6 * u, -1.3 * u); ctx.lineTo(1.6 * u, -.1 * u); ctx.closePath(); ctx.fill(); }
  const lg = walking ? Math.sin(ph) * .12 : 0, ag = walking ? Math.sin(ph) * .1 : 0;
  // Hinteres Bein + Arm
  limb(-.05, -.26, -.05 - lg, -.04, '#3a5a8c', .1); ctx.fillStyle = '#4a2f1d'; ctx.beginPath(); ctx.ellipse((-.03 - lg) * u, -.02 * u, .08 * u, .045 * u, 0, 0, 7); ctx.fill();
  limb(-.1, -.48, -.12 + ag, -.3, '#d9532b', .085);
  // Körper: Hemd + Latzhose
  ctx.fillStyle = '#d9532b'; rr(-.15 * u, -.52 * u, .3 * u, .2 * u, .08 * u); ctx.fill();
  ctx.fillStyle = '#3f6fb5'; rr(-.15 * u, -.42 * u, .3 * u, .18 * u, .07 * u); ctx.fill(); rr(-.1 * u, -.5 * u, .2 * u, .12 * u, .03 * u); ctx.fill();
  ctx.fillStyle = '#ffd23f'; for (const bx of [-.07, .07]) { ctx.beginPath(); ctx.arc(bx * u, -.47 * u, .022 * u, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#2f5590'; rr(-.05 * u, -.38 * u, .1 * u, .06 * u, .015 * u); ctx.fill();
  // Vorderes Bein
  limb(.05, -.26, .05 + lg, -.04, '#3f6fb5', .1); ctx.fillStyle = '#5a3a24'; ctx.beginPath(); ctx.ellipse((.08 + lg) * u, -.02 * u, .08 * u, .045 * u, 0, 0, 7); ctx.fill();
  // Kopf (Tier) – schläft er, kippt er zur Seite
  const tilt = sleepy ? Math.sin(now * 1.2) * .12 + .15 : walking ? Math.sin(ph) * .06 : 0;
  ctx.save(); ctx.translate(0, -.56 * u); ctx.rotate(tilt);
  drawE(S.avatar, 0, .04 * u, u * .52);
  // Helm hüpft beim Springen hoch
  ctx.translate(0, -P.jh * u * .18 - P.swing * u * .03);
  ctx.fillStyle = '#ffc61a'; ctx.beginPath(); ctx.ellipse(0, -.34 * u, .2 * u, .14 * u, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#e8a800'; rr(-.25 * u, -.36 * u, .5 * u, .05 * u, .025 * u); ctx.fill();
  ctx.fillStyle = '#fff6c2'; ctx.beginPath(); ctx.arc(.13 * u, -.42 * u, .045 * u, 0, 7); ctx.fill(); ctx.strokeStyle = '#8a6a00'; ctx.lineWidth = u * .012; ctx.stroke();
  ctx.restore();
  // Vorderer Arm schwingt den Pickel
  const ang = .5 - P.swing * 2.9 + ag, hx = .1 + Math.cos(ang) * .2, hy = -.47 + Math.sin(ang) * .2;
  limb(.1, -.47, hx, hy, '#d9532b', .085);
  ctx.save(); ctx.translate(hx * u, hy * u); ctx.rotate(ang - .2); drawE('⛏️', .1 * u, .14 * u, u * .42); ctx.restore();
  ctx.fillStyle = '#f2c79a'; ctx.beginPath(); ctx.arc(hx * u, hy * u, .045 * u, 0, 7); ctx.fill();
  ctx.restore();
  // Lustiges: Schweiss beim Hacken, Zzz beim Warten
  if (P.swing > .4) drawE('💦', sx - flip * u * .28, by - lift - u * .75, u * .22);
  if (sleepy) { const z = (now * .6) % 1; ctx.globalAlpha = 1 - z; label('z', sx + flip * u * (.3 + z * .2), by - lift - u * (1.05 + z * .4), clamp(u * (.2 + z * .2), 9, 28), '#5b6bbf'); ctx.globalAlpha = 1; }
  if (S.p.scene === 'mine' && inWater()) { ctx.fillStyle = 'rgba(76,201,240,.55)'; ctx.beginPath(); ctx.ellipse(sx, by - u * .12, u * .4, u * .12, 0, 0, 7); ctx.fill(); }
}
function drawFacing(ts, camX, camY) {
  const [x, y] = facing(), sx = x * ts - camX, sy = y * ts - camY;
  ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(2, ts * .05); ctx.setLineDash([ts * .15, ts * .1]);
  rr(sx + 2, sy + 2, ts - 4, ts - 4, ts * .15); ctx.stroke(); ctx.setLineDash([]);
  if (dig.i >= 0 && S.p.scene === 'world' && dig.i === idx(x, y)) { const need = terrain[dig.i] === T.MOUNT || terrain[dig.i] === T.SNOW ? 5 : 3; ctx.fillStyle = '#fff'; rr(sx + ts * .1, sy - ts * .15, ts * .8, ts * .12, 4); ctx.fill(); ctx.fillStyle = '#52c45a'; rr(sx + ts * .1, sy - ts * .15, ts * .8 * dig.n / need, ts * .12, 4); ctx.fill(); }
}
function drawParts(ts, camX, camY) {
  for (const p of parts) {
    const a = clamp(p.life / p.max, 0, 1), sx = p.x * ts - camX, sy = p.y * ts - camY;
    ctx.globalAlpha = p.t === 'txt' ? Math.min(1, a * 2) : a;
    switch (p.t) {
      case 'sq': ctx.fillStyle = p.col; ctx.fillRect(sx - p.s * ts / 2, sy - p.s * ts / 2, p.s * ts, p.s * ts); break;
      case 'conf': ctx.save(); ctx.translate(sx, sy); ctx.rotate(p.r); ctx.fillStyle = p.col; ctx.fillRect(-ts * .08, -ts * .04, ts * .16, ts * .08); ctx.restore(); break;
      case 'circ': ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(sx, sy, p.s * ts * (p.grow ? 2 - a : 1), 0, 7); ctx.fill(); break;
      case 'ring': ctx.strokeStyle = p.col; ctx.lineWidth = ts * .2 * a; ctx.beginPath(); ctx.arc(sx, sy, (1 - a) * p.r * ts + 1, 0, 7); ctx.stroke(); break;
      case 'emo': drawE(p.e, sx, sy, ts * p.s); break;
      case 'txt': {
        const fs = clamp(ts * .42, 13, 26);
        if (p.icon) ctx.drawImage(itemIcon(p.icon), sx - fs * 2.2, sy - fs * .6, fs * 1.2, fs * 1.2);
        ctx.font = `700 ${fs}px Fredoka,sans-serif`; ctx.textAlign = p.icon ? 'left' : 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; const tx = p.icon ? sx - fs * .9 : sx; ctx.strokeText(p.txt, tx, sy); ctx.fillStyle = p.col || '#2b2d42'; ctx.fillText(p.txt, tx, sy); break;
      }
    }
  }
  ctx.globalAlpha = 1;
}
function drawBombs(ts, camX, camY, scene) {
  for (const b of bombs) if (b.scene === scene) {
    const p = 1 + Math.sin(performance.now() / 60) * .08 * (3 - b.t);
    drawE('💣', (b.x + .5) * ts - camX, (b.y + 1) * ts - camY, ts * .9 * p);
    if (Math.random() < .5) part({ t: 'circ', x: b.x + .75, y: b.y + .15, vx: rnd(-1, 1), vy: rnd(-2, 0), col: '#ffd23f', s: .04, life: .3 });
  }
}
function renderWorld() {
  const ts = TS * zoom, [cx, cy] = camera(ts), tm = performance.now() / 1000, det = ts >= 14;
  lastCam = [cx, cy, ts];
  ctx.fillStyle = '#bfe4ff'; ctx.fillRect(0, 0, VW, VH);
  const x0 = Math.max(0, Math.floor(cx / ts)), y0 = Math.max(0, Math.floor(cy / ts));
  const x1 = Math.min(W - 1, Math.floor((cx + VW) / ts)), y1 = Math.min(H - 1, Math.floor((cy + VH) / ts));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) drawTile(x, y, x * ts - cx, y * ts - cy, ts, tm, det);
  // Landesgrenze (rot gestrichelt wie die Schweizer Fahne)
  ctx.strokeStyle = '#e8272b'; ctx.lineWidth = Math.max(1.5, ts * .08); ctx.setLineDash([ts * .3, ts * .2]); ctx.beginPath();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const a = inside[idx(x, y)];
    if (x < W - 1 && a !== inside[idx(x + 1, y)]) { ctx.moveTo((x + 1) * ts - cx, y * ts - cy); ctx.lineTo((x + 1) * ts - cx, (y + 1) * ts - cy); }
    if (y < H - 1 && a !== inside[idx(x, y + 1)]) { ctx.moveTo(x * ts - cx, (y + 1) * ts - cy); ctx.lineTo((x + 1) * ts - cx, (y + 1) * ts - cy); }
  }
  ctx.stroke(); ctx.setLineDash([]);
  if (!buildMode && !modalOpen()) drawFacing(ts, cx, cy);
  const prow = Math.round(P.ry);
  for (let y = Math.max(0, y0 - 1); y <= Math.min(H - 1, y1 + 2); y++) {
    for (let x = Math.max(0, x0 - 1); x <= Math.min(W - 1, x1 + 1); x++) { const o = S.objs[idx(x, y)]; if (o) drawObj(o, x, y, x * ts - cx, y * ts - cy, ts, tm, det); }
    for (const c of cows) if (Math.round(c.y) === y) drawE('🐄', (c.x + .5) * ts - cx, (c.y + 1) * ts - cy - Math.abs(Math.sin(tm * 6 + c.x)) * ts * .04 * (c.tx !== c.x || c.ty !== c.y), ts * .9, 0, -c.f);
    if (y === prow) drawPlayer(ts, cx, cy);
  }
  drawBombs(ts, cx, cy, 'world');
  if (ts >= 10) for (const [n, lo, la] of CITIES) label(n === 'Matterhorn' ? '🏔️ Matterhorn' : '🏙️ ' + n, lonX(lo) * ts - cx, latY(la) * ts - cy, clamp(ts * .35, 11, 18), '#5a3e8a');
  for (const [n, lo, la] of COUNTRIES) label(n, lonX(lo) * ts - cx, latY(la) * ts - cy, clamp(ts * .6, 14, 34), 'rgba(90,90,90,.55)');
  for (const c of clouds) {
    const sx = c.x * ts - cx, sy = c.y * ts - cy;
    ctx.fillStyle = 'rgba(0,40,0,.06)'; ctx.beginPath(); ctx.ellipse(sx, sy, c.s * ts * .8, c.s * ts * .35, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    for (const [dx, dy, r] of [[-.5, 0, .45], [0, -.2, .6], [.55, 0, .45]]) { ctx.beginPath(); ctx.arc(sx + dx * c.s * ts, sy - 3 * ts + dy * c.s * ts, r * c.s * ts, 0, 7); ctx.fill(); }
  }
  drawParts(ts, cx, cy);
  if (buildMode) {
    const [tx, ty] = screenToTile(mouse[0], mouse[1]);
    if (inMap(tx, ty)) {
      const ok = buildMode === 'abriss' ? !!S.objs[idx(tx, ty)] : canPlace(buildMode, tx, ty) || canUpgrade(buildMode, tx, ty);
      ctx.fillStyle = ok ? 'rgba(82,196,90,.45)' : 'rgba(230,57,70,.45)'; rr(tx * ts - cx, ty * ts - cy, ts, ts, ts * .15); ctx.fill();
      if (buildMode !== 'abriss') { ctx.globalAlpha = .7; const b = BUILD[buildMode]; if (b.blk) drawBlock(b, tx * ts - cx, ty * ts - cy, ts); else drawE(b.e || b.ic, (tx + .5) * ts - cx, (ty + 1) * ts - cy, ts); ctx.globalAlpha = 1; }
    }
  }
}
function renderMine() {
  const m = curMine(), ts = TS * zoom, [cx, cy] = camera(ts), tm = performance.now() / 1000;
  lastCam = [cx, cy, ts];
  ctx.fillStyle = '#140d08'; ctx.fillRect(0, 0, VW, VH);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const j = mi(x, y), c = m.c[j], sx = x * ts - cx, sy = y * ts - cy, h = hash2(x, y, m.id), s = ts + .7;
    if (sx > VW || sy > VH || sx < -ts || sy < -ts) continue;
    if (m.room) { drawRoomCell(c, x, y, sx, sy, ts, s); continue; }
    if (c === '#' || c === 'S') {
      ctx.fillStyle = h < .5 ? '#4a3426' : '#45301f'; ctx.fillRect(sx, sy, s, s);
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.arc(sx + ts * hash2(x, y, 7), sy + ts * hash2(x, y, 8), ts * .1, 0, 7); ctx.fill();
      if (c === 'S') { ctx.fillStyle = '#7d8c9b'; ctx.fillRect(sx + ts * .35, sy + ts * .5, ts * .3, ts * .5); ctx.fillStyle = '#4cc9f0'; ctx.fillRect(sx + ts * .4, sy + ts * .85, ts * .2, ts * .15); }
      continue;
    }
    ctx.fillStyle = h < .5 ? '#9a7650' : '#93704b'; ctx.fillRect(sx, sy, s, s);
    if (c === 'L') {
      ctx.fillStyle = 'rgba(255,230,120,' + (.25 + .15 * Math.sin(tm * 3)) + ')'; ctx.beginPath(); ctx.arc(sx + ts / 2, sy + ts / 2, ts * .6, 0, 7); ctx.fill();
      ctx.strokeStyle = '#d39a55'; ctx.lineWidth = ts * .08; ctx.beginPath(); ctx.moveTo(sx + ts * .25, sy - ts * .3); ctx.lineTo(sx + ts * .25, sy + ts * .95); ctx.moveTo(sx + ts * .75, sy - ts * .3); ctx.lineTo(sx + ts * .75, sy + ts * .95);
      for (let k = 0; k < 5; k++) { const ry = sy - ts * .2 + k * ts * .27; ctx.moveTo(sx + ts * .25, ry); ctx.lineTo(sx + ts * .75, ry); }
      ctx.stroke();
    } else if (c === 'P') drawE('⛽', sx + ts / 2, sy + ts, ts * .95);
    else if (c === 'o') drawE('🪨', sx + ts / 2, sy + ts, ts * .9);
    else if (c !== '.') {
      if (!m.rev[j]) { ctx.fillStyle = '#5a3d2a'; rr(sx + 1, sy + 1, ts - 2, ts - 2, ts * .12); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.arc(sx + ts * .3, sy + ts * .6, ts * .08, 0, 7); ctx.arc(sx + ts * .7, sy + ts * .3, ts * .06, 0, 7); ctx.fill(); }
      else {
        ctx.fillStyle = '#6e4c33'; rr(sx + 1, sy + 1, ts - 2, ts - 2, ts * .12); ctx.fill();
        ctx.drawImage(itemIcon(c), sx + ts * .17, sy + ts * .17, ts * .66, ts * .66);
        const max = BOOM[c] || RAW[c].hp;
        if (m.hp[j] < max) { ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = Math.max(1, ts * .04); ctx.beginPath(); const n = max - m.hp[j]; for (let k = 0; k < n; k++) { const a = hash2(x, y, k) * 6.28; ctx.moveTo(sx + ts / 2, sy + ts / 2); ctx.lineTo(sx + ts / 2 + Math.cos(a) * ts * .45, sy + ts / 2 + Math.sin(a) * ts * .45); } ctx.stroke(); }
        if ((GEMS.includes(c) || c === 'silber' || c === 'superbombe') && Math.sin(tm * 3 + h * 20) > .7) drawE('✨', sx + ts * (.2 + h * .6), sy + ts * .5, ts * .4);
      }
    }
    if (m.w[j]) { ctx.fillStyle = 'rgba(56,150,230,.62)'; ctx.fillRect(sx, sy, s, s); ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = ts * .04; ctx.beginPath(); ctx.arc(sx + ts * (.3 + h * .4), sy + ts * (.5 + .1 * Math.sin(tm * 3 + h * 9)), ts * .15, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
  }
  if (!modalOpen() && !buildMode) drawFacing(ts, cx, cy);
  if (m.room && buildMode) {
    const [tx, ty] = screenToTile(mouse[0], mouse[1]);
    const ok = buildMode === 'abriss' ? DECO[m.c[mi(tx, ty)]] : canPlace(buildMode, tx, ty);
    if (tx >= 0 && ty >= 0 && tx < MW && ty < MH) { ctx.fillStyle = ok ? 'rgba(82,196,90,.45)' : 'rgba(230,57,70,.45)'; rr(tx * ts - cx, ty * ts - cy, ts, ts, ts * .15); ctx.fill(); }
  }
  drawPlayer(ts, cx, cy);
  if (m.room) return label('🏠 ' + m.name, VW / 2, VH - 64, 18, '#5a3e8a');
  drawBombs(ts, cx, cy, S.p.mine);
  drawParts(ts, cx, cy);
  // Grubenlampe: rund um den Spieler hell, sonst dunkel
  const px = (P.rx + .5) * ts - cx, py = (P.ry + .5) * ts - cy, g = ctx.createRadialGradient(px, py, ts * 2.5, px, py, ts * 8);
  g.addColorStop(0, 'rgba(10,5,0,0)'); g.addColorStop(1, 'rgba(10,5,0,.82)'); ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
  label('⛏️ ' + m.name + (m.wet ? `  💧 ${m.w.reduce((a, b) => a + b, 0)}` : ''), VW / 2, VH - 64, 18, '#5a3e8a');
}
function drawRoomCell(c, x, y, sx, sy, ts, s) {
  if (c === ' ') return;
  if (c === '#') { ctx.fillStyle = y === 0 ? '#f3d9a4' : '#d8b878'; ctx.fillRect(sx, sy, s, s); ctx.fillStyle = 'rgba(160,100,45,.25)'; for (let k = 0; k < 3; k++) ctx.fillRect(sx + ts * (k / 3 + .12), sy, ts * .05, s); return; }
  ctx.fillStyle = (x + y) % 2 ? '#c8904a' : '#bd8540'; ctx.fillRect(sx, sy, s, s);
  ctx.strokeStyle = 'rgba(110,70,30,.35)'; ctx.lineWidth = Math.max(1, ts * .02); ctx.beginPath(); ctx.moveTo(sx, sy + ts / 2); ctx.lineTo(sx + ts, sy + ts / 2); ctx.stroke();
  if (c === 'L') drawE('🚪', sx + ts / 2, sy + ts * .9, ts * .85);
  else if (DECO[c]) { if (DECO[c].e) drawE(DECO[c].e, sx + ts / 2, sy + ts * .95, ts * .9); else ctx.drawImage(itemIcon(c), sx + ts * .1, sy + ts * .1, ts * .8, ts * .8); }
}
const screenToTile = (mx, my) => [Math.floor((mx + lastCam[0]) / lastCam[2]), Math.floor((my + lastCam[1]) / lastCam[2])];

/* ---------- Analyse-Cockpit ---------- */
function bottlenecks() {
  const targets = [...Object.entries(BUILD).filter(([id, b]) => id !== 'weg' && id !== 'baum' && !b.blk).map(([, b]) => [b.n, b.cost]), ...Object.values(PROD).map(p => [p.n, p.in])];
  const agg = {};
  for (const [n, cost] of targets) { const miss = missing(cost, S.inv); for (const id in miss) { const a = agg[id] || (agg[id] = { n: 0, for: [] }); a.n++; a.for.push(n); } }
  return Object.entries(agg).sort((a, b) => b[1].n - a[1].n).slice(0, 6);
}
function whereFind(id) {
  if (id === 'holz') return 'Bäume fällen 🌲';
  const ms = Object.values(S.mines).filter(m => !m.hole && !m.room && m.mix[id] && m.c.includes(id)).sort((a, b) => b.mix[id] - a.mix[id]);
  if (ms.length) return 'Gibt es in: ' + ms.slice(0, 3).map(m => `${esc(m.name)} (${m.mix[id]}%)`).join(', ');
  const regs = id === 'eisen' || id === 'gestein' ? ['überall'] : REG.filter((r, i) => POOLS[i][id]);
  return `Noch in keiner deiner Minen. Grab eine neue Mine – oft im <b>${regs.join(' oder ')}</b>`;
}
function cockpitHTML() {
  const rate = {}; for (const [, id, n] of log) rate[id] = (rate[id] || 0) + n / 5;
  const nb = Object.values(S.built).reduce((a, b) => a + b, 0), ms = Object.values(S.mines).filter(m => !m.hole && !m.room), all = Object.values(S.totals).reduce((a, b) => a + b, 0);
  let h = `<h2>📊 Analyse-Cockpit</h2><div class="kpis">
    <div class="kpi"><b>${S.done}/${QUESTS.length}</b>Aufgaben</div><div class="kpi"><b>${nb}</b>Gebäude</div>
    <div class="kpi"><b>${ms.length}</b>Minen</div><div class="kpi"><b>${all}</b>Sachen gesammelt</div>
    <div class="kpi"><b>${Math.floor(S.time / 60)} min</b>Spielzeit</div></div>
    <div class="prog" title="Fortschritt"><div style="width:${S.done / QUESTS.length * 100}%"></div></div>`;
  const bn = bottlenecks();
  h += '<h3>🚧 Engpässe – das fehlt dir am meisten</h3>' + (bn.length ? '<div class="bn">' + bn.map(([id, b]) =>
    `<div class="bnr">${ico(id)}<div><b>${ITEM[id].n}</b> fehlt für ${b.n} Sache${b.n > 1 ? 'n' : ''} <small>(z.B. ${b.for.slice(0, 3).join(', ')})</small><br><small>📍 ${whereFind(id)}</small></div></div>`).join('') + '</div>' : '<p>Keine Engpässe – du kannst alles bauen! 🎉</p>');
  const ids = Object.keys(ITEM).filter(id => RAW[id] || S.totals[id] || S.inv[id]), maxInv = Math.max(1, ...ids.map(id => S.inv[id] || 0));
  h += '<h3>📦 Lager & Tempo</h3><table class="tab"><tr><th></th><th>Sache</th><th>Im Lager</th><th>Gesamt gesammelt</th><th>pro Minute*</th></tr>' + ids.map(id =>
    `<tr><td>${ico(id)}</td><td>${ITEM[id].n}</td><td><div class="bar"><div style="width:${(S.inv[id] || 0) / maxInv * 100}%;background:${ITEM[id].c || '#ffb703'}"></div><span>${S.inv[id] || 0}</span></div></td><td>${S.totals[id] || 0}</td><td>${rate[id] ? rate[id].toFixed(1) : '–'}</td></tr>`).join('') +
    '</table><small>* in den letzten 5 Minuten</small>';
  const hs = S.hist.slice(-21), d = hs.slice(1).map((v, i) => v - hs[i]), md = Math.max(1, ...d);
  h += `<h3>📈 Fleiss-Kurve (gesammelt pro 30 Sekunden)</h3><div class="chart">${d.length ? d.map(v => `<div title="${v} Sachen" style="height:${v / md * 100}%"></div>`).join('') : '<p>Spiel ein bisschen, dann wächst hier deine Kurve!</p>'}</div>`;
  h += '<h3>⛏️ Deine Minen (Rohstoff-Mischung)</h3>' + (ms.length ? ms.map(m => {
    const left = m.c.filter(c => RAW[c]).length, water = m.w.reduce((a, b) => a + b, 0);
    return `<div class="mine"><b>${esc(m.name)}</b> <small>${REG[m.reg]}${m.wet ? ` · 💧 nass (${water} Wasser)` : ''}${m.bomb ? ' · 💣 Bombenmine' : ''} · noch ${left} Blöcke</small><div class="mix">${Object.entries(m.mix).sort((a, b) => b[1] - a[1]).map(([id, p]) =>
      `<span style="flex:${p};background:${ITEM[id].c}" title="${ITEM[id].n} ${p}%">${p >= 7 ? `<img src="${iconURL(id)}" alt="">` : ''}</span>`).join('')}</div></div>`;
  }).join('') : '<p>Noch keine Mine. Grab eine in einen Berg!</p>');
  return h;
}

/* ---------- Eingaben ---------- */
function press(k) {
  if (k === 'Escape') { if (buildMode) buildMode = null; else closeModal(); return; }
  if (k === 'c') return modalKind === 'cockpit' ? closeModal() : openModal('cockpit', cockpitHTML);
  if (k === 'b') return modalKind === 'build' ? closeModal() : (buildMode = null, openBuild());
  if (k === '+' || k === '=') return void (zoomT = clamp(zoomT * 1.25, .25, 2.5));
  if (k === '-') return void (zoomT = clamp(zoomT / 1.25, .25, 2.5));
  if (k === 'm') { muted = !muted; $('#mute').textContent = muted ? '🔇' : '🔊'; return; }
  if (k === 'x') return logout();
  if (modalOpen()) return;
  if (k === ' ') jump();
  else if (k === 'e' || k === 'Enter') { act(); actCd = 0.3; }
  else if (k === 'q') placeBomb();
  else if (k === 'f') fireworks();
}
async function logout() {
  closeModal(); buildMode = null;
  await saveCloud();
  S = null; cred = null; $('#hud').hidden = true; L = { screen: 'pick' }; USERS = null; renderLogin(); loadUsers();
}

/* ---------- Kinder-Login ---------- */
const CODE_E = ['🍎', '🍌', '🍇', '🍓', '🥕', '🍕', '🐟', '⭐', '🍦'];
const AVATARS = ['🦊', '🐼', '🐸', '🐱', '🐶', '🦄', '🐵', '🐧', '🐯', '🐨', '🐰', '🐲'];
let L = { screen: 'pick' };
let USERS = null; // alle Konten vom Server: [{name, avatar}]
async function loadUsers() {
  try { USERS = (await api('users', {})).sort((a, b) => a.name.localeCompare(b.name)); }
  catch (e) { USERS = []; L.err = 'Keine Verbindung zum Server 📡'; }
  if (L.screen === 'pick' && !S) renderLogin();
}
const NAME_OK = /^[\p{L}\p{N} _-]{2,16}$/u;
function renderLogin() {
  const el = $('#login'); el.hidden = false;
  let h = '<div class="card"><h1>⛏️ LorenzMinen</h1>';
  if (L.screen === 'pick') {
    h += '<p>Wer spielt heute?</p><div class="profiles">' + (USERS ? USERS.map((p, i) => `<button class="prof" data-prof="${i}"><span>${p.avatar}</span>${esc(p.name)}</button>`).join('') : '<p>⏳</p>') + '<button class="prof" data-go="new"><span>➕</span>Neu</button></div>';
  } else if (L.screen === 'new') {
    h += `<p>Wie heisst du?</p><input id="nm" maxlength="16" autocomplete="off" value="${esc(L.name || '')}" placeholder="Dein Name">`;
    h += `<p>Wähle dein Tier:</p><div class="avs">${AVATARS.map(a => `<button class="av ${L.avatar === a ? 'sel' : ''}" data-av="${a}">${a}</button>`).join('')}</div>`;
    h += '<button class="big" data-go="newcode">Weiter ➜</button>';
  } else {
    const title = { code: `Hallo ${L.avatar || ''} <b>${esc(L.name)}</b>! Tipp deinen Geheim-Code:`, newcode: 'Wähle deinen <b>Geheim-Code</b> aus 4 Bildern.<br><small>Merk ihn dir gut – oder schreib ihn auf!</small>', newcode2: 'Nochmal zur Kontrolle:' }[L.screen];
    h += `<p>${title}</p><div class="slots">${[0, 1, 2, 3].map(i => `<span>${L.code[i] ? CODE_E[L.code[i] - 1] : ''}</span>`).join('')}</div>
      <div class="pad">${CODE_E.map((e, i) => `<button data-c="${i + 1}">${e}</button>`).join('')}<span></span><button data-c="del">⌫</button></div>`;
  }
  h += `<div class="err">${L.err || ''}</div>`;
  if (L.screen !== 'pick') h += '<button class="back" data-go="pick">⬅ zurück</button>';
  el.innerHTML = h + '</div>';
  if (L.err) { el.querySelector('.card').classList.add('shake'); L.err = ''; }
  const nm = $('#nm'); if (nm) { nm.focus(); nm.oninput = () => { L.name = nm.value; }; nm.onkeydown = e => { if (e.key === 'Enter') el.querySelector('[data-go="newcode"]').click(); }; }
}
function loginClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.prof !== undefined) { const p = USERS[+d.prof]; L = { screen: 'code', name: p.name, avatar: p.avatar, code: '' }; }
  else if (d.av) L.avatar = d.av;
  else if (d.go === 'pick' || d.go === 'new') L = { screen: d.go, name: '', code: '', avatar: AVATARS[0] };
  else if (d.go === 'newcode') {
    L.name = (L.name || '').trim();
    if (!NAME_OK.test(L.name)) L.err = 'Bitte einen Namen mit 2–16 Buchstaben 🙂';
    else { L.screen = d.go; L.code = ''; }
  } else if (d.c) { codeKey(d.c); return; }
  renderLogin();
}
function codeKey(c) {
  if (!['code', 'newcode', 'newcode2'].includes(L.screen)) return;
  if (c === 'del') L.code = L.code.slice(0, -1); else if (L.code.length < 4) { L.code += c; sfx('pop'); }
  renderLogin();
  if (L.code.length === 4) setTimeout(codeDone, 250);
}
async function codeDone() {
  if (L.screen === 'newcode') { L.first = L.code; L.code = ''; L.screen = 'newcode2'; return renderLogin(); }
  if (L.screen === 'newcode2') {
    if (L.code !== L.first) { L.err = 'Nicht gleich – nochmal von vorn!'; L.code = ''; L.screen = 'newcode'; return renderLogin(); }
    return doRegister(L.name, L.avatar, L.code);
  }
  return doLogin(L.name, L.code);
}
function loginErr(msg) { L.err = msg; L.code = ''; renderLogin(); }
async function doRegister(name, avatar, code) {
  try { await api('register', { name, code, avatar }); }
  catch (e) { L.screen = 'new'; return loginErr(e.status === 409 ? 'Den Namen hat schon jemand – nimm einen anderen' : 'Keine Verbindung zum Server 📡'); }
  startGame(name, avatar, code, null);
}
async function doLogin(name, code) {
  try { const r = await api('login', { name, code }); startGame(name, r.avatar, code, r.save); }
  catch (e) { loginErr({ 401: 'Falscher Name oder Code 🙈', 429: 'Zu viele Versuche – warte 15 Minuten ⏳' }[e.status] || 'Keine Verbindung zum Server 📡'); }
}
function startGame(name, avatar, code, save) {
  cred = { name, code };
  S = save && save.v === 1 ? save : freshState(name, avatar);
  S.name = name; S.avatar = avatar || S.avatar;
  P = { dir: [0, 1], swing: 0 }; resetP(S.p.x, S.p.y);
  parts = []; bombs = []; log = []; barKey = ''; questKey = ''; buildMode = null;
  initCritters();
  $('#login').hidden = true; $('#hud').hidden = false;
  renderBar(); renderQuest(); sfx('build');
  toast(save ? `Willkommen zurück, ${avatar} ${esc(name)}!` : `Grüezi ${avatar} ${esc(name)}! Folge den Aufgaben oben links 🎯`, 'good');
  if (!save) saveCloud();
}

/* ---------- Kippen zum Steuern ---------- */
const TILT_DEAD = 12; // Grad bis zur Bewegung – Kalibrier-Knopf
// Neigung (relativ zur Ruhelage beim Einschalten) → Richtung auf dem Bildschirm, je nach Drehung des Geräts
function tiltToDir(beta, gamma, angle, b0, g0) {
  const db = beta - b0, dg = gamma - g0;
  const [x, y] = angle === 90 ? [db, -dg] : angle === 270 ? [-db, dg] : angle === 180 ? [-dg, -db] : [dg, db];
  if (Math.max(Math.abs(x), Math.abs(y)) < TILT_DEAD) return null;
  return Math.abs(x) > Math.abs(y) ? [Math.sign(x), 0] : [0, Math.sign(y)];
}
function onTilt(e) {
  if (e.beta == null) return;
  const a = ((screen.orientation ? screen.orientation.angle : window.orientation) + 360) % 360 || 0;
  if (!tilt0 || tilt0[2] !== a) tilt0 = [e.beta, e.gamma, a]; // ponytail: Ruhelage = Haltung beim Einschalten/Drehen
  tiltDir = tiltToDir(e.beta, e.gamma, a, tilt0[0], tilt0[1]);
}
async function toggleTilt() {
  const on = !document.body.classList.contains('tilt');
  if (on && typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
    try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return toast('Kippen nicht erlaubt 😕', 'bad'); }
    catch (e) { return toast('Kippen nicht erlaubt 😕', 'bad'); }
  }
  document.body.classList.toggle('tilt', on);
  tilt0 = null; tiltDir = null;
  if (on) { addEventListener('deviceorientation', onTilt); toast('📱 Gerät kippen zum Laufen'); }
  else removeEventListener('deviceorientation', onTilt);
}

/* ---------- Start ---------- */
const pixelRatio = () => Math.min(2, window.devicePixelRatio || 1); // ponytail: max. 2 – schärfer kostet nur Akku
// Wie viele ms zwischen zwei Bildern? Nur zeichnen, was man auch sieht (Akku)
function frameMs() {
  if (!S) return 1000 / 30;
  if (parts.some(p => !p.amb) || bombs.length || shake > 0 || Object.keys(pressAnim).length) return 1000 / 62;
  if (modalOpen()) return 100;
  return buildMode || !(P.idle > .5) || Math.abs(zoomT - zoom) > .001 ? 1000 / 62 : 1000 / 30;
}
// Neuer Takt-Zeitpunkt, wenn ein Bild fällig ist, sonst null (gleichmässig auch bei 90/120/144 Hz)
const frameDue = (due, t, ms) => t >= due + ms - 1 ? Math.max(due + ms, t - 5) : null;
function resize() { dpr = pixelRatio(); VW = innerWidth; VH = innerHeight; cv.width = VW * dpr; cv.height = VH * dpr; }
function boot() {
  cv = $('#cv'); ctx = cv.getContext('2d');
  genTerrain(); resize();
  addEventListener('resize', () => { resize(); render(); }); // Grössenänderung leert das Canvas
  if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
  // Browser-Zoom per Fingergeste aus (iOS ignoriert user-scalable=no)
  for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, e => e.preventDefault());
  document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (!S) { if (/^[1-9]$/.test(e.key)) codeKey(e.key); else if (e.key === 'Backspace') codeKey('del'); return; }
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    if (keys.has(k)) return;
    keys.add(k); press(k);
  });
  addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  addEventListener('blur', () => { keys.clear(); padDir = null; });
  cv.addEventListener('pointermove', e => {
    mouse = [e.clientX, e.clientY];
    if (!S || !e.buttons || !buildMode || inRoom() || !(buildMode === 'abriss' || BUILD[buildMode].blk)) return;
    const [tx, ty] = screenToTile(e.clientX, e.clientY), i = inMap(tx, ty) && idx(tx, ty);
    if (buildMode === 'abriss' ? S.objs[i] && S.objs[i].k === 'b' && BUILD[S.objs[i].t].blk : i !== false && canPlace(buildMode, tx, ty)) placeAt(tx, ty);
  });
  cv.addEventListener('pointerdown', e => {
    if (!S) return;
    mouse = [e.clientX, e.clientY];
    const [tx, ty] = screenToTile(e.clientX, e.clientY);
    if (buildMode) return placeAt(tx, ty);
    const dx = tx - S.p.x, dy = ty - S.p.y;
    if (Math.abs(dx) + Math.abs(dy) === 1) { P.dir = [dx, dy]; act(); }
  });
  cv.addEventListener('wheel', e => { e.preventDefault(); zoomT = clamp(zoomT * (e.deltaY < 0 ? 1.12 : 1 / 1.12), .25, 2.5); }, { passive: false });
  $('#tiltb').addEventListener('click', toggleTilt); // click: iOS gibt Sensor-Erlaubnis nur bei echtem Tipp
  document.querySelectorAll('#btns button, #zoom button:not(#tiltb), #esc').forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); if (S) press(b.dataset.k); }));
  document.querySelectorAll('#dpad button').forEach(b => {
    b.addEventListener('pointerdown', e => { e.preventDefault(); padDir = b.dataset.d.split(',').map(Number); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { padDir = null; });
  });
  $('#modal').addEventListener('click', e => {
    if (e.target.id === 'modal' || e.target.closest('[data-close]') || e.target.closest('[data-skip]')) return closeModal();
    const t = e.target.closest('[data-press],[data-press5],[data-build]'); if (!t) return;
    if (t.dataset.press) doPress(t.dataset.press, 1);
    else if (t.dataset.press5) doPress(t.dataset.press5, 5);
    else if (t.dataset.build) { buildMode = t.dataset.build; closeModal(); toast(buildMode === 'abriss' ? '🧹 Klick auf etwas Gebautes' : `🏗️ Klick auf einen Platz für: ${bdef(buildMode).n}`); }
  });
  $('#modal').addEventListener('input', e => { if (e.target.id === 'pq') { pressQ = e.target.value; $('.recipes').innerHTML = pressList(); } });
  $('#modal').addEventListener('keydown', e => {
    if (e.target.id !== 'pq') return;
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter') { const hit = pressHits().find(([, p]) => canAfford(p.in)); if (hit) doPress(hit[0], e.shiftKey ? 5 : 1); else toast('Dafür fehlen Rohstoffe 😕'); }
  });
  $('#login').addEventListener('click', loginClick);
  addEventListener('pagehide', () => saveCloud(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { saveCloud(true); sleepAudio(); } });
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('lm_')) localStorage.removeItem(k); } catch (e) { /* alte Geräte-Konten weg */ }
  renderLogin(); loadUsers();
  let last = performance.now(), due = 0;
  (function loop(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (S) update(dt);
    const d = frameDue(due, t, frameMs());
    if (d !== null) { due = d; render(); }
    requestAnimationFrame(loop);
  })(last);
}

if (typeof module !== 'undefined') module.exports = { genTerrain, genObjects, mineMix, genMine, genHole, flood, drain, missing, rng, terrain, inside, region, T, W, H, MW, MH, mi, idx, get START() { return START; }, PROD, BUILD, RAW, DECO, ROOM, genRoom, upCost, tiltToDir, frameDue };
else boot();
