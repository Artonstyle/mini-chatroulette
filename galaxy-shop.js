"use strict";
const crypto=require("node:crypto");
const frames=new Set(["","frame-neon","frame-solar","frame-eclipse"]);
module.exports=function attachShop(app,{url,apikey,token,addressOf,blocked=()=>false,now=Date.now,fetcher=globalThis.fetch}){
 const proofKey=crypto.randomBytes(32),limits=new Map();
 function sign(guest,frame){
  if(!/^[a-f0-9]{40}$/.test(guest||"")||!frames.has(frame))return "";
  const data=Buffer.from(JSON.stringify({g:guest,f:frame,e:now()+5*60*1000})).toString("base64url");
  return data+"."+crypto.createHmac("sha256",proofKey).update(data).digest("base64url");
 }
 function verify(guest,proof){
  if(typeof proof!=="string"||proof.length>512)return null;
  const [data,mac,...rest]=proof.split(".");if(!data||!mac||rest.length||!/^[A-Za-z0-9_-]+$/.test(data)||!/^[A-Za-z0-9_-]{43}$/.test(mac))return null;
  const expected=crypto.createHmac("sha256",proofKey).update(data).digest("base64url");
  if(mac.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))return null;
  try{const p=JSON.parse(Buffer.from(data,"base64url").toString());return p.g===guest&&Number.isFinite(p.e)&&p.e>=now()&&frames.has(p.f)?p.f:null}catch{return null}
 }
 function rate(key,max,at){let r=limits.get(key);if(!r||r.until<=at){if(limits.size>=10000)return false;r={n:0,until:at+60000};limits.set(key,r)}return ++r.n<=max}
 app.post("/api/galaxy-shop",async(req,res)=>{
  res.set("Cache-Control","no-store");
  let origin;try{origin=new URL(req.headers.origin)}catch{return res.sendStatus(403)}
  if(origin.host!==req.headers.host||!["http:","https:"].includes(origin.protocol)||req.get("x-galaxy-runner")!=="1"||(req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return res.sendStatus(403);
  const b=req.body||{},action=b.action;
  if(typeof b.player!=="string"||!/^[a-f0-9]{64}$/.test(b.player)||!["state","buy","equip","unequip"].includes(action))return res.status(400).json({error:"invalid"});
  if(["buy","equip"].includes(action)&&(typeof b.item!=="string"||!/^(frame|theme)-[a-z]{3,16}$/.test(b.item)))return res.status(400).json({error:"item"});
  if(action==="unequip"&&!["frame","theme"].includes(b.category))return res.status(400).json({error:"category"});
  const player=crypto.createHash("sha256").update("galaxy-wallet:"+b.player).digest("hex"),ip=addressOf(req),at=now();
  for(const [k,v] of limits)if(v.until<=at)limits.delete(k);
  if(blocked(ip)||!rate("ip:"+ip,100,at)||!rate("p:"+player,40,at))return res.status(429).json({error:"limit"});
  if(!token)return res.status(503).json({error:"unavailable"});
  try{
   const r=await fetcher(url,{method:"POST",headers:{"content-type":"application/json",apikey,"x-galaxy-stats-token":token},body:JSON.stringify({action,data:{player,item:b.item,category:b.category}}),signal:AbortSignal.timeout(9000)});
   if(!r.ok)throw Error();const v=await r.json();return res.json({...v,frameProof:sign(b.guest,v.frame)});
  }catch{return res.status(503).json({error:"unavailable"})}
 });
 return {verify};
};
