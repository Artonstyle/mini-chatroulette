"use strict";
const crypto=require("node:crypto");
const net=require("node:net");
function createAdminStore({url,token,apikey,fetchImpl=globalThis.fetch}) {
 const enabled=typeof token==="string"&&/^[a-f0-9]{64}$/.test(token);
 async function call(action,data={}) {
  if(!enabled)throw new Error("Moderationsspeicher nicht konfiguriert");
  const res=await fetchImpl(url,{method:"POST",headers:{"Content-Type":"application/json","apikey":apikey,"x-galaxy-stats-token":token},body:JSON.stringify({action,data}),signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw new Error("Moderationsspeicher nicht erreichbar");
  return res.json();
 }
 function hash(kind,value){if(!enabled)throw new Error("Moderationsspeicher nicht konfiguriert");return crypto.createHmac("sha256",token).update(kind+"\0"+value).digest("hex");}
 function addressHash(address){return typeof address==="string"&&net.isIP(address)?hash("moderation-address",address):null;}
 return {enabled,call,hash,addressHash};
}
module.exports={createAdminStore};
