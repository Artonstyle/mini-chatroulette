"use strict";
self.addEventListener("install",function(e){e.waitUntil(self.skipWaiting());});
self.addEventListener("push",function(e){
  e.waitUntil(self.registration.showNotification("Arton TV Push",{body:"Echter TV-Push angekommen!",tag:"arton-tv-test",renotify:true,silent:false}));
});
self.addEventListener("notificationclick",function(e){e.notification.close();});
