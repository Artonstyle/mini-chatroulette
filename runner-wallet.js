"use strict";
const crypto=require("node:crypto");
const {createRun,seededRandom,STEP}=require("./public/runner-engine.js");
const MAX_TICKS=60*60*30, MIN_TICKS=60*30, TTL=2*60*60*1000;
const validId=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
function verifyRun(seed,ticks,actions,partial=false){
 if(!Number.isSafeInteger(ticks)||ticks<MIN_TICKS||ticks>MAX_TICKS||!Array.isArray(actions)||actions.length>12000)return null;
 let prev=-1,same=0;
 for(const a of actions){
  if(!Array.isArray(a)||a.length!==2||!Number.isSafeInteger(a[0])||a[0]<0||a[0]>=ticks||a[0]<prev||!["left","right","jump","slide"].includes(a[1]))return null;
  same=a[0]===prev?same+1:1;if(same>8)return null;prev=a[0];
 }
 const s=createRun(seededRandom(seed));let cursor=0;
 for(let tick=0;tick<ticks;tick++){
  while(cursor<actions.length&&actions[cursor][0]===tick)s.action(actions[cursor++][1]);
  s.step(STEP);if(s.dead&&tick!==ticks-1)return null;
 }
 if((!partial&&!s.dead)||s.crystals<50||cursor!==actions.length)return null;
 return {dead:s.dead,score:s.score,crystals:s.crystals,reward:Math.min(100,Math.floor(s.crystals/50))};
}
module.exports=function attach(app,{url,apikey,token,addressOf,blocked=()=>false,now=Date.now,fetcher=globalThis.fetch,tvAuth=null}){
 const tickets=new Map(),limits=new Map();
 function prune(map,check){for(const [k,v] of map)if(check(v))map.delete(k)}
 function rate(key,max,at){let r=limits.get(key);if(!r||r.until<=at){if(limits.size>=10000)return false;r={n:0,until:at+60000};limits.set(key,r)}return ++r.n<=max}
 async function store(action,data){
  const r=await fetcher(url,{method:"POST",headers:{"content-type":"application/json",apikey,"x-galaxy-stats-token":token},body:JSON.stringify({action,data}),signal:AbortSignal.timeout(9000)});
  if(!r.ok)throw Error("wallet unavailable");return r.json();
 }
 app.post(["/api/runner-wallet","/api/runner-tv/wallet"],async(req,res)=>{
  res.set("Cache-Control","no-store");
  const b=req.body||{},action=b.action;
  if(req.path==="/api/runner-tv/wallet"){
   const auth=tvAuth&&tvAuth(b.token);if(!auth||!["start","progress","balance"].includes(action))return res.sendStatus(403);
   b.player=auth.player;
  }else{
   let origin;try{origin=new URL(req.headers.origin)}catch{return res.sendStatus(403)}
   if(origin.host!==req.headers.host||!["http:","https:"].includes(origin.protocol)||req.get("x-galaxy-runner")!=="1"||(req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return res.sendStatus(403);
  }
  if(!validId(b.player)||!["start","claim","progress","balance"].includes(action))return res.status(400).json({error:"invalid"});
  const player=crypto.createHash("sha256").update("galaxy-wallet:"+b.player).digest("hex"),ip=addressOf(req),at=now();
  prune(limits,x=>x.until<=at);
  if(blocked(ip)||!rate("ip:"+ip,100,at)||!rate("p:"+player,40,at))return res.status(429).json({error:"limit"});
  if(!token)return res.status(503).json({error:"unavailable"});
  try{
   if(action==="balance")return res.json(await store(action,{player}));
   prune(tickets,x=>at-x.started>TTL);
   if(action==="start"){
    if(tickets.size>=5000)return res.status(503).json({error:"busy"});
    // Keep a few recent runs so a previous end-of-run submission can finish while a new run starts.
    const pending=[...tickets].filter(([,v])=>v.player===player&&!v.closed&&!v.busy);
    while(pending.length>=5)tickets.delete(pending.shift()[0]);
    const ticket=crypto.randomBytes(24).toString("hex"),seed=crypto.randomBytes(4).readUInt32LE();
    tickets.set(ticket,{player,seed,started:at});return res.json({ticket,seed});
   }
   const t=tickets.get(b.ticket);
   if(!t||t.player!==player||at-t.started>TTL||t.busy||!Number.isSafeInteger(b.ticks)||b.ticks*STEP>(at-t.started)/1000+1.5)return res.status(400).json({error:"invalid run"});
   if(!Array.isArray(b.actions)||b.actions.length>12000||b.ticks<MIN_TICKS||b.ticks>MAX_TICKS)return res.status(400).json({error:"invalid run"});
   // Commit to the previously verified input prefix; later claims cannot rewrite history.
   const digest=v=>crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
   if(t.checkpoint){
    const c=t.checkpoint;
    if(b.ticks<c.ticks||digest(b.actions.filter(a=>Array.isArray(a)&&a[0]<c.ticks))!==c.hash)return res.status(400).json({error:"changed history"});
    if(t.closed&&b.ticks!==c.ticks)return res.status(400).json({error:"run ended"});
    if(b.ticks===c.ticks&&t.result)return res.json(t.result);
   }
   if(!rate("claim:"+ip,20,at))return res.status(429).json({error:"limit"});
   const verified=verifyRun(t.seed,b.ticks,b.actions,action==="progress");
   if(!verified)return res.status(400).json({error:"invalid run"});
   t.checkpoint={ticks:b.ticks,hash:digest(b.actions)};
   t.closed=verified.dead;
   t.result=null;t.busy=true;
   try{t.result=await store("claim",{player,run:b.ticket,crystals:verified.crystals,reward:verified.reward,live:true});return res.json(t.result)}
   finally{t.busy=false}
  }catch{return res.status(503).json({error:"unavailable"})}
 });
};
module.exports.verifyRun=verifyRun;

