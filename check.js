// Selbsttest ohne Browser: node check.js
const assert = require('assert');
const g = require('./game.js');

g.genTerrain();
const { terrain, inside, T, W, H, idx, START } = g;
const count = {}; for (const t of terrain) count[t] = (count[t] || 0) + 1;
assert(count[T.LAKE] > 50 && count[T.RIVER] > 100 && count[T.MOUNT] > 100 && count[T.OUT] > 1000, 'Welt hat Seen, Flüsse, Berge, Ausland');
assert(inside[idx(START.x, START.y)] && terrain[idx(START.x, START.y)] === T.GRASS, 'Start auf Gras in der Schweiz');
const objs = g.genObjects();
assert.equal(objs[idx(...START.press)].t, 'presse', 'Start-Presse steht');
assert(Object.values(objs).filter(o => o.k === 'tree').length > 500, 'genug Bäume');

const r = g.rng(42);
for (const reg of [0, 1, 2]) for (const bomb of [false, true]) {
  const mix = g.mineMix(reg, bomb, r);
  assert(mix.gestein && mix.eisen, 'jede Mine hat Gestein + Eisen');
  const m = g.genMine(mix, true, r, bomb);
  assert.equal(m.c.filter(c => c === 'superbombe').length, bomb ? 1 : 0, 'Bomben-Bonus nur in Bomben-Minen, genau 1×');
  assert.equal(m.c.length, g.MW * g.MH);
  assert.equal(m.c[g.mi(2, 1)], 'L'); assert.equal(m.c[g.mi(4, 1)], 'P'); assert.equal(m.c[g.mi(7, 0)], 'S');
  let n = 0; while (g.flood(m) >= 0) n++;
  assert(n >= 10, 'Wasser rinnt in die Mine');
  let back = 0, got; while ((got = g.drain(m)).length) back += got.length;
  assert.equal(back, n, 'Pumpe holt alles Wasser raus');
}
const hole = g.genHole(g.mineMix(0, false, r), r);
const ores = hole.c.filter(c => g.RAW[c]).length;
let lehm = 0; for (let k = 0; k < 50; k++) lehm += g.genHole(g.mineMix(1, false, r), r).c.filter(c => c === 'lehm').length;
assert(lehm > 150, 'Erdloch liefert viel Lehm');
assert(ores === 9 && hole.c[g.mi(2, 1)] === 'L' && !hole.c.includes('P'), 'Erdloch: Leiter, 9 Rohstoffe, keine Pumpe');
assert.deepEqual(g.missing({ stuhl: 1 }, {}), { holz: 1, eisen: 1 });
assert.deepEqual(g.missing({ stuhl: 1 }, { bretter: 2, eisen: 1 }), {});
for (const b of Object.values(g.BUILD)) for (const id in b.cost) assert(g.RAW[id] || g.PROD[id], 'Baukosten bekannt: ' + id);
for (const d of Object.values(g.DECO)) for (const id in d.cost) assert(g.RAW[id] || g.PROD[id], 'Möbelkosten bekannt: ' + id);
for (const [t, [rw, rh]] of Object.entries(g.ROOM)) { assert(g.BUILD[t] && rw + 2 <= g.MW && rh + 2 <= g.MH, 'Raum passt: ' + t); const rm = g.genRoom(rw, rh); assert.equal(rm.c[g.mi(2, 1)], 'L'); assert.equal(rm.c.filter(c => c === '.').length, rw * rh - 1, 'Raum hat Boden'); }
for (const b of Object.values(g.BUILD)) if (b.blk) assert(/^#[0-9a-f]{6}$/i.test(b.blk), 'Blockfarbe #rrggbb (für shade)');
for (const p of Object.values(g.PROD)) for (const id in p.in) assert(g.RAW[id] || g.PROD[id], 'Rezept bekannt: ' + id);

assert.deepEqual(g.upCost('huette', 'haus'), { bretter: 2, ziegel: 6, glas: 2, stuhl: 1, tisch: 1 }, 'Ausbau kostet nur die Differenz');

// Kippen: Ruhelage = still, sonst Richtung je nach Bildschirm-Drehung
const td = g.tiltToDir;
assert.equal(td(45, 0, 0, 45, 0), null, 'Ruhelage = stehen');
assert.deepEqual(td(45, 20, 0, 45, 0), [1, 0], 'hochkant: rechts kippen = rechts');
assert.deepEqual(td(25, 0, 0, 45, 0), [0, -1], 'hochkant: Oberkante weg = hoch');
assert.deepEqual(td(20, -40, 90, 0, -40), [1, 0], 'quer (90°): beta+ = rechts');
assert.deepEqual(td(-20, 40, 270, 0, 40), [1, 0], 'quer (270°): beta- = rechts');
assert.deepEqual(td(0, 20, 270, 0, 0), [0, 1], 'quer (270°): gamma+ = runter');

// Bildtakt: nie deutlich über dem Ziel, 60-Hz-Geräte verlieren keine Bilder
for (const [hz, ms, lo, hi] of [[60, 1000 / 62, 598, 601], [90, 1000 / 62, 560, 640], [120, 1000 / 62, 590, 625], [144, 1000 / 62, 560, 640], [60, 1000 / 30, 290, 305], [120, 100, 95, 105]]) {
  let due = 0, n = 0; for (let i = 1; i <= hz * 10; i++) { const d = g.frameDue(due, i * 1000 / hz, ms); if (d !== null) { due = d; n++; } }
  assert(n >= lo && n <= hi, `Bildtakt ${hz} Hz / ${ms.toFixed(1)} ms: ${n} Bilder in 10 s`);
}

// Karte zum Anschauen
const ch = { [T.OUT]: ' ', [T.LAKE]: '~', [T.RIVER]: '=', [T.GRASS]: '.', [T.MOUNT]: '^', [T.SNOW]: 'A' };
let out = ''; for (let y = 0; y < H; y += 2) { for (let x = 0; x < W; x++) out += x === START.x && Math.abs(y - START.y) < 2 ? '@' : ch[terrain[idx(x, y)]]; out += '\n'; }
if (process.argv[2] === 'map') console.log(out);
console.log('✅ alle Checks ok');
