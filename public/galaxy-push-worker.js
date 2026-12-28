"use strict";
// Only anonymous public shell documents and their static assets are stored.
const CACHE="galaxy-public-shell-v1";
const ROUTES={ "/": {source:"/app-shell/start",marker:"start"}, "/index.html":{source:"/app-shell/start",marker:"start"}, "/community.html":{source:"/app-shell/chat",marker:"chat"} };
const CORE=[
 "/style.css?v=20261001-23","/mobile-design.css?v=20261004-03",
 "/community.css?v=48","/galaxy-shop.css?v=1","/galaxy-wake.js?v=1",
 "/visit-counter.js?v=2","/age-consent.js?v=1","/report-evidence.js?v=2","/report-evidence.js?v=3",
 "/client.js?v=20261225-case-center","/meeting-layout.js?v=20261001-09","/supabase-config.js?v=20260408-01",
 "/auth.js?v=20261225-admin","/mobile-hub.js?v=20261004-01","/neon-activity.js?v=20261001-18",
 "/community.js?v=50","/runner-launch.js?v=3","/galaxy-shop.js?v=2","/manifest.webmanifest"
];
const IMAGES=["/favicon.ico","/favicon-96.png","/galaxy-icon-180.png","/galaxy-icon-192.png","/galaxy-icon-512.png","/galaxy-city-desktop.webp","/galaxy-city-mobile.webp","/cyber-city-2077.webp","/neon-street.webp","/aurora.webp","/orbit.webp","/cyber-city-2077-thumb.webp","/neon-street-thumb.webp","/aurora-thumb.webp","/orbit-thumb.webp"];
const STATIC=new Set([...CORE,...IMAGES].map(path=>new URL(path,self.location.origin).pathname));
const coldClients=new Set();
function saneAsset(url,r){
 if(!r||!r.ok||r.redirected||r.type==="opaque")return false;
 const mime=(r.headers.get("content-type")||"").toLowerCase();
 if(url.pathname.endsWith(".js"))return /javascript|ecmascript/.test(mime);
 if(url.pathname.endsWith(".css"))return mime.includes("text/css");
 if(url.pathname.endsWith(".webmanifest"))return /manifest|json|octet-stream/.test(mime);
 return mime.startsWith("image/");
}
async function shellFrom(path,cache){
 const route=ROUTES[path];
 const r=await fetch(route.source,{credentials:"omit",cache:"no-store"});
 if(!r.ok||r.redirected||!(r.headers.get("content-type")||"").includes("text/html"))throw Error("shell unavailable");
 const html=await r.text();
 if(!html.includes('name="galaxy-app-shell" content="'+route.marker+'"'))throw Error("not a Galaxy shell");
 // Store only the public document text, never original headers or Set-Cookie.
 const clean=new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8"}});
 await cache.put(path,clean.clone());return clean;
}
async function assetFrom(url,cache){
 const r=await fetch(url.href,{credentials:"omit",cache:"no-cache"});
 if(!saneAsset(url,r))throw Error("asset unavailable");
 await cache.put(url.href,r.clone());return r;
}
self.addEventListener("install",event=>event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await Promise.all([shellFrom("/",cache),shellFrom("/community.html",cache),
      ...CORE.map(p=>assetFrom(new URL(p,self.location.origin),cache))]);
    await Promise.allSettled(IMAGES.map(p=>assetFrom(new URL(p,self.location.origin),cache)));
    await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith("galaxy-public-shell-")&&key!==CACHE)await caches.delete(key);
    await self.clients.claim();
})()));
function delayed(ms){return new Promise(resolve=>setTimeout(()=>resolve(null),ms));}
self.addEventListener("fetch",event=>{
 const req=event.request,u=new URL(req.url);
 if(req.method!=="GET"||u.origin!==self.location.origin)return;
 // No API, authentication, admin, TV sender or personalized chat response is cached.
 const nav=req.mode==="navigate"&&Object.hasOwn(ROUTES,u.pathname)&&!u.search;
 const asset=STATIC.has(u.pathname)&&(!u.search||/^\?v=[a-zA-Z0-9._-]{1,60}$/.test(u.search));
 if(!nav&&!asset)return;
 if(nav){
   const key=u.pathname==="/index.html"?"/":u.pathname;
   const work=(async()=>{
     const cache=await caches.open(CACHE),cached=await cache.match(key);
     const network=fetch(req).then(async r=>{
       if(!r.ok||!(r.headers.get("content-type")||"").includes("text/html"))return {r,valid:false};
       const html=await r.clone().text();
       return {r,valid:html.includes('name="galaxy-app-shell" content="'+ROUTES[key].marker+'"')};
     }).catch(()=>null);
     const result=await (cached?Promise.race([network,delayed(1000)]):network);
     if(result?.valid){coldClients.delete(event.resultingClientId);return {response:result.r,background:shellFrom(key,cache).catch(()=>{})};}
     if(cached){
       if(event.resultingClientId)coldClients.add(event.resultingClientId);
       if(coldClients.size>100)coldClients.delete(coldClients.values().next().value);
       return {response:cached,background:network.then(result=>result?.valid?shellFrom(key,cache).catch(()=>{}):null)};
     }
     return {response:result?.r||new Response("Galaxy Chatroulette ist gerade nicht erreichbar.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}}),background:Promise.resolve()};
   })();
   event.respondWith(work.then(x=>x.response));event.waitUntil(work.then(x=>x.background));return;
 }
 const work=(async()=>{
   const cache=await caches.open(CACHE),cached=await cache.match(u.href);
   if(cached&&coldClients.has(event.clientId))return {response:cached,background:Promise.resolve()};
   const network=assetFrom(u,cache).catch(()=>null);
   const result=await (cached?Promise.race([network,delayed(900)]):network);
   return {response:result||cached||await fetch(req),background:network};
 })();
 event.respondWith(work.then(x=>x.response));event.waitUntil(work.then(x=>x.background));
});
// Existing Samsung-independent browser push behavior remains unchanged.
self.addEventListener("push",event=>{
    event.waitUntil(self.registration.showNotification("Galaxy Chatroulette", {
        body:"Deine Push-Benachrichtigung funktioniert! 🌌",
        icon:"/galaxy-icon-192.png",tag:"galaxy-push-test",
        silent:false,renotify:true,vibrate:[180,90,180]
    }));
});
self.addEventListener("notificationclick",event=>{
    event.notification.close();
    event.waitUntil((async()=>{
        const list=await self.clients.matchAll({type:"window",includeUncontrolled:true});
        const client=list.find(c=>new URL(c.url).pathname==="/community.html");
        if(client)return client.focus();
        return self.clients.openWindow("/community.html");
    })());
});
