// الحسابات المسجلة والتراخيص الممنوحة (Cloudflare Pages Function + KV باسم REVOKED)
// POST من التطبيق: تسجيل الحساب (الاسم، البريد، المؤسسة، بداية التجربة). يُتحقق أن الرمز مشتق فعلا من البريد.
// GET ?lic=رمز: الترخيص الممنوح لهذا الحساب (مفتاح موقّع؛ لا يعمل إلا للبريد نفسه).
// GET ?list مع ترويسة x-sig: لائحة الحسابات، للبائع وحده (طلب موقّع بمفتاحه الخاص من أداة الترخيص).
// POST موقّع {op:'grant'|'ungrant'}: منح ترخيص لحساب أو سحبه (من أداة الترخيص). لا أسرار في هذا الملف.
const PUB = { kty: 'EC', crv: 'P-256', x: '2tdUqo_11pKyLBbkwNHdRuy_x05aVd_TdTkJZcG1v8M', y: '3HFejo-eGAB89UkadKmDRMi8pUwaPdOAiuDTijJhZIk' };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,x-sig,x-payload' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const enc = new TextEncoder();
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE = /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;
const kvOf = (env) => env.REVOKED || env.KV_BINDING;
const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

async function accountCode(email) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('mutabaa-device:acct:' + email.trim().toLowerCase())));
  let out = ''; for (let i = 0; i < 8; i++) out += ALPHA[h[i] % 32];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
async function sellerSigned(payload, sig) {
  if (typeof payload !== 'string' || typeof sig !== 'string' || payload.length > 20000) return null;
  const key = await crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  let ok = false; try { ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), enc.encode(payload)); } catch { ok = false; }
  if (!ok) return null;
  let p; try { p = JSON.parse(payload); } catch { return null; }
  if (typeof p.at !== 'number' || Math.abs(Date.now() - p.at) > 10 * 60 * 1000) return null; // طلب قديم: يُرفض (لا إعادة استعمال)
  return p;
}

export async function onRequestOptions() { return new Response(null, { status: 204, headers: cors }); }

export async function onRequestGet({ request, env }) {
  const kv = kvOf(env);
  if (!kv) return json({ error: 'kv' }, 503);
  const u = new URL(request.url);
  const lic = u.searchParams.get('lic');
  if (lic !== null) {
    if (!CODE.test(lic)) return json({ error: 'bad' }, 400);
    return json({ key: (await kv.get('lic:' + lic)) || null });
  }
  if (u.searchParams.has('list')) {
    const p = await sellerSigned(request.headers.get('x-payload'), request.headers.get('x-sig'));
    if (!p || p.op !== 'list') return json({ error: 'sig' }, 403);
    const read = async (prefix) => {
      const out = []; let cursor;
      do { const r = await kv.list({ prefix, cursor, limit: 1000 }); out.push(...r.keys); cursor = r.list_complete ? undefined : r.cursor; } while (cursor);
      return out;
    };
    const [accts, lics] = await Promise.all([read('acct:'), read('lic:')]);
    const licBy = new Map(lics.map((k) => [k.name.slice(4), k.metadata || {}]));
    return json({ accounts: accts.map((k) => ({ code: k.name.slice(5), ...(k.metadata || {}), lic: licBy.get(k.name.slice(5)) || null })) });
  }
  return json({ error: 'bad' }, 400);
}

export async function onRequestPost({ request, env }) {
  const kv = kvOf(env);
  if (!kv) return json({ error: 'kv' }, 503);
  let body; try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  // عمليات البائع (موقّعة)
  if (body && typeof body.payload === 'string') {
    const p = await sellerSigned(body.payload, body.sig);
    if (!p) return json({ error: 'sig' }, 403);
    if (!CODE.test(p.code || '')) return json({ error: 'bad' }, 400);
    if (p.op === 'grant') {
      if (typeof p.key !== 'string' || p.key.length > 2000) return json({ error: 'bad' }, 400);
      await kv.put('lic:' + p.code, p.key, { metadata: { k: clip(p.k, 8), e: clip(p.e, 10) || null, at: new Date().toISOString().slice(0, 10) } });
      return json({ ok: true });
    }
    if (p.op === 'ungrant') { await kv.delete('lic:' + p.code); return json({ ok: true }); }
    return json({ error: 'bad' }, 400);
  }
  // تسجيل حساب من التطبيق
  const email = clip(body?.email, 120).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'bad' }, 400);
  const code = await accountCode(email);
  const prev = await kv.getWithMetadata('acct:' + code);
  const old = prev?.metadata || {};
  const meta = {
    email, name: clip(body.name, 60) || old.name || '', school: clip(body.school, 80) || old.school || '',
    trial: /^\d{4}-\d{2}-\d{2}$/.test(body.trialStart || '') ? [body.trialStart, old.trial].filter(Boolean).sort()[0] : old.trial || null,
    first: old.first || new Date().toISOString().slice(0, 10),
  };
  if (JSON.stringify(meta) !== JSON.stringify(old)) await kv.put('acct:' + code, '1', { metadata: meta }); // لا كتابة إن لم يتغير شيء
  return json({ ok: true, code });
}
