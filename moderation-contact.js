"use strict";
const crypto=require("node:crypto");
function createContactProof(hash,now=Date.now){
 function issue(reporter,target,profile){try{const payload=Buffer.from(JSON.stringify({reporter,target,profile,until:now()+30*86400000})).toString("base64url");return payload+"."+hash("moderation-contact",payload);}catch{return "";}}
 function verify(token,reporter,target){try{if(typeof token!=="string"||token.length>3000)return null;const [p,s,...rest]=token.split(".");if(rest.length||!/^[a-f0-9]{64}$/.test(s)||!crypto.timingSafeEqual(Buffer.from(s,"hex"),Buffer.from(hash("moderation-contact",p),"hex")))return null;const v=JSON.parse(Buffer.from(p,"base64url").toString("utf8"));return v.reporter===reporter&&v.target===target&&v.until>now()?v.profile:null;}catch{return null;}}
 return {issue,verify};
}
module.exports={createContactProof};
