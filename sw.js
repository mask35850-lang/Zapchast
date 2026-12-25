const V='zapchast-v133';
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
