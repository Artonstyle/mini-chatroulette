"use strict";
(()=>{
 const dialog=document.getElementById("runnerDialog"),frame=document.getElementById("runnerFrame");
 if(!dialog||!frame||typeof dialog.showModal!=="function")return;
 let trigger=null;
 document.querySelectorAll("[data-runner-open]").forEach(link=>link.addEventListener("click",e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
  e.preventDefault();if(dialog.open)return;trigger=link;frame.src="/galaxy-runner.html";dialog.showModal();
 }));
 window.addEventListener("message",e=>{if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data?.type==="galaxy-runner-close"&&dialog.open)dialog.close()});
 dialog.addEventListener("close",()=>{frame.src="about:blank";trigger?.focus();trigger=null});
})();
