"use strict";
(() => {
    let deferred=null,installed=false,busy=false;
    const standalone=()=>installed||window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: fullscreen)").matches || navigator.standalone===true ||
        document.documentElement.classList.contains("mini-native-app");
    const appleMobile=()=>/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    const button=document.getElementById("galaxyInstall"),dialog=document.getElementById("galaxyInstallHelp"),
        promptButton=document.getElementById("galaxyInstallPrompt"),steps=document.getElementById("galaxyInstallSteps"),
        status=document.getElementById("galaxyInstallStatus"),close=document.getElementById("galaxyInstallClose");
    if(!button||!dialog||!promptButton||!steps||!status||!close)return;
    const refresh=()=>{
        button.hidden=standalone();
        promptButton.hidden=standalone()||(!deferred&&!busy);
        promptButton.disabled=busy;
    };
    const closeDialog=()=>{if(typeof dialog.close==="function")dialog.close();else dialog.removeAttribute("open");};
    const showStatus=text=>{status.textContent=text;status.hidden=false;};
    function showHelp(){
        if(standalone())return;
        steps.textContent=appleMobile()?
            "Öffne die Seite in Safari. Tippe auf Teilen, wähle „Zum Home-Bildschirm hinzufügen“ und aktiviere „Als Web-App öffnen“.":
            "Öffne diese Seite direkt in Chrome oder Edge. Tippe oben auf ⋮ und wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“. Falls Galaxy Chat schon installiert ist, öffne das Planetensymbol auf deinem Startbildschirm.";
        status.hidden=true;refresh();
        if(!dialog.open){if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");}
    }
    window.addEventListener("beforeinstallprompt",event=>{
        if(standalone())return;
        event.preventDefault();deferred=event;refresh();
    });
    window.addEventListener("appinstalled",()=>{installed=true;deferred=null;busy=false;closeDialog();refresh();});
    button.addEventListener("click",showHelp);
    close.addEventListener("click",closeDialog);
    promptButton.addEventListener("click",async()=>{
        if(standalone()||busy||!deferred)return;
        const event=deferred;deferred=null;busy=true;refresh();
        showStatus("Der Browser öffnet den Installationsdialog. Falls er nicht erscheint, nutze das Browser-Menü wie oben beschrieben.");
        try{
            const result=await event.prompt();
            const choice=result?.outcome?result:await event.userChoice;
            if(installed)return;
            showStatus(choice?.outcome==="accepted"?"Installation bestätigt. Öffne anschließend das Planetensymbol.":"Du kannst die App jederzeit über das Browser-Menü installieren.");
        }catch(_){showStatus("Der direkte Installationsdialog ist nicht verfügbar. Verwende bitte das Browser-Menü.");}
        finally{busy=false;refresh();}
    });
    window.matchMedia("(display-mode: standalone)").addEventListener?.("change",refresh);
    new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
    refresh();
})();
