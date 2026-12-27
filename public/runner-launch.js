"use strict";
(()=>{
 const dialog=document.getElementById("runnerDialog"),frame=document.getElementById("runnerFrame");
 if(!dialog||!frame||typeof dialog.showModal!=="function")return;
 let trigger=null;
 const profile=document.getElementById("profileDialog"),balance=document.getElementById("profileWalletBalance");
 async function refreshWallet(){if(!balance||!profile?.open)return;
  try{const key="galaxy-runner-rank-v1";let prefs=JSON.parse(localStorage.getItem(key)||"null");if(!prefs||!/^[a-f0-9]{64}$/.test(prefs.player||"")){prefs={player:Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join(""),nickname:"",enabled:false};localStorage.setItem(key,JSON.stringify(prefs))}
  const r=await fetch("/api/runner-wallet",{method:"POST",headers:{"content-type":"application/json","x-galaxy-runner":"1"},body:JSON.stringify({action:"balance",player:prefs.player}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();const v=await r.json();balance.textContent=Number(v.balance).toLocaleString("de-DE");}catch{balance.textContent="—"}
 }
 if(profile&&balance)new MutationObserver(()=>{if(profile.open)void refreshWallet()}).observe(profile,{attributes:true,attributeFilter:["open"]});
 document.querySelectorAll("[data-runner-open]").forEach(link=>link.addEventListener("click",e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
  e.preventDefault();if(dialog.open)return;trigger=link;frame.src=link.href;dialog.showModal();
 }));
 window.addEventListener("message",e=>{if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data?.type==="galaxy-runner-close"&&dialog.open)dialog.close()});
 dialog.addEventListener("close",()=>{frame.src="about:blank";trigger?.focus();trigger=null;void refreshWallet()});
})();

