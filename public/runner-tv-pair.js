"use strict";
(function(){const $=id=>document.getElementById(id);let prefs=null;try{prefs=JSON.parse(localStorage.getItem("galaxy-runner-rank-v1")||"null")}catch{}
if(!prefs||!/^[a-f0-9]{64}$/.test(prefs.player||"")){$("player").textContent="Kein vorhandenes Spielprofil gefunden. Starte zuerst Galaxy Runner auf diesem Gerät und öffne danach diese Seite erneut.";$("submit").disabled=true;return}
$("player").textContent=prefs.enabled?"Spieler: "+prefs.nickname:"Online-Rangliste deaktiviert. Nur Guthaben wird verbunden.";
$("pair").onsubmit=async e=>{e.preventDefault();$("submit").disabled=true;$("status").textContent="Verbinde …";try{const r=await fetch("/api/runner-tv/pair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"confirm",code:$("code").value.trim().toUpperCase(),player:prefs.player,rank:prefs.enabled===true,nickname:prefs.nickname})});if(!r.ok)throw Error();$("status").textContent="Verbunden! Schau jetzt auf deinen Fernseher.";$("pair").hidden=true}catch{$("status").textContent="Der Code ist ungültig oder abgelaufen. Bitte am TV einen neuen Code erstellen.";$("submit").disabled=false}}
})();
