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

// ================= Web Push (telefonga oddiy bildirishnoma, Telegramsiz) =================
// Kalitlar birinchi chaqiruvda o'zi yaratiladi va KV'da saqlanadi (SUBS: 'vapid').
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64 = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
function pushHostOk(ep) { try { const u = new URL(ep); return u.protocol === 'https:' && PUSH_HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h)); } catch (e) { return false; } }
async function vapid(env) {
  let v = await env.SUBS.get('vapid', 'json');
  if (v && v.jwk && v.pub) return v;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  v = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
  await env.SUBS.put('vapid', JSON.stringify(v));
  return v;
}
async function vapidAuth(env, endpoint) {
  const v = await vapid(env), enc = new TextEncoder();
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:carmart@zapchast.app' })));
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
// RFC 8291 (aes128gcm)
async function pushEncrypt(sub, text) {
  const enc = new TextEncoder(), ua = ub64(sub.p), auth = ub64(sub.a);
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, kp.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([as.length]), as, ct);
}
async function pushSubs(env, uid) { try { return (await env.SUBS.get('push:' + uid, 'json')) || []; } catch (e) { return []; } }
// make(ru) -> {title, body, tag, go}
async function pushTo(env, uid, make) {
  if (!okId(uid)) return { ok: false, n: 0 };
  const subs = await pushSubs(env, uid);
  if (!subs.length) return { ok: false, n: 0 };
  let sent = 0; const keep = [];
  for (const s of subs) {
    if (!pushHostOk(s.e)) continue;
    try {
      const m = make(s.l === 'ru');
      const body = await pushEncrypt(s, JSON.stringify({ title: String(m.title || 'CarMart').slice(0, 80), body: String(m.body || '').slice(0, 300), tag: m.tag || '', go: m.go || '' }));
      const r = await fetch(s.e, { method: 'POST', headers: { Authorization: await vapidAuth(env, s.e), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' }, body });
      if (r.status === 404 || r.status === 410) continue;          // obuna o'chgan — ro'yxatdan chiqaramiz
      if (r.status >= 200 && r.status < 300) sent++;
      keep.push(s);
    } catch (e) { keep.push(s); }
  }
  if (keep.length !== subs.length) { if (keep.length) await env.SUBS.put('push:' + uid, JSON.stringify(keep)); else await env.SUBS.delete('push:' + uid); }
  return { ok: sent > 0, n: sent };
}
async function pushSub(env, b) {
  const u = await whoIs(b.token);
  if (!u || !okId(u.localId)) return { ok: false, e: 'auth' };
  const uid = u.localId, s = b.sub || {}, k = s.keys || {};
  let subs = await pushSubs(env, uid);
  if (b.off) { subs = subs.filter(x => x.e !== s.endpoint); if (subs.length) await env.SUBS.put('push:' + uid, JSON.stringify(subs)); else await env.SUBS.delete('push:' + uid); return { ok: true, off: 1 }; }
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1000 || !pushHostOk(s.endpoint)) return { ok: false, e: 'bad endpoint' };
  if (typeof k.p256dh !== 'string' || typeof k.auth !== 'string' || k.p256dh.length > 200 || k.auth.length > 100) return { ok: false, e: 'bad keys' };
  try { if (ub64(k.p256dh).length !== 65 || ub64(k.auth).length < 8) return { ok: false, e: 'bad keys' }; } catch (e) { return { ok: false, e: 'bad keys' }; }
  if (!(await dayLimit(env, 'ps:' + uid, 40))) return { ok: false, e: 'limit' };
  subs = subs.filter(x => x.e !== s.endpoint);
  subs.push({ e: s.endpoint, p: k.p256dh, a: k.auth, l: b.lang === 'ru' ? 'ru' : 'uz', t: Date.now() });
  await env.SUBS.put('push:' + uid, JSON.stringify(subs.slice(-4)));   // ko'pi bilan 4 ta qurilma
  return { ok: true };
}
async function pushTest(env, b) {
  const u = await whoIs(b.token);
  if (!u || !okId(u.localId)) return { ok: false, e: 'auth' };
  if (!(await dayLimit(env, 'pt:' + u.localId, 20))) return { ok: false, e: 'limit' };
  return pushTo(env, u.localId, ru => ({ title: 'CarMart', body: ru ? 'Уведомления включены ✓ Так будут приходить новые заказы.' : "Bildirishnoma yoqildi ✓ Yangi zakazlar shunday keladi.", tag: 'test' }));
}

async function notify(env, shopId, orderId) {
  if (!okId(shopId) || !okId(orderId)) return { ok: false, e: 'bad id' };
  const chat = await env.SUBS.get('shop:' + shopId), hasPush = (await pushSubs(env, shopId)).length > 0;
  if (!chat && !hasPush) return { ok: false, e: 'not linked' };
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
  await env.SUBS.put(sentKey, '1', { expirationTtl: 60 * 60 * 24 * 30 });   // ikki marta ketmasin
  const first = (o.items || [])[0], more = (o.items || []).length - 1;
  const [res, pr] = await Promise.all([
    chat ? tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' }).catch(() => ({ ok: false })) : { ok: false },
    hasPush ? pushTo(env, shopId, ru => ({ title: ru ? '🛒 Новый заказ' : '🛒 Yangi zakaz', tag: 'o' + orderId, go: 'orders',
      body: `${o.name || ''}${first ? ' · ' + first.name + ' × ' + first.qty : ''}${more > 0 ? (ru ? ` и ещё ${more}` : ` va yana ${more} ta`) : ''} — ${sum(o.total)} ${ru ? 'сум' : "so'm"}` })).catch(() => ({ ok: false })) : { ok: false }]);
  if (!res.ok && !pr.ok) await env.SUBS.delete(sentKey);
  return { ok: !!(res.ok || pr.ok), tg: !!res.ok, push: !!pr.ok };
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

// ===== Telegram'ni ulash havolasi: faqat hisob egasi ola oladigan, imzolangan va 1 kun yashaydigan kod =====
// ko'rinishi: <tur><uid>_<muddat>_<imzo>   tur: s = do'kon, c = mijoz (o'zbekcha), r = mijoz (ruscha)
async function sign(env, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('link:' + env.TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const b = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
}
async function link(env, b) {
  const u = await whoIs(b.token);
  if (!u || !/^[A-Za-z0-9]{10,36}$/.test(u.localId)) return { ok: false, e: 'auth' };
  const body = (u.email ? 's' : b.lang === 'ru' ? 'r' : 'c') + u.localId + '_' + Math.floor(Date.now() / 60000 + 1440).toString(36);
  return { ok: true, code: body + '_' + await sign(env, body), linked: !!(await env.SUBS.get((u.email ? 'shop:' : 'cust:') + u.localId)) };
}
async function readLink(env, code) {
  const m = /^([scr])([A-Za-z0-9]{10,36})_([a-z0-9]{4,8})_([a-f0-9]{20})$/.exec(code || '');
  if (!m || parseInt(m[3], 36) < Date.now() / 60000) return null;
  if (await sign(env, m[1] + m[2] + '_' + m[3]) !== m[4]) return null;
  return { shop: m[1] === 's', ru: m[1] === 'r', uid: m[2] };
}

// ===== Mijozga xabar: zakaz holati, "Topolmadim"ga narx, do'kon chatda javob berdi =====
async function toCust(env, uid, make, pmake) {
  const v = uid && await env.SUBS.get('cust:' + uid);
  let pr = { ok: false };
  if (pmake) { try { pr = await pushTo(env, uid, pmake); } catch (e) {} }
  if (!v) return pr.ok ? { ok: true, push: true } : { ok: false, e: 'not linked' };
  const [chat, lang] = v.split('|');
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: make(lang === 'ru'), parse_mode: 'HTML' });
  if (!res.ok && res.error_code === 403) await env.SUBS.delete('cust:' + uid); // mijoz botni bloklagan
  return { ok: !!(res.ok || pr.ok), tg: !!res.ok, push: !!pr.ok };
}
async function custOrder(env, b) {
  if (!okId(b.orderId)) return { ok: false, e: 'bad id' };
  const u = await whoIs(b.token);
  if (!u || !u.email) return { ok: false, e: 'auth' };
  // holatni so'rovdan emas, serverdagi zakazning o'zidan olamiz
  const r = await fetch(`${FS}/shops/${u.localId}/rows/orders~${b.orderId}`, { headers: { Authorization: 'Bearer ' + b.token } });
  if (!r.ok) return { ok: false, e: 'no order' };
  const d = await r.json(), o = fv(d.fields && d.fields.v) || {};
  if (!['prep', 'ready', 'done', 'cancel'].includes(o.status) || !okId(o.cuid)) return { ok: true, skip: 1 };
  const sent = 'os:' + b.orderId + ':' + o.status;
  if (await env.SUBS.get(sent)) return { ok: true, dup: true };
  const no = '#' + esc(b.orderId.slice(-6).toUpperCase());
  const items = (o.items || []).slice(0, 15).map(i => `• ${esc(i.name)} × ${Number(i.qty) || 0}`).join('\n');
  const res = await toCust(env, o.cuid, ru => {
    const H = {
      prep: ru ? '🛠 <b>Заказ принят, готовим</b>' : '🛠 <b>Zakazingiz qabul qilindi, tayyorlanmoqda</b>',
      ready: o.delivery ? (ru ? '✅ <b>Заказ собран, скоро доставим</b>' : '✅ <b>Zakazingiz tayyor, tez orada yetkaziladi</b>') : (ru ? '✅ <b>Заказ готов, можно забирать</b>' : '✅ <b>Zakazingiz tayyor, olib ketishingiz mumkin</b>'),
      done: ru ? '🎉 <b>Заказ выдан. Спасибо за покупку!</b>' : '🎉 <b>Zakaz topshirildi. Xaridingiz uchun rahmat!</b>',
      cancel: ru ? '❌ <b>Заказ отменён</b>' : '❌ <b>Zakaz bekor qilindi</b>'
    };
    let t = `${H[o.status]} ${no}\n\n🏪 ${esc(o.shopName || (ru ? 'Магазин' : "Do'kon"))}\n${items}\n\n💰 ${ru ? 'Итого' : 'Jami'}: <b>${sum(o.total)} ${ru ? 'сум' : "so'm"}</b>`;
    if (o.status === 'ready' && o.pin) t += ru ? `\n\n🔐 Код получения: <b>${esc(o.pin)}</b>\nНазовите его продавцу.` : `\n\n🔐 Olib ketish kodi: <b>${esc(o.pin)}</b>\nTovarni olayotganda sotuvchiga ayting.`;
    return t;
  }, ru => ({ tag: 'o' + b.orderId, go: 'myorders', title: {
      prep: ru ? '🛠 Заказ принят' : '🛠 Zakazingiz qabul qilindi', ready: ru ? '✅ Заказ готов' : '✅ Zakazingiz tayyor',
      done: ru ? '🎉 Заказ выдан' : '🎉 Zakaz topshirildi', cancel: ru ? '❌ Заказ отменён' : '❌ Zakaz bekor qilindi' }[o.status],
    body: (o.shopName || '') + (o.status === 'ready' && o.pin ? (ru ? ' · Код получения: ' : ' · Olib ketish kodi: ') + o.pin : ' · ' + sum(o.total) + (ru ? ' сум' : " so'm")) }));
  if (res.ok) await env.SUBS.put(sent, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return res;
}
async function custOffer(env, b) {
  if (!okId(b.wid)) return { ok: false, e: 'bad id' };
  const u = await whoIs(b.token);
  if (!u || !u.email) return { ok: false, e: 'auth' };
  const au = { headers: { Authorization: 'Bearer ' + b.token } }, doc = d => { const o = {}; for (const k in (d.fields || {})) o[k] = fv(d.fields[k]); return o; };
  const [rw, ro] = await Promise.all([fetch(`${FS}/wants/${b.wid}`, au), fetch(`${FS}/wants/${b.wid}/offers/${u.localId}`, au)]);
  if (!rw.ok || !ro.ok) return { ok: false, e: 'no offer' };
  const w = doc(await rw.json()), o = doc(await ro.json());
  if (w.status !== 'open' || !okId(w.uid)) return { ok: true, skip: 1 };
  const gap = 'of:' + b.wid + ':' + u.localId;
  if (await env.SUBS.get(gap)) return { ok: true, throttled: 1 };
  const res = await toCust(env, w.uid, ru => `💰 <b>${ru ? 'Пришла цена на ваш запрос' : "So'rovingizga narx keldi"}</b>\n\n🔧 ${esc(String(w.text || '').slice(0, 200))}\n\n🏪 ${esc(o.shopName || '')}\n<b>${sum(o.price)} ${ru ? 'сум' : "so'm"}</b>` +
    (o.note ? `\n📝 ${esc(o.note)}` : '') + (o.phone ? `\n📞 ${esc(o.phone)}` : '') + `\n\n${ru ? 'Все ответы — в приложении: «Мои заказы».' : 'Hamma javoblar ilovada: «Zakazlarim».'}`,
    ru => ({ tag: 'w' + b.wid, go: 'myorders', title: ru ? '💰 Пришла цена на ваш запрос' : "💰 So'rovingizga narx keldi", body: `${o.shopName || ''} — ${sum(o.price)} ${ru ? 'сум' : "so'm"}` }));
  if (res.ok) await env.SUBS.put(gap, '1', { expirationTtl: 60 * 30 });
  return res;
}

// Haridor chatga yozsa — do'kon Telegram'iga xabar
async function chatMsg(env, b) {
  if (!okId(String(b.tid || '').replace('__', '_'))) return { ok: false, e: 'bad id' };
  const r = await fetch(`${FS}/threads/${b.tid}`, { headers: { Authorization: 'Bearer ' + b.token } });
  if (!r.ok) return { ok: false, e: 'no thread' };
  const d = await r.json(), th = {};
  for (const k in (d.fields || {})) th[k] = fv(d.fields[k]);
  if (th.lastFrom === 'shop' && okId(th.custUid)) { // do'kon javob berdi -> mijozga
    const g = 'cs:' + b.tid;
    if (await env.SUBS.get(g)) return { ok: true, throttled: 1 };
    const res = await toCust(env, th.custUid, ru => `💬 <b>${esc(th.shopName || (ru ? 'Магазин' : "Do'kon"))}</b> ${ru ? 'ответил вам' : 'sizga javob yozdi'}\n\n«${esc(String(th.last || '').slice(0, 300))}»\n\n${ru ? 'Ответьте в приложении: 💬' : "Ilovada 💬 bo'limida javob bering."}`,
      ru => ({ tag: 'c' + b.tid, go: 'chat', title: '💬 ' + (th.shopName || (ru ? 'Магазин' : "Do'kon")), body: String(th.last || '').slice(0, 140) }));
    if (res.ok) await env.SUBS.put(g, '1', { expirationTtl: 60 });
    return res;
  }
  if (th.lastFrom !== 'cust' || !okId(th.shopId)) return { ok: true, skip: 1 };
  const chat = await env.SUBS.get('shop:' + th.shopId);
  const gap = 'cm:' + b.tid;
  if (await env.SUBS.get(gap)) return { ok: true, throttled: 1 };
  await env.SUBS.put(gap, '1', { expirationTtl: 60 });
  let pr = { ok: false };
  try { pr = await pushTo(env, th.shopId, ru => ({ tag: 'c' + b.tid, go: 'chat', title: '💬 ' + (th.custName || (ru ? 'Покупатель' : 'Haridor')), body: String(th.last || '').slice(0, 140) })); } catch (e) {}
  if (!chat) return pr.ok ? { ok: true, push: true } : { ok: false, e: 'not linked' };
  const t = `💬 <b>Yangi xabar</b>\n\n👤 ${esc(th.custName || 'Haridor')}${th.custPhone ? ' · ' + esc(th.custPhone) : ''}\n\n«${esc(String(th.last || '').slice(0, 300))}»\n\nIlovada 💬 bo'limida javob bering.`;
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
  return { ok: !!(res.ok || pr.ok) };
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
  let t = `💳 <b>Yangi ${q.kind === 'plan' ? 'TARIF' : q.kind === 'banner' ? 'BANNER' : 'TOP'} so'rov</b> — ${q.kind === 'plan' ? esc(String(q.planName || 'Tarif').slice(0, 20)) + ' tarifi' : q.kind === 'banner' ? 'Bosh sahifa banneri' + (q.free ? ' (Turbo, bepul)' : '') : part ? 'TOP tovar' : 'Do\'kon TOP'}\n\n` +
    `🏪 ${esc(q.shopName)}\n📞 ${esc(q.phone)}` +
    (part && q.partName ? `\n🔧 ${esc(String(q.partName).slice(0, 80))}` : '') +
    `\n💰 <b>${sum(q.amount)} so'm</b> · ${Number(q.days) || 0} kun` +
    (q.note ? `\n📝 ${esc(String(q.note).slice(0, 300))}` : '') +
    `\n\nIlovada: Profil → Admin panel → So'rovlar`;
  const res = await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' });
  if (res.ok) await env.SUBS.put(sent, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return { ok: !!res.ok };
}

// ===== Mijoz so'rovi ("Topolmadim"): hamma do'konlarga Telegram xabar =====
async function wantNew(env, b) {
  if (!okId(b.wid)) return { ok: false, e: 'bad id' };
  const u = await whoIs(b.token);
  if (!u) return { ok: false, e: 'auth' };
  if (!(await dayLimit(env, 'want:' + u.localId, 10))) return { ok: false, e: 'limit' };
  if (await env.SUBS.get('wn:' + b.wid)) return { ok: true, dup: true };
  const r = await fetch(`${FS}/wants/${b.wid}`, { headers: { Authorization: 'Bearer ' + b.token } });
  if (!r.ok) return { ok: false, e: 'no want' };
  const d = await r.json(), w = {};
  for (const k in (d.fields || {})) w[k] = fv(d.fields[k]);
  if (w.uid !== u.localId || w.status !== 'open') return { ok: false, e: 'bad want' };
  await env.SUBS.put('wn:' + b.wid, '1', { expirationTtl: 60 * 60 * 24 * 7 });
  const t = `📣 <b>Mijoz zapchast qidiryapti</b>\n\n🔧 ${esc(String(w.text || '').slice(0, 300))}` +
    (w.car ? `\n🚗 ${esc(String(w.car).slice(0, 60))}` : '') + (w.city ? `\n📍 ${esc(String(w.city).slice(0, 40))}` : '') +
    (w.img ? '\n📷 Rasm bor' : '') + `\n\nSizda bo'lsa — ilovada narx yozing: Zakazlar → Mijozlar so'rovi`;
  const keys = [];
  let cur;
  do { const l = await env.SUBS.list({ prefix: 'shop:', cursor: cur }); keys.push(...l.keys.map(k => k.name)); cur = l.list_complete ? null : l.cursor; } while (cur && keys.length < 2000);
  // bepul tarifda bitta so'rovda ~45 ta tashqi chaqiruv — qolganlari navbat bilan cron orqali
  const own = 'shop:' + u.localId, list = keys.filter(k => k !== own);
  let sent = 0;
  for (const k of list.slice(0, 35)) { const chat = await env.SUBS.get(k); if (chat) { await tg(env, 'sendMessage', { chat_id: chat, text: t, parse_mode: 'HTML' }); sent++; } }
  if (list.length > 35) await env.SUBS.put('wq:' + b.wid, JSON.stringify({ t, rest: list.slice(35) }), { expirationTtl: 60 * 60 * 24 });
  return { ok: true, sent };
}

// ===== Kunlik hisobot: ilova bugungi natijani yuboradi, kechqurun bot xabar qiladi =====
const tzDay = (ms) => new Date((ms || Date.now()) + 5 * 3600e3).toISOString().slice(0, 10); // Toshkent
async function daySum(env, b) {
  const u = await whoIs(b.token);
  if (!u || !u.email) return { ok: false, e: 'auth' };
  const o = { d: tzDay(), n: Math.max(0, Number(b.n) || 0), sum: Number(b.sum) || 0, profit: Number(b.profit) || 0, debt: Number(b.debt) || 0, orders: Number(b.orders) || 0,
    low: Array.isArray(b.low) ? b.low.slice(0, 6).map(x => String(x).slice(0, 40)) : [], off: !!b.off, ru: b.lang === 'ru', name: String(b.name || '').slice(0, 60) };
  await env.SUBS.put('ds:' + u.localId, JSON.stringify(o), { expirationTtl: 60 * 60 * 48 });
  return { ok: true };
}
function dayText(o) {
  const R = o.ru, d = o.d.slice(8, 10) + '.' + o.d.slice(5, 7);
  let t = (R ? `📊 <b>Итог дня — ${d}</b>` : `📊 <b>Bugungi hisobot — ${d}</b>`) + (o.name ? `\n🏪 ${esc(o.name)}` : '') + '\n\n';
  t += R ? `🧾 Продаж: <b>${o.n}</b>\n💰 Выручка: <b>${sum(o.sum)} сум</b>\n📈 Прибыль: <b>${sum(o.profit)} сум</b>`
         : `🧾 Sotuvlar: <b>${o.n} ta</b>\n💰 Tushum: <b>${sum(o.sum)} so'm</b>\n📈 Foyda: <b>${sum(o.profit)} so'm</b>`;
  if (o.orders) t += R ? `\n📦 Новых заказов: ${o.orders}` : `\n📦 Yangi buyurtma: ${o.orders} ta`;
  if (o.debt) t += R ? `\n📒 Долги клиентов: ${sum(o.debt)} сум` : `\n📒 Mijozlar qarzi: ${sum(o.debt)} so'm`;
  if (o.low.length) t += (R ? '\n\n⚠️ Заканчивается: ' : '\n\n⚠️ Tugayapti: ') + o.low.map(esc).join(', ');
  return t;
}
async function cron(env) {
  let budget = 40;
  // 1) kutib qolgan "Topolmadim" xabarlari
  const wq = await env.SUBS.list({ prefix: 'wq:' });
  for (const k of wq.keys) {
    if (budget <= 0) return;
    const q = JSON.parse(await env.SUBS.get(k.name) || 'null'); if (!q) continue;
    while (q.rest.length && budget > 0) { const c = await env.SUBS.get(q.rest.shift()); if (c) { await tg(env, 'sendMessage', { chat_id: c, text: q.t, parse_mode: 'HTML' }); budget--; } }
    if (q.rest.length) await env.SUBS.put(k.name, JSON.stringify(q), { expirationTtl: 60 * 60 * 24 }); else await env.SUBS.delete(k.name);
  }
  // 2) kunlik hisobot (21:00 dan keyin, kuniga bir marta)
  const h = new Date(Date.now() + 5 * 3600e3).getUTCHours();
  if (h < 21) return;
  const day = tzDay();
  let cur;
  do {
    const l = await env.SUBS.list({ prefix: 'ds:', cursor: cur });
    for (const k of l.keys) {
      if (budget <= 0) return;
      const uid = k.name.slice(3), mark = 'dsent:' + day + ':' + uid;
      if (await env.SUBS.get(mark)) continue;
      const o = JSON.parse(await env.SUBS.get(k.name) || 'null');
      await env.SUBS.put(mark, '1', { expirationTtl: 60 * 60 * 30 });
      if (!o || o.off || o.d !== day) continue;
      const chat = await env.SUBS.get('shop:' + uid); if (!chat) continue;
      await tg(env, 'sendMessage', { chat_id: chat, text: dayText(o), parse_mode: 'HTML' }); budget--;
    }
    cur = l.list_complete ? null : l.cursor;
  } while (cur);
}

// ===== Rasm bo'yicha qidiruv: rasmdagi detal nomini aniqlash =====
async function vision(env, b) {
  if (!env.AI) return { ok: false, e: 'AI' };
  const u = await whoIs(b.token);
  if (!u) return { ok: false, e: 'auth' };
  if (typeof b.img !== 'string' || b.img.length < 500 || b.img.length > 1500000) return { ok: false, e: 'img' };
  if (!(await dayLimit(env, 'vis:' + u.localId, 40))) return { ok: false, e: 'limit' };
  const bin = atob(b.img.replace(/^data:[^,]+,/, '')), img = new Array(bin.length);
  for (let i = 0; i < bin.length; i++) img[i] = bin.charCodeAt(i);
  const prompt = 'This is a photo of a car spare part. What part is it? Answer with only the part name in English, 1-4 words (for example: brake pads, oil filter, spark plug, shock absorber, timing belt, headlight, radiator, alternator).';
  let txt = '';
  for (const m of ['@cf/llava-hf/llava-1.5-7b-hf', '@cf/unum/uform-gen2-qwen-500m']) {
    try { const r = await env.AI.run(m, { image: img, prompt, max_tokens: 30 }); txt = ((r && (r.description || r.response)) || '').trim(); if (txt) break; } catch (e) { txt = ''; }
  }
  return { ok: !!txt, text: txt.slice(0, 120) };
}

async function onUpdate(env, u) {
  const m = u.message; if (!m || !m.text) return;
  const chat = m.chat.id, txt = m.text.trim();
  if (txt.startsWith('/start')) {
    const arg = txt.split(/\s+/)[1], l = arg && await readLink(env, arg);
    if (l && l.shop) {
      await env.SUBS.put('shop:' + l.uid, String(chat));
      await tg(env, 'sendMessage', { chat_id: chat, text: '✅ Do\'koningiz ulandi!\n\nEndi yangi zakaz kelishi bilan shu yerga xabar keladi.\n\nO\'chirish uchun: /stop ' + l.uid });
    } else if (l) {
      await env.SUBS.put('cust:' + l.uid, chat + (l.ru ? '|ru' : ''));
      await tg(env, 'sendMessage', { chat_id: chat, text: l.ru ? '✅ Готово!\n\nСюда придёт сообщение, когда заказ будет готов, когда магазин назовёт цену на ваш запрос или ответит в чате.\n\nОтключить: /stop ' + l.uid
        : '✅ Ulandi!\n\nZakazingiz tayyor bo\'lganda, so\'rovingizga narx kelganda va do\'kon chatda javob berganda shu yerga xabar keladi.\n\nO\'chirish uchun: /stop ' + l.uid });
    } else {
      await tg(env, 'sendMessage', { chat_id: chat, text: arg ? 'Havola eskirgan. CarMart ilovasini yangilab, «Telegram\'ni ulash» tugmasini qayta bosing.\n\nСсылка устарела. Обновите приложение CarMart и нажмите «Подключить Telegram» ещё раз.'
        : 'Assalomu alaykum! Bu CarMart bildirishnoma boti.\n\nUlash uchun ilovada: Profil → «Telegram» tugmasini bosing.' });
    }
  } else if (txt.startsWith('/stop')) {
    const uid = txt.split(/\s+/)[1];
    for (const k of okId(uid) ? ['shop:' + uid, 'cust:' + uid] : []) {
      if (String(await env.SUBS.get(k) || '').split('|')[0] !== String(chat)) continue;
      await env.SUBS.delete(k);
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
    if (url.pathname === '/vapid') { try { return J({ ok: true, key: (await vapid(env)).pub }); } catch (e) { return J({ ok: false }); } }
    if (['/want', '/daysum', '/vision', '/link', '/custorder', '/custoffer', '/pushsub', '/pushtest'].includes(url.pathname) && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      const f = { '/want': wantNew, '/daysum': daySum, '/vision': vision, '/link': link, '/custorder': custOrder, '/custoffer': custOffer, '/pushsub': pushSub, '/pushtest': pushTest }[url.pathname];
      try { return J(await f(env, b)); } catch (e) { return J({ ok: false, e: String(e && e.message || e).slice(0, 200) }); }
    }
    if (url.pathname === '/status') {
      const s = url.searchParams.get('shop'), c = url.searchParams.get('cust');
      if (c) return J({ linked: okId(c) && !!(await env.SUBS.get('cust:' + c)) });
      return J({ linked: okId(s) && !!(await env.SUBS.get('shop:' + s)) });
    }
    return ok('CarMart bot serveri ishlayapti ✓');
  },
  async scheduled(ev, env, ctx) { if (env.TOKEN && env.SUBS) ctx.waitUntil(cron(env)); }
};
