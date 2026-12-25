"use strict";
// Only explicitly selected excerpts are sent. Never observe ordinary chat traffic.
const clean=(v,n)=>typeof v==="string"?v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").trim().slice(0,n):"";
function reportEvidence(d){
 const evidence=d.evidenceConsent===true&&Array.isArray(d.evidence)?d.evidence.slice(0,6).map(m=>({direction:m?.direction==="sent"?"sent":"received",text:clean(m?.text,350),at:Number.isSafeInteger(m?.at)&&m.at>0&&m.at<=Date.now()+60000?m.at:null})).filter(m=>m.text):[];
 return {description:clean(d.description,500),evidence};
}
module.exports={reportEvidence,clean};
