// ZAPCHAST BOZOR — Telegram xabar serveri (Cloudflare Worker)
// Kerak: Secret  TOKEN  (BotFather bergan token)
//        KV binding SUBS
const PROJECT = 'zapchast-81dfc';
const BOT = 'zapchastbazar_bot';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', ...CORS } });
const ok = (t) => new Response(t, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

async function hookSecret(env) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('zp:' + env.TOKEN));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
// Firestore REST qiymatini oddiy JS ga
function fv(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fv);
  if ('mapValue' in v) { const o = {}; for (const k in (v.mapValue.fields || {})) o[k] = fv(v.mapValue.fields[k]); return o; }
  return null;
}
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const sum = n => Number(n || 0).toLocaleString('ru-RU').replace(/ /g, ' ');
const okId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(s);

async function notify(env, shopId, orderId) {
  if (!okId(shopId) || !okId(orderId)) return { ok: false, e: 'bad id' };
  const chat = await env.SUBS.get('shop:' + shopId);
  if (!chat) return { ok: false, e: 'not linked' };
  const sentKey = 'sent:' + shopId + ':' + orderId;
  if (await env.SUBS.get(sentKey)) return { ok: true, dup: true };
  // zakaz haqiqatan bormi — Firestore'dan o'qiymiz (soxta xabar yuborib bo'lmaydi)
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/shops/${shopId}/rows/orders~${orderId}`;
  const r = await fetch(url);
  if (!r.ok) return { ok: false, e: 'no order' };
  const d = await r.json();
  const o = fv(d.fields && d.fields.v) || {};
  if (o.status !== 'new' || o.shopId !== shopId) return { ok: false, e: 'bad order' };
  const items = (o.items || []).map(i => `• ${esc(i.name)} × ${i.qty} — ${sum(i.price * i.qty)}`).join('\n');
  let t = `🛒 <b>Yangi zakaz!</b> #${esc(orderId.slice(-6).toUpperCase())}\n\n` +
    `👤 ${esc(o.name)}\n📞 ${esc(o.phone)}\n\n${items}\n\n💰 <b>Jami: ${sum(o.total)} so'm</b>`;
  if (o.delivery) t += `\n🚚 Yetkazib berish${o.addr ? ': ' + esc(o.addr) : ''}`;
  if (o.note) t += `\n📝 ${esc(o.note)}`;
  t += `\n\nIlovada «Zakazlar» bo'limida ko'ring.`;
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
  if (res.ok) await env.SUBS.put(sentKey, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return { ok: !!res.ok };
}

async function onUpdate(env, u) {
  const m = u.message; if (!m || !m.text) return;
  const chat = m.chat.id, txt = m.text.trim();
  if (txt.startsWith('/start')) {
    const uid = txt.split(/\s+/)[1];
    if (okId(uid)) {
      await env.SUBS.put('shop:' + uid, String(chat));
      await tg(env, 'sendMessage', { chat_id: chat, text: '✅ Do\'koningiz ulandi!\n\nEndi yangi zakaz kelishi bilan shu yerga xabar keladi.\n\nO\'chirish uchun: /stop ' + uid });
    } else {
      await tg(env, 'sendMessage', { chat_id: chat, text: 'Assalomu alaykum! Bu ZAPCHAST BOZOR bildirishnoma boti.\n\nUlash uchun ilovada: Profil → «Telegram\'ni ulash» tugmasini bosing.' });
    }
  } else if (txt.startsWith('/stop')) {
    const uid = txt.split(/\s+/)[1];
    if (okId(uid) && (await env.SUBS.get('shop:' + uid)) === String(chat)) {
      await env.SUBS.delete('shop:' + uid);
      await tg(env, 'sendMessage', { chat_id: chat, text: 'Bildirishnomalar o\'chirildi.' });
    }
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (!env.TOKEN || !env.SUBS) return ok('⚠️ TOKEN yoki SUBS sozlanmagan. Yo\'riqnomaga qarang.');

    if (url.pathname === '/setup') {
      const want = url.origin + '/hook';
      const info = await tg(env, 'getWebhookInfo', {});
      if (info.ok && info.result && info.result.url === want && url.searchParams.get('force') !== '1')
        return ok('<h2>✅ Tayyor! Bot allaqachon ulangan.</h2><p>Bu oynani yopishingiz mumkin.</p>');
      let res;
      for (let i = 0; i < 4; i++) {
        res = await tg(env, 'setWebhook', { url: want, secret_token: await hookSecret(env), allowed_updates: ['message'] });
        if (res.ok || res.error_code !== 429) break;
        await new Promise(r => setTimeout(r, ((res.parameters && res.parameters.retry_after) || 1) * 1000 + 300));
      }
      return ok(res.ok ? '<h2>✅ Tayyor! Bot ulandi.</h2><p>Bu oynani yopishingiz mumkin.</p>' : '<h2>❌ Xato</h2><pre>' + esc(JSON.stringify(res)) + '</pre>');
    }
    if (url.pathname === '/hook' && req.method === 'POST') {
      if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await hookSecret(env)) return new Response('no', { status: 403 });
      try { await onUpdate(env, await req.json()); } catch (e) {}
      return new Response('ok');
    }
    if (url.pathname === '/notify' && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      return J(await notify(env, b.shopId, b.orderId));
    }
    if (url.pathname === '/status') {
      const s = url.searchParams.get('shop');
      return J({ linked: okId(s) && !!(await env.SUBS.get('shop:' + s)) });
    }
    return ok('ZAPCHAST BOZOR bot serveri ishlayapti ✓');
  }
};
