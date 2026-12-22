"use strict";
const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");

// Community messages are relayed directly; no server-side conversation storage.
module.exports = function createCommunity({ addressOf, isBanned, onReport }) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
    const users = new Map(), names = new Map();
    const MAX_USERS = 500;
    const MAX_QUEUE = 128 * 1024;
    const safeText = (v, max) => typeof v === "string" ? Array.from(v.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>]/gu, "").replace(/\s+/gu, " ").trim()).slice(0, max).join("") : "";
    const key = name => name.normalize("NFKC").toLowerCase();
    const send = (ws, payload) => {
        if (ws?.readyState !== WebSocket.OPEN) return false;
        if (ws.bufferedAmount > MAX_QUEUE) { ws.close(1013, "Langsame Verbindung"); return false; }
        try { ws.send(JSON.stringify(payload)); return true; } catch { return false; }
    };
    const publicUser = u => ({ id:u.id, name:u.name, gender:u.gender, city:u.city, status:u.status, guest:true });
    const detailUser = u => ({...publicUser(u),age:u.age||"",interests:u.interests||"",bio:u.bio||""});
    function updateDetails(u,d){
        if(Object.hasOwn(d,"age"))u.age=typeof d.age==="string"&&/^[0-9]{2,3}$/.test(d.age)&&Number(d.age)>=18&&Number(d.age)<=120?String(Number(d.age)):"";
        if(Object.hasOwn(d,"interests"))u.interests=safeText(d.interests,80);
        if(Object.hasOwn(d,"bio"))u.bio=safeText(d.bio,160);
    }
    const blocked = (a,b) => a.blocks.has(b.id) || b.blocks.has(a.id);
    function broadcastVisible(type, user) {
        for (const other of users.values()) {
            if (other === user) continue;
            const count = users.size;
            if (!blocked(user,other)) send(other.ws,{type,user:publicUser(user),id:user.id,count});
            else send(other.ws,{type:"count",count});
        }
    }
    function unlink(ws) {
        const u=ws.communityUser;
        if (!u || users.get(u.id)!==u) return;
        users.delete(u.id);
        if (names.get(key(u.name))===u.id) names.delete(key(u.name));
        broadcastVisible("leave",u);
    }
    function chooseName(raw,id) {
        let base=safeText(raw,24);
        if (!base || /^(admin(?:istrator)?|system|moderator|support|ich|partner)(?:\d*)$/iu.test(key(base))) base="Gast"+crypto.randomInt(1000,10000);
        let name=base,n=1;
        while(names.has(key(name))&&names.get(key(name))!==id){
            const suffix=String(n++);
            name=Array.from(base).slice(0,24-suffix.length).join("")+suffix;
        }
        return name;
    }
    function targetFor(self,id) {
        if(typeof id!=="string"||id===self.id) return null;
        const target=users.get(id);
        return target && !blocked(self,target) ? target : null;
    }
    function allowed(ws, type) {
        const now=Date.now();
        if(now-ws.rate.at>=60000)ws.rate={at:now,all:0,msg:0,report:0};
        ws.rate.all++;
        if(type==="message")ws.rate.msg++;
        if(type==="report")ws.rate.report++;
        return ws.rate.all<=180&&ws.rate.msg<=45&&ws.rate.report<=5;
    }
    wss.on("connection",(ws,req)=>{
        ws.address=addressOf(req);
        ws.isAlive=true;
        ws.rate={at:Date.now(),all:0,msg:0,report:0};
        if(isBanned(ws.address)){send(ws,{type:"error",message:"Dieser Zugang ist gesperrt."});ws.close(1008);return;}
        const timeout=setTimeout(()=>{if(!ws.communityUser)ws.close(1008,"Anmeldung erforderlich");},10000);
        timeout.unref?.();
        ws.on("pong",()=>ws.isAlive=true);
        ws.on("error",()=>ws.terminate());
        ws.on("close",()=>{clearTimeout(timeout);unlink(ws);});
        ws.on("message",raw=>{
            let d;try{d=JSON.parse(raw.toString());}catch{return;}
            if(!d||typeof d.type!=="string"||!allowed(ws,d.type)){send(ws,{type:"error",message:"Zu viele Anfragen. Bitte kurz warten."});return;}
            if(isBanned(ws.address)){ws.close(1008);return;}
            if(d.type==="join"&&!ws.communityUser){
                if(!["m","f"].includes(d.gender)){send(ws,{type:"gender-required",message:"Bitte wähle Mann oder Frau, um den Textchat zu betreten."});ws.close(1008,"Geschlecht erforderlich");return;}
                if(typeof d.secret!=="string"||!/^[a-f0-9]{64}$/.test(d.secret)){ws.close(1008,"Ungültige Identität");return;}
                const id=crypto.createHash("sha256").update("community-v1:"+d.secret).digest("hex").slice(0,40);
                const old=users.get(id);
                if(users.size>=MAX_USERS&&!old){send(ws,{type:"error",message:"Textchat ist gerade voll. Bitte später erneut versuchen."});ws.close(1013);return;}
                if(old){send(old.ws,{type:"replaced"});old.ws.close(1000,"Neue Sitzung");unlink(old.ws);}
                const u={id,ws,name:chooseName(d.name,id),gender:d.gender,city:safeText(d.city,40),status:"online",blocks:new Set(Array.isArray(d.blocks)?d.blocks.filter(x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x)).slice(0,200):[])};
                updateDetails(u,d);
                ws.communityUser=u;users.set(id,u);names.set(key(u.name),id);
                clearTimeout(timeout);
                send(ws,{type:"welcome",self:detailUser(u),users:[...users.values()].filter(x=>x!==u&&!blocked(u,x)).map(publicUser),count:users.size});
                broadcastVisible("upsert",u);
                return;
            }
            const self=ws.communityUser;
            if(!self||users.get(self.id)!==self)return;
            if(d.type==="profile"){
                if(!["m","f"].includes(d.gender)){send(ws,{type:"error",message:"Bitte wähle Mann oder Frau."});return;}
                names.delete(key(self.name));
                self.name=chooseName(d.name,self.id);names.set(key(self.name),self.id);
                self.gender=d.gender;self.city=safeText(d.city,40);
                self.status=["online","away","busy"].includes(d.status)?d.status:"online";
                updateDetails(self,d);
                send(ws,{type:"profile",self:detailUser(self)});
                broadcastVisible("upsert",self);return;
            }
            if(d.type==="block"&&typeof d.to==="string"&&/^[a-f0-9]{40}$/.test(d.to)&&d.to!==self.id){
                if(self.blocks.size>=200){send(ws,{type:"error",message:"Blockierliste voll."});return;}
                self.blocks.add(d.to);
                send(ws,{type:"leave",id:d.to});const other=users.get(d.to);
                if(other)send(other.ws,{type:"leave",id:self.id});
                send(ws,{type:"blocked",id:d.to});return;
            }
            const target=targetFor(self,d.to);
            if(!target){if(d.type==="message")send(ws,{type:"failed",id:d.id,message:"Nutzer ist offline oder nicht erreichbar."});if(["profile-get","flirt"].includes(d.type))send(ws,{type:"error",message:"Nutzer ist offline oder nicht erreichbar."});return;}
            if(d.type==="profile-get"){
                send(ws,{type:"profile-detail",user:detailUser(target)});
            } else if(d.type==="flirt"){
                if(!["heart","wink"].includes(d.kind))return;
                const now=Date.now();
                if(now-(ws.lastFlirtAt||0)<10000){send(ws,{type:"error",message:"Bitte warte 10 Sekunden vor dem nächsten Flirt."});return;}
                const event={id:crypto.randomUUID(),kind:d.kind,at:now};
                if(send(target.ws,{type:"flirt",...event,from:publicUser(self)})){
                    ws.lastFlirtAt=now;
                    send(ws,{type:"flirt-sent",...event,to:target.id});
                }else send(ws,{type:"error",message:"Nutzer ist nicht erreichbar."});
            } else if(d.type==="message"){
                const text=typeof d.text==="string"?d.text.trim().slice(0,2000):"";
                if(!text||typeof d.id!=="string"||!/^[a-zA-Z0-9-]{16,64}$/.test(d.id)){send(ws,{type:"failed",id:d.id,message:"Ungültige Nachricht."});return;}
                const message={type:"message",id:d.id,from:publicUser(self),text,at:Date.now()};
                if(send(target.ws,message))send(ws,{type:"sent",id:d.id,to:target.id,at:message.at});
                else send(ws,{type:"failed",id:d.id,message:"Nutzer ist nicht erreichbar."});
            } else if(d.type==="typing"){
                send(target.ws,{type:"typing",from:self.id});
            } else if(d.type==="read"&&typeof d.id==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(d.id)){
                send(target.ws,{type:"read",from:self.id,id:d.id});
            } else if(d.type==="report"){
                const reasons=["Belästigung","Hassrede","Spam / Fake","Minderjährige Gefahr","Sonstiges"];
                const reason=reasons.includes(d.reason)?d.reason:"Sonstiges";
                onReport(self,target,reason);
                send(ws,{type:"reported"});
            }
        });
    });
    const heartbeat=setInterval(()=>{
        for(const ws of wss.clients){
            if(!ws.isAlive){ws.terminate();continue;}
            ws.isAlive=false;ws.ping();
        }
    },25000);
    heartbeat.unref?.();
    wss.on("close",()=>clearInterval(heartbeat));
    return {
        wss,count:()=>users.size,
        ban(address){for(const ws of wss.clients)if(ws.address===address)ws.close(1008,"Gesperrt");}
    };
};
