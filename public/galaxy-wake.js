"use strict";
(() => {
    let pending=null, checkedAt=0, controller=null, labelTimer=null;
    const isReady=()=>checkedAt>0&&Date.now()-checkedAt<12000;
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function probe(){
        const ac=new AbortController();controller=ac;
        const timer=setTimeout(()=>ac.abort(),12000);
        try{
            const r=await fetch("/api/community/count",{cache:"no-store",credentials:"same-origin",signal:ac.signal});
            if(!r.ok||!String(r.headers.get("content-type")).includes("application/json"))return false;
            const data=await r.json();return Number.isInteger(data.count)&&data.count>=0;
        }catch{return false;}finally{clearTimeout(timer);if(controller===ac)controller=null;}
    }
    let stopped=false;
    const label=()=>document.getElementById("clCount");
    const note="Server startet im Hintergrund …";
    function showWakeLabel(){const e=label();if(e&&!isReady())e.textContent=note;}
    function clearWakeLabel(ok){const e=label();if(e&&e.textContent===note)e.textContent=ok?"Willkommen in Galaxy City":"Server nicht erreichbar · erneut öffnen";}

    function waitForReady(){
        if(isReady())return Promise.resolve(true);
        if(pending)return pending;
        stopped=false;
        clearTimeout(labelTimer);labelTimer=setTimeout(showWakeLabel,1400);
        pending=(async()=>{
            const deadline=Date.now()+115000;
            do{
                if(stopped)return false;
                if(await probe()){
                    checkedAt=Date.now();
                    return true;
                }
                if(stopped||Date.now()>=deadline)return false;
                await wait(4500);
            }while(Date.now()<deadline);
            return false;
        })().then(ok=>{clearTimeout(labelTimer);clearWakeLabel(ok);return ok;}).finally(()=>{pending=null;});
        return pending;
    }
    window.GalaxyWake={isReady,waitForReady};
    // Existing push-worker scope is preserved. No new service or push subscription.
    if("serviceWorker" in navigator&&window.isSecureContext){
        navigator.serviceWorker.register("/galaxy-push-worker.js",{scope:"/"}).catch(()=>{});
    }
    if(!document.hidden)waitForReady();
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)waitForReady();});
    window.addEventListener("pagehide",()=>{stopped=true;if(controller)controller.abort();});
})();
