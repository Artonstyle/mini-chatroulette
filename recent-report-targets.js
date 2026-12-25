"use strict";
// Bounded, temporary moderation references. No raw IPs or conversation contents.
function createRecentReportTargets({ttlMs=86400000,max=2048,now=Date.now}={}){
 const entries=new Map();
 function prune(){const t=now();for(const [id,v] of entries)if(v.until<=t)entries.delete(id);}
 return {
  set(id,hash){if(typeof id!=="string")return;prune();entries.delete(id);while(entries.size>=max)entries.delete(entries.keys().next().value);entries.set(id,{hash:typeof hash==="string"&&/^[a-f0-9]{64}$/.test(hash)?hash:null,until:now()+ttlMs});},
  get(id){const entry=entries.get(id);if(!entry)return null;if(entry.until<=now()){entries.delete(id);return null;}return {hash:entry.hash};},
  delete(id){entries.delete(id);}
 };
}
module.exports={createRecentReportTargets};
