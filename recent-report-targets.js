"use strict";
// Bounded, temporary moderation references. No raw IPs or conversation contents.
function createRecentReportTargets({ttlMs=86400000,max=2048,now=Date.now}={}){
 const entries=new Map();
 function prune(){const t=now();for(const [id,v] of entries)if(v.until<=t)entries.delete(id);}
 return {
  set(id,hash,meta){if(typeof id!=="string")return;prune();entries.delete(id);while(entries.size>=max)entries.delete(entries.keys().next().value);entries.set(id,{hash:typeof hash==="string"&&/^[a-f0-9]{64}$/.test(hash)?hash:null,until:now()+ttlMs,...(meta?{targetName:typeof meta.targetName==='string'?meta.targetName.slice(0,40):'',reporterName:typeof meta.reporterName==='string'?meta.reporterName.slice(0,40):'',...(meta.targetProfile?{targetProfile:meta.targetProfile}:{}),...(typeof meta.targetRef==='string'?{targetRef:meta.targetRef.slice(0,64)}:{}),...(typeof meta.reporterRef==='string'?{reporterRef:meta.reporterRef.slice(0,64)}:{})}:{})});},
  get(id){const entry=entries.get(id);if(!entry)return null;if(entry.until<=now()){entries.delete(id);return null;}return {hash:entry.hash,...(Object.hasOwn(entry,'targetName')?{targetName:entry.targetName,reporterName:entry.reporterName,...(entry.targetProfile?{targetProfile:entry.targetProfile}:{}),...(entry.targetRef?{targetRef:entry.targetRef}:{}),...(entry.reporterRef?{reporterRef:entry.reporterRef}:{})}:{})};},
  delete(id){entries.delete(id);}
 };
}
module.exports={createRecentReportTargets};
