"use strict";
const crypto = require("node:crypto");
const https = require("node:https");

// Pilot only: keys and scheduled notifications are kept in memory.
module.exports = function createPushPilot() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = publicKey.export({ format: "jwk" });
    const key = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x,"base64url"), Buffer.from(jwk.y,"base64url")]).toString("base64url");
    const pending = new Map(), recent = new Map();
    let windowAt = 0, windowCount = 0, inflight = 0;
    function parse(endpoint) {
        if(typeof endpoint !== "string" || endpoint.length > 2048) return null;
        try {
            const url = new URL(endpoint);
            if(url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) return null;
            if(url.hostname === "fcm.googleapis.com" && /^\/(?:fcm\/send|wp)\/[A-Za-z0-9_:%.-]+$/.test(url.pathname)) return url;
            if(url.hostname === "updates.push.services.mozilla.com" && /^\/wpush\/v[12]\/[A-Za-z0-9_-]+$/.test(url.pathname)) return url;
            if(url.hostname === "web.push.apple.com" && /^\/[A-Za-z0-9_./-]+$/.test(url.pathname)) return url;
        } catch {}
        return null;
    }
    function deliver(url) {
        return new Promise(resolve => {
            const encode = o => Buffer.from(JSON.stringify(o)).toString("base64url");
            const data = encode({typ:"JWT",alg:"ES256"})+"."+encode({aud:url.origin,exp:Math.floor(Date.now()/1000)+3600,sub:"https://galaxy-chatroulette.de"});
            const sig = crypto.sign("sha256",Buffer.from(data),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
            const req = https.request(url,{method:"POST",headers:{Authorization:"vapid t="+data+"."+sig+", k="+key,TTL:"60",Urgency:"high","Content-Length":"0"}},res=>{
                res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 300);
            });
            req.setTimeout(8000,()=>req.destroy());
            req.on("error",()=>resolve(false));
            req.end();
        });
    }
    function schedule(id, endpoint, reply) {
        const url = parse(endpoint), now = Date.now();
        if(!url) return "Dieser Browser-Push-Dienst wird im Test noch nicht unterstützt.";
        for(const [k,v] of recent) if(now-v>=60000)recent.delete(k);
        if(now-windowAt >=60000){windowAt=now;windowCount=0;}
        if(pending.has(id)||recent.has(id)||windowCount>=10||pending.size+inflight>=10)return "Bitte warte eine Minute, bevor du erneut testest.";
        windowCount++;recent.set(id,now);
        const timer=setTimeout(async()=>{
            pending.delete(id);inflight++;
            let ok=false;
            try{ok=await deliver(url);}catch{}finally{inflight--;}
            reply(ok);
        },10000);
        timer.unref?.();
        pending.set(id,timer);
        return "";
    }
    function cancel(id){const timer=pending.get(id);if(timer){clearTimeout(timer);pending.delete(id);}}
    function close(){for(const id of pending.keys())cancel(id);}
    return {key,schedule,cancel,close};
};
