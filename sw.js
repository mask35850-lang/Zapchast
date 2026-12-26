const V='zapchast-v158';
const CORE=['./','./index.html','./fb.js?v=52','./manifest.webmanifest','./icons/icon-192.png?v=3','./icons/icon-512.png?v=3'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>clients.claim()));});
self.addEventListener('fetch',e=>{
  const r=e.request; if(r.method!=='GET'||r.url.indexOf('firestore.googleapis.com')>=0)return;
  const isPage=r.mode==='navigate'||r.url.endsWith('/')||r.url.endsWith('.html');
  if(isPage){
    // Sahifa: avval internetdan (doim yangi versiya), internet bo'lmasa keshdan
    e.respondWith(fetch(r,{cache:'no-store'}).then(res=>{if(res&&res.status===200){const cp=res.clone();caches.open(V).then(c=>c.put('./index.html',cp));}return res;})
      .catch(()=>caches.match(r).then(h=>h||caches.match('./index.html'))));
    return;
  }
  e.respondWith(caches.match(r).then(hit=>{
    const net=fetch(r).then(res=>{if(res&&(res.status===200||res.type==='opaque')){const cp=res.clone();caches.open(V).then(c=>c.put(r,cp));}return res;}).catch(()=>hit||Response.error());
    return hit||net;
  }));
});
/* Bildirishnoma (Web Push): telefonga oddiy xabar bo'lib chiqadi */
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{};}catch(x){try{d={body:e.data.text()};}catch(y){}}
  const o={body:d.body||'',icon:'./icons/icon-192.png?v=3',badge:'./icons/icon-192.png?v=3',data:{go:d.go||''}};
  if(d.tag){o.tag=d.tag;o.renotify=true;}
  e.waitUntil(self.registration.showNotification(d.title||'CarMart',o));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();const go=(e.notification.data||{}).go||'';
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
    for(const c of cs){if('focus' in c){try{c.postMessage({push:go});}catch(x){}return c.focus();}}
    return clients.openWindow('./'+(go?'#go='+go:''));
  }));
});
