"use strict";
const id=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const MAX=1000000;
function parse(body){
 const b=body||{};
 if(b.action==="list"){
  const q=typeof b.q==="string"?b.q.trim().toLowerCase():"",offset=b.offset??0;
  if(!/^[a-f0-9]{0,64}$/.test(q)||!Number.isSafeInteger(offset)||offset<0||offset>100000)return null;
  return {action:"list",data:{q,offset}};
 }
 if(!id(b.player))return null;
 if(b.action==="history")return {action:"history",data:{player:b.player}};
 if(b.action!=="adjust")return null;
 const reason=typeof b.reason==="string"?b.reason.trim():"";
 if(!["add","subtract","set"].includes(b.mode)||!Number.isSafeInteger(b.amount)||b.amount<0||b.amount>MAX||(b.amount===0&&b.mode!=="set")||!Number.isSafeInteger(b.expectedBalance)||b.expectedBalance<0||!uuid(b.requestId)||reason.length<2||reason.length>200)return null;
 return {action:"adjust",data:{player:b.player,mode:b.mode,amount:b.amount,expectedBalance:b.expectedBalance,requestId:b.requestId,reason}};
}
module.exports=function attach(app,{requireAdmin,url,apikey,token,fetcher=globalThis.fetch}){
 app.post("/admin/runner-wallet",requireAdmin,async(req,res)=>{
  res.set("Cache-Control","no-store");
  // Only authenticated same-origin dashboard requests may reach the privileged storage API.
  let origin;try{origin=new URL(req.headers.origin)}catch{return res.status(403).json({error:"Nicht autorisiert"})}
  if(origin.host!==req.headers.host||!["https:","http:"].includes(origin.protocol)||(req.get("sec-fetch-site")&&req.get("sec-fetch-site")!=="same-origin"))return res.status(403).json({error:"Nicht autorisiert"});
  const data=parse(req.body);if(!data)return res.status(400).json({error:"Ungültige Eingabe"});
  if(!token)return res.status(503).json({error:"Guthabenverwaltung momentan nicht verfügbar"});
  try{
   const r=await fetcher(url,{method:"POST",headers:{"content-type":"application/json",apikey,"x-galaxy-stats-token":token},body:JSON.stringify(data),signal:AbortSignal.timeout(9000)});
   if(!r.ok)throw Error("storage");
   const result=await r.json();return res.json(result);
  }catch{return res.status(503).json({error:"Guthabenverwaltung momentan nicht verfügbar. Bitte neu laden, bevor du erneut änderst."})}
 });
};
module.exports.parse=parse;
