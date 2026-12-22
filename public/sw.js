'use strict';
const SHELL='vt-gigaam-RELEASE_ID';
const PATHS=['/index.html','ENGINE_PATH','/manifest.json','/icon-192.svg','/icon-512.svg'];
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const store=await caches.open(SHELL);
    await store.addAll(PATHS.map(path=>new Request(path,{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    // Only retire old interface versions. Model blocks have their own content-addressed store.
    for(const key of await caches.keys()){
      if(key.startsWith('vt-') && key!==SHELL)await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const req=event.request;
  const u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==self.location.origin)return;
  const path=['/','/gigaam.html','/themes.html'].includes(u.pathname)?'/index.html':u.pathname;
  if(!PATHS.includes(path))return;
  event.respondWith((async()=>{
    try{
      const cached=await (await caches.open(SHELL)).match(path);
      if(cached)return cached;
    }catch{}
    return fetch(req);
  })());
});
