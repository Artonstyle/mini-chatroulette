"use strict";
const crypto=require("node:crypto");
module.exports=function attachRunnerRanking(app,{url,apikey,token,addressOf,blocked=()=>false,now=Date.now,fetcher=globalThis.fetch}){
 const tickets=new Map(),limits=new Map(),TTL=2*60*60*1000;
 const hash=v=>crypto.createHash("sha256").update("galaxy-runner:"+v).digest("hex");
 const validId=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
 const cleanName=v=>typeof v==="string"?v.normalize("NFKC").trim().replace(/\s+/gu," "):"";
 async function store(action,data){
   const r=await fetcher(url,{method:"POST",headers:{"content-type":"application/json",apikey,"x-galaxy-stats-token":token},body:JSON.stringify({action,data}),signal:AbortSignal.timeout(9000)});
   if(!r.ok)throw Error("ranking storage unavailable");
   return r.json();
 }
 function limit(key,max){
   const at=now();for(const [k,v] of limits)if(v.until<=at)limits.delete(k);
   let entry=limits.get(key);if(!entry){if(limits.size>=10000)return false;entry={n:0,until:at+60000};limits.set(key,entry)}
   return ++entry.n<=max;
 }
 app.post("/api/runner-ranking",async(req,res)=>{
   res.set("Cache-Control","no-store");
   let origin;try{origin=new URL(req.headers.origin)}catch{return res.sendStatus(403)}
   if(origin.host!==req.headers.host||!["https:","http:"].includes(origin.protocol)||req.get("x-galaxy-runner")!=="1"||(req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return res.sendStatus(403);
   const b=req.body||{},action=b.action;
   if(!validId(b.player)||!["start","submit","list","delete"].includes(action))return res.status(400).json({error:"invalid"});
   const ip=addressOf(req),player=hash(b.player);
   if(blocked(ip)||!limit("ip:"+ip,100)||!limit("player:"+player,40))return res.status(429).json({error:"limit"});
   if(!token)return res.status(503).json({error:"unavailable"});
   try{
    if(action==="start"){
     const at=now();for(const [k,v] of tickets)if(at-v.started>TTL)tickets.delete(k);
     if(tickets.size>=5000)return res.status(503).json({error:"busy"});
     const ticket=crypto.randomBytes(24).toString("hex");
     tickets.set(ticket,{player,started:at});
     return res.json({ticket});
    }
    if(action==="list"){
     if(!["day","week","all"].includes(b.period))return res.status(400).json({error:"period"});
     return res.json(await store(action,{player,period:b.period}));
    }
    if(action==="delete"){
     for(const [k,v] of tickets)if(v.player===player)tickets.delete(k);
     return res.json(await store(action,{player}));
    }
    const t=tickets.get(b.ticket),seconds=t?(now()-t.started)/1000:0;
    const nickname=cleanName(b.nickname),score=b.score,crystals=b.crystals,elapsed=b.elapsed;
    // Basic plausibility bounds; score is still client-reported, not an authoritative simulation.
    if(!t||t.player!==player||seconds<0||seconds>TTL/1000||!Number.isFinite(elapsed)||elapsed<.5||elapsed>seconds+1.5||
       !Number.isSafeInteger(score)||score<1||score>2000000||!Number.isSafeInteger(crystals)||crystals<0||crystals>50000||
       crystals>Math.ceil(elapsed*6+8)||score<crystals*25||score-crystals*25>Math.ceil(elapsed*84+5)||
       nickname.length<2||nickname.length>24||!/^[\p{L}\p{N} _.-]+$/u.test(nickname))return res.status(400).json({error:"invalid result"});
    tickets.delete(b.ticket);
    try{return res.json(await store(action,{player,nickname,score,crystals}))}
    catch(e){if(now()-t.started<TTL)tickets.set(b.ticket,t);throw e}
   }catch{return res.status(503).json({error:"unavailable"})}
 });
};
