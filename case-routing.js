"use strict";
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const guestRef=v=>typeof v==="string"&&/^[a-f0-9]{40}$/.test(v);
const tokenOk=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const textOk=v=>typeof v==="string"&&v.trim().length>0&&v.length<=1000;
const seenAtOk=v=>typeof v==="string"&&v.length<50&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=Date.now()+60000;
function caseOwnerHash(store,token){return tokenOk(token)?store.hash("report-case-owner",token):null;}
function caseRouteInput(d){
 if(!d||!tokenOk(d.token))return null;
 if(["mine","unread"].includes(d.action))return {action:d.action==="mine"?"caseMine":"caseUnread"};
 if(!uuid(d.id))return null;
 if(d.action==="reply"&&textOk(d.message))return {action:"caseReplyGuest",id:d.id,message:d.message.trim()};
 if(d.action==="seen"&&seenAtOk(d.seenAt))return {action:"caseGuestSeen",id:d.id,seenAt:d.seenAt};
 return null;
}
function legacyTarget(r){return r?.channel==="text"&&typeof r.details==="string"?r.details.match(/^Gastkennung: ([a-f0-9]{40})\b/)?.[1]||null:null;}
module.exports={uuid,guestRef,tokenOk,textOk,seenAtOk,caseOwnerHash,caseRouteInput,legacyTarget};
