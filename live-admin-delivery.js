"use strict";
const crypto=require("node:crypto");
// A receipt only counts if it comes back from the exact recipient socket.
function createLiveAdminDelivery({send,timeoutMs=6500,maxPending=64}){
 const pending=new Map();
 function deliver(socket,text){
  if(pending.size>=maxPending)return Promise.resolve({status:"busy"});
  const id=crypto.randomUUID();
  return new Promise(resolve=>{
   let timer;
   const finish=status=>{if(!pending.delete(id))return;clearTimeout(timer);resolve({id,status});};
   pending.set(id,{socket,finish});
   timer=setTimeout(()=>finish("unconfirmed"),timeoutMs);
   if(!send(socket,{type:"admin-message",id,text}))finish("failed");
  });
 }
 function acknowledge(socket,id){
  if(typeof id!=="string")return false;
  const entry=pending.get(id);
  if(!entry||entry.socket!==socket)return false;
  entry.finish("confirmed");return true;
 }
 function disconnect(socket){for(const entry of pending.values())if(entry.socket===socket)entry.finish("failed");}
 return {deliver,acknowledge,disconnect};
}
module.exports={createLiveAdminDelivery};
