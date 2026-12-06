// LorenzMinen – Cloudflare Worker: Kinder-Konten (Name + 4-Bilder-Code) und Spielstände in KV.
// POST /users {} → [{name, avatar}]  ·  POST /register {name, code, avatar}  ·  POST /login {name, code}  ·  POST /save {name, code, save}
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function hashCode(code, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  // 100k = Maximum, das Workers für PBKDF2 erlaubt
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}
function sameHash(a, b) { // zeitkonstanter Vergleich
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default {
  async fetch(req, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'nur POST' }, 405);

    const action = new URL(req.url).pathname.replace(/^\/+|\/+$/g, '');
    let body;
    try { body = await req.json(); } catch { return json({ error: 'kein JSON' }, 400); }
    if (action === 'users') { // ponytail: max. 1000 Konten (eine KV-Seite), cursor-Schleife wenn je mehr
      const { keys } = await env.KV.list({ prefix: 'user:' });
      return json(await Promise.all(keys.map(async k => k.metadata || (({ name, avatar }) => ({ name, avatar }))(await env.KV.get(k.name, 'json')))));
    }
    const name = String(body.name || '').trim(), code = String(body.code || '');
    if (!/^[\p{L}\p{N} _-]{2,16}$/u.test(name) || !/^[1-9]{4}$/.test(code)) return json({ error: 'ungültig' }, 400);
    const key = 'user:' + name.toLowerCase(), failKey = 'fail:' + name.toLowerCase();

    if (action === 'register') {
      if (await env.KV.get(key)) return json({ error: 'vergeben' }, 409);
      const salt = crypto.randomUUID();
      const avatar = String(body.avatar || '🦊').slice(0, 8);
      await env.KV.put(key, JSON.stringify({ name, avatar, salt, hash: await hashCode(code, salt), save: null }), { metadata: { name, avatar } });
      return json({ ok: true });
    }

    // Nur 9^4 Codes möglich → nach 8 Fehlversuchen 15 Minuten Sperre
    const fails = Number(await env.KV.get(failKey)) || 0;
    if (fails >= 8) return json({ error: 'gesperrt' }, 429);
    const user = await env.KV.get(key, 'json');
    if (!user || !sameHash(user.hash, await hashCode(code, user.salt))) {
      await env.KV.put(failKey, String(fails + 1), { expirationTtl: 900 });
      return json({ error: 'falsch' }, 401);
    }
    if (fails) await env.KV.delete(failKey);

    if (action === 'login') return json({ avatar: user.avatar, save: user.save });
    if (action === 'save') {
      const s = JSON.stringify(body.save ?? null);
      if (s.length > 2_000_000) return json({ error: 'zu gross' }, 413);
      user.save = body.save ?? null;
      await env.KV.put(key, JSON.stringify(user), { metadata: { name: user.name, avatar: user.avatar } });
      return json({ ok: true });
    }
    return json({ error: 'unbekannt' }, 404);
  },
};
