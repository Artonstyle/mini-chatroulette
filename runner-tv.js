"use strict";
const crypto=require("node:crypto");
const validPlayer=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const validSecret=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const validName=v=>typeof v==="string"&&v.length>=2&&v.length<=24&&/^[\p{L}\p{N} _.-]+$/u.test(v);
module.exports=function attachRunnerTV(app,{token,addressOf,blocked=()=>false,now=Date.now}){
 const pending=new Map(),codes=new Map(),limits=new Map(),revoked=new Map(),TTL=5*60*1000,SESSION=7*24*60*60*1000;
 const key=token?crypto.createHash("sha256").update("galaxy-tv-capability-v1:"+token).digest():null;
 const rand=()=>crypto.randomBytes(32).toString("hex");
 function prune(){const t=now();for(const [id,p] of pending)if(p.exp<=t){pending.delete(id);codes.delete(p.code)}for(const [k,v] of limits)if(v.until<=t)limits.delete(k);for(const [k,v] of revoked)if(v<=t)revoked.delete(k)}
 function rate(k,max){if(limits.size>10000&&!limits.has(k))return false;let e=limits.get(k);if(!e){e={n:0,until:now()+60000};limits.set(k,e)}return ++e.n<=max}
 function seal(data){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",key,iv);const body=Buffer.concat([cipher.update(JSON.stringify(data),"utf8"),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString("base64url")}
 function resolve(encoded){if(!key||typeof encoded!=="string"||encoded.length>1500||encoded.length<50)return null;try{const buf=Buffer.from(encoded,"base64url");const dec=crypto.createDecipheriv("aes-256-gcm",key,buf.subarray(0,12));dec.setAuthTag(buf.subarray(12,28));const data=JSON.parse(Buffer.concat([dec.update(buf.subarray(28)),dec.final()]).toString("utf8"));if(!validPlayer(data.player)||!validSecret(data.id)||!Number.isSafeInteger(data.exp)||data.exp<=now()||revoked.has(data.id))return null;return data}catch{return null}}
 function cors(req,res,next){res.set("Access-Control-Allow-Origin","*");res.set("Access-Control-Allow-Methods","POST, OPTIONS");res.set("Access-Control-Allow-Headers","Content-Type");res.set("Cache-Control","no-store");if(req.method==="OPTIONS")return res.sendStatus(204);next()}
 // Only these new TV endpoints are CORS-enabled, never existing browser APIs. No cookies are used.
 app.use("/api/runner-tv",cors);
 app.post("/api/runner-tv/pair", (req,res)=>{
   prune();const b=req.body||{},ip=addressOf(req),action=b.action;
   if(!key)return res.status(503).json({error:"unavailable"});
   if(blocked(ip)||!rate("ip:"+ip,action==="start"?12:100))return res.status(429).json({error:"limit"});
   if(action==="start"){
     if(pending.size>=500)return res.status(503).json({error:"busy"});
     let code;do{code=crypto.randomBytes(5).toString("hex").toUpperCase()}while(codes.has(code));
     const secret=rand(),exp=now()+TTL;pending.set(secret,{code,exp,cap:null});codes.set(code,secret);
     return res.json({code,secret,expiresIn:TTL/1000});
   }
   if(action==="poll"){
     if(!validSecret(b.secret)||!rate("poll:"+b.secret,40))return res.status(429).json({error:"limit"});
     const p=pending.get(b.secret);if(!p)return res.status(404).json({error:"expired"});if(!p.cap)return res.json({pending:true});
     return res.json({token:p.cap,nickname:p.nickname,expiresIn:SESSION/1000});
   }
   if(action==="confirm"){
     let origin;try{origin=new URL(req.headers.origin)}catch{return res.sendStatus(403)}
     if(origin.protocol!=="https:"||origin.host!==req.headers.host||req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin")return res.sendStatus(403);
     if(!rate("confirm:"+ip,10)||!validPlayer(b.player)||typeof b.code!=="string"||!/^([A-F0-9]{10})$/.test(b.code))return res.status(400).json({error:"invalid"});
     const id=codes.get(b.code),p=pending.get(id);if(!p||p.cap)return res.status(404).json({error:"expired"});
     const nickname=b.rank===true&&validName(b.nickname)?b.nickname:"";p.nickname=nickname;p.cap=seal({player:b.player,nickname,id:rand(),exp:now()+SESSION});codes.delete(b.code);
     return res.json({ok:true});
   }
   if(action==="disconnect"){const v=resolve(b.token);if(v&&revoked.size<10000)revoked.set(v.id,v.exp);return res.json({ok:true})}
   return res.status(400).json({error:"invalid"});
 });
 return {resolve};
};
