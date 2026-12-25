(() => {
  "use strict";
  if(window.top!==window.self) return;
  const key="galaxy_visit_session_v1";
  let handled=false;
  function countVisit(){
    if(handled || document.prerendering || document.visibilityState==="hidden") return;
    handled=true;
    try{
      const nav=performance.getEntriesByType("navigation")[0];
      // An actual return from an external website starts a new visit even in an existing tab.
      if(nav?.type==="navigate" && document.referrer && new URL(document.referrer).origin!==location.origin){
        sessionStorage.removeItem(key);
      }
      if(sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key,"1");
    }catch{ return; } // Do not inflate counts when session storage is disabled.
    fetch("/api/visit-session",{
      method:"POST",headers:{"X-Galaxy-Visit":"1"},credentials:"same-origin",mode:"same-origin",cache:"no-store",keepalive:true
    }).then(res=>{if(!res.ok)sessionStorage.removeItem(key);}).catch(()=>{try{sessionStorage.removeItem(key);}catch{}});
  }
  document.addEventListener("visibilitychange",countVisit);
  document.addEventListener("prerenderingchange",countVisit);
  countVisit();
})();