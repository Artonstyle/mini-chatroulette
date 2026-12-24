"use strict";
(() => {
    let deferred=null;
    const standalone=()=>window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: fullscreen)").matches || navigator.standalone===true ||
        document.documentElement.classList.contains("mini-native-app");
    const appleMobile=()=>/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    const button=document.getElementById("galaxyInstall"),help=document.getElementById("galaxyInstallHelp");
    if(!button||!help)return;
    const refresh=()=>{
        button.hidden=standalone()||(!deferred&&!appleMobile());
        if(button.hidden)help.hidden=true;
    };
    window.addEventListener("beforeinstallprompt",event=>{
        if(standalone())return;
        event.preventDefault();deferred=event;refresh();
    });
    window.addEventListener("appinstalled",()=>{deferred=null;button.hidden=true;help.hidden=true;});
    button.addEventListener("click",async()=>{
        if(standalone())return;
        if(!deferred){help.hidden=!help.hidden;return;}
        const event=deferred;deferred=null;
        button.disabled=true;
        try{await event.prompt();await event.userChoice;}catch(_){}finally{button.disabled=false;refresh();}
    });
    window.matchMedia("(display-mode: standalone)").addEventListener?.("change",refresh);
    new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
    refresh();
})();
