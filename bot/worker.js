// ZAPCHAST BOZOR — Telegram xabar serveri (Cloudflare Worker)
// Kerak: Secret  TOKEN  (BotFather bergan token)
//        KV binding SUBS
const PROJECT = 'zapchast-81dfc';
const BOT = 'zapchastbazar_bot';
const API_KEY = 'AIzaSyAqS5EDh4ZZ4N0v3b3p_MvLuteuHyhDLIc'; // Firebase ochiq kaliti (maxfiy emas)
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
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

// Firebase hisobini tekshirish (ilovadan kelgan "token" haqiqiymi)
async function whoIs(token) {
  if (!token || typeof token !== 'string' || token.length > 4000) return null;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }) });
  if (!r.ok) return null;
  const j = await r.json();
  return (j.users && j.users[0]) || null;
}
async function dayLimit(env, key, max) {
  const k = 'lim:' + key + ':' + new Date().toISOString().slice(0, 10);
  const n = Number(await env.SUBS.get(k) || 0);
  if (n >= max) return false;
  await env.SUBS.put(k, String(n + 1), { expirationTtl: 60 * 60 * 26 });
  return true;
}

// Ovozni matnga aylantirish (o'zbekcha ham)
async function stt(env, b) {
  if (!env.AI) return { ok: false, e: 'AI sozlanmagan' };
  const u = await whoIs(b.token);
  if (!u || !u.email) return { ok: false, e: 'auth' };
  if (typeof b.audio !== 'string' || b.audio.length < 1000 || b.audio.length > 6000000) return { ok: false, e: 'audio' };
  if (!(await dayLimit(env, 'stt:' + u.localId, 300))) return { ok: false, e: 'limit' };
  const lang = ['uz', 'ru', 'en'].includes(b.lang) ? b.lang : 'uz';
  const prompt = lang === 'ru' ? 'Долг, сумма, тысяч, миллион, телефон, тормозные колодки, фильтр.' : "Qarz, so'm, ming, million, telefon, tormoz kolodka, filtr, Akmal aka, uchun.";
  const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: b.audio, language: lang, initial_prompt: prompt, vad_filter: true });
  return { ok: true, text: ((r && r.text) || '').trim() };
}

// Haridor chatga yozsa — do'kon Telegram'iga xabar
async function chatMsg(env, b) {
  if (!okId(String(b.tid || '').replace('__', '_'))) return { ok: false, e: 'bad id' };
  const r = await fetch(`${FS}/threads/${b.tid}`, { headers: { Authorization: 'Bearer ' + b.token } });
  if (!r.ok) return { ok: false, e: 'no thread' };
  const d = await r.json(), th = {};
  for (const k in (d.fields || {})) th[k] = fv(d.fields[k]);
  if (th.lastFrom !== 'cust' || !okId(th.shopId)) return { ok: true, skip: 1 };
  const chat = await env.SUBS.get('shop:' + th.shopId);
  if (!chat) return { ok: false, e: 'not linked' };
  const gap = 'cm:' + b.tid;
  if (await env.SUBS.get(gap)) return { ok: true, throttled: 1 };
  await env.SUBS.put(gap, '1', { expirationTtl: 60 });
  const t = `💬 <b>Yangi xabar</b>\n\n👤 ${esc(th.custName || 'Haridor')}${th.custPhone ? ' · ' + esc(th.custPhone) : ''}\n\n«${esc(String(th.last || '').slice(0, 300))}»\n\nIlovada 💬 bo'limida javob bering.`;
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
  return { ok: !!res.ok };
}

// Admin: TOP so'rovi kelganda admin Telegram'iga xabar
const ADMIN_EMAIL = '998999980585@zapchast.app';
async function adminLink(env, b) {
  const u = await whoIs(b.token);
  if (!u || String(u.email || '').toLowerCase() !== ADMIN_EMAIL) return { ok: false, e: 'no' };
  await env.SUBS.put('admin', u.localId);
  return { ok: true, linked: !!(await env.SUBS.get('shop:' + u.localId)) };
}
async function topReq(env, b) {
  if (!okId(b.rid)) return { ok: false, e: 'bad id' };
  const u = await whoIs(b.token);
  if (!u) return { ok: false, e: 'auth' };
  const r = await fetch(`${FS}/topRequests/${b.rid}`, { headers: { Authorization: 'Bearer ' + b.token } });
  if (!r.ok) return { ok: false, e: 'no req' };
  const d = await r.json(), q = {};
  for (const k in (d.fields || {})) q[k] = fv(d.fields[k]);
  if (q.shopId !== u.localId || q.status !== 'pending') return { ok: false, e: 'bad req' };
  const adm = await env.SUBS.get('admin');
  const chat = adm && await env.SUBS.get('shop:' + adm);
  if (!chat) return { ok: false, e: 'admin not linked' };
  const sent = 'tr:' + b.rid;
  if (await env.SUBS.get(sent)) return { ok: true, dup: true };
  const part = q.kind === 'part';
  let t = `💳 <b>Yangi TOP so'rov</b> — ${part ? 'TOP tovar' : 'Do\'kon TOP'}\n\n` +
    `🏪 ${esc(q.shopName)}\n📞 ${esc(q.phone)}` +
    (part && q.partName ? `\n🔧 ${esc(String(q.partName).slice(0, 80))}` : '') +
    `\n💰 <b>${sum(q.amount)} so'm</b> · ${Number(q.days) || 0} kun` +
    (q.note ? `\n📝 ${esc(String(q.note).slice(0, 300))}` : '') +
    `\n\nIlovada: Profil → Admin panel → So'rovlar`;
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
  if (res.ok) await env.SUBS.put(sent, '1', { expirationTtl: 60 * 60 * 24 * 30 });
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
    if ((url.pathname === '/stt' || url.pathname === '/chatmsg') && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      try { return J(url.pathname === '/stt' ? await stt(env, b) : await chatMsg(env, b)); } catch (e) { return J({ ok: false, e: String(e && e.message || e).slice(0, 200) }); }
    }
    if ((url.pathname === '/adminlink' || url.pathname === '/topreq') && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      try { return J(url.pathname === '/topreq' ? await topReq(env, b) : await adminLink(env, b)); } catch (e) { return J({ ok: false, e: String(e && e.message || e).slice(0, 200) }); }
    }
    if (url.pathname === '/status') {
      const s = url.searchParams.get('shop');
      return J({ linked: okId(s) && !!(await env.SUBS.get('shop:' + s)) });
    }
    return ok('ZAPCHAST BOZOR bot serveri ishlayapti ✓');
  }
};
