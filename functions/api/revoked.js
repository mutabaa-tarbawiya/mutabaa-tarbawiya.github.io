// لائحة الإلغاءات (Cloudflare Pages Function + KV باسم REVOKED)
// GET: اللائحة الحالية · POST: لائحة جديدة موقّعة بمفتاح البائع الخاص (من أداة الترخيص). لا رموز وصول ولا أسرار هنا.
const PUB = { kty: 'EC', crv: 'P-256', x: '2tdUqo_11pKyLBbkwNHdRuy_x05aVd_TdTkJZcG1v8M', y: '3HFejo-eGAB89UkadKmDRMi8pUwaPdOAiuDTijJhZIk' };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function onRequestOptions() { return new Response(null, { status: 204, headers: cors }); }

export async function onRequestGet({ env }) {
  const kv = env.REVOKED || env.KV_BINDING;
  if (!kv) return json({ error: 'kv' }, 503);
  const cur = JSON.parse((await kv.get('list')) || '{"list":[],"at":0}');
  return json({ revoked: cur.list, at: cur.at });
}

export async function onRequestPost({ request, env }) {
  if (!(env.REVOKED || env.KV_BINDING)) return json({ error: 'kv' }, 503);
  let body; try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  const { payload, sig } = body || {};
  if (typeof payload !== 'string' || typeof sig !== 'string' || payload.length > 200000) return json({ error: 'bad' }, 400);
  const key = await crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  let ok = false; try { ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), new TextEncoder().encode(payload)); } catch { ok = false; }
  if (!ok) return json({ error: 'sig' }, 403);
  const p = JSON.parse(payload);
  if (!Array.isArray(p.list) || typeof p.at !== 'number' || Math.abs(Date.now() - p.at) > 10 * 60 * 1000) return json({ error: 'stale' }, 400);
  const cur = JSON.parse((await (env.REVOKED || env.KV_BINDING).get('list')) || '{"at":0}');
  if (p.at <= cur.at) return json({ error: 'old' }, 409); // لا تُعاد لائحة أقدم
  const list = [...new Set(p.list.filter((x) => typeof x === 'string' && /^[0-9a-f]{8}$/.test(x)))].slice(0, 20000);
  await (env.REVOKED || env.KV_BINDING).put('list', JSON.stringify({ list, at: p.at }));
  return json({ ok: true, n: list.length });
}
