"use strict";
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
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
