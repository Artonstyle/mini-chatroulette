"use strict";
(()=>{
const $=id=>document.getElementById(id),panel=$("runner-admin"),dashboard=$("dashboard");if(!panel)return;
const fmt=v=>Number.isSafeInteger(v)?v.toLocaleString("de-DE"):"—",completeId=v=>/^[a-f0-9]{64}$/.test(v);
let offset=0,query="",selected=null,request=0,selection=0,submitting=false,loaded=false;
const token=()=>localStorage.getItem("mini-chatroulette-admin-token")||"";
async function api(action,extra={}){const auth=token();if(!auth)throw Error("Bitte als Admin anmelden.");const r=await fetch("/admin/runner-wallet",{method:"POST",headers:{"Content-Type":"application/json","x-admin-token":auth},body:JSON.stringify({action,...extra}),cache:"no-store",signal:AbortSignal.timeout(12000)});const d=await r.json();if(!r.ok)throw Error(d.error||"Fehler beim Laden");return d}
function text(id,v){$(id).textContent=v}
function cell(row,v){const td=document.createElement("td");td.textContent=v;row.append(td);return td}
function reset(){++request;++selection;loaded=false;selected=null;offset=0;query="";$("runnerWalletRows").replaceChildren();$("runnerWalletSearch").value="";$("runnerAdjust").hidden=true;$("runnerNewWallet").hidden=true;for(const id of ["runnerWalletCount","runnerWalletTotal","runnerEarnedToday"])text(id,"—");text("runnerPageInfo","");text("runnerWalletStatus","");$("runnerPrev").disabled=true;$("runnerNext").disabled=true}
function closeAdjust(){++selection;selected=null;$("runnerAdjust").hidden=true}
async function load(){const seq=++request;text("runnerWalletStatus","Guthaben werden geladen …");$("runnerNewWallet").hidden=true;$("runnerPrev").disabled=true;$("runnerNext").disabled=true;
 try{const data=await api("list",{q:query,offset});if(seq!==request)return;loaded=true;const rows=Array.isArray(data.rows)?data.rows:[];text("runnerWalletCount",fmt(data.count));text("runnerWalletTotal",fmt(data.totalBalance));text("runnerEarnedToday",fmt(data.earnedToday));$("runnerWalletRows").replaceChildren();
 for(const x of rows){const row=document.createElement("tr");cell(row,x.player_hash).className="runner-id";cell(row,fmt(x.balance)+" 💎");cell(row,fmt(x.earned_today));const td=cell(row,"");const btn=document.createElement("button");btn.type="button";btn.textContent="Bearbeiten";btn.onclick=()=>openAdjust(x.player_hash,x.balance);td.append(btn);$("runnerWalletRows").append(row)}
 text("runnerWalletStatus",rows.length?"":(data.matched?"Keine weiteren Spieler.":"Keine Wallets für diese Suche gefunden."));
 text("runnerPageInfo",data.matched?fmt(offset+1)+"–"+fmt(offset+rows.length)+" von "+fmt(data.matched):"0 Ergebnisse");$("runnerPrev").disabled=offset===0;$("runnerNext").disabled=offset+rows.length>=data.matched;
 $("runnerNewWallet").hidden=!(completeId(query)&&data.matched===0);
 }catch(e){if(seq===request)text("runnerWalletStatus",e.message)}
}
async function history(player,seq){$("runnerHistory").replaceChildren();try{const data=await api("history",{player});if(seq!==selection)return;const rows=data.rows||[];if(!rows.length){text("runnerHistory","Noch keine manuellen Änderungen.");return}for(const item of rows){const div=document.createElement("div");div.className="runner-history-row";const title=document.createElement("strong"),details=document.createElement("span");title.textContent=fmt(item.before_balance)+" → "+fmt(item.after_balance)+" 💎";details.textContent=new Date(item.created_at).toLocaleString("de-DE",{timeZone:"Europe/Berlin"})+" · "+item.reason;div.append(title,details);$("runnerHistory").append(div)}}catch(e){if(seq===selection)text("runnerHistory",e.message)}}
function openAdjust(player,balance){if(submitting||!completeId(player)||!Number.isSafeInteger(balance))return;selected={player,balance};$("runnerApply").disabled=false;const seq=++selection;$("runnerAdjust").hidden=false;text("runnerSelectedId",player);text("runnerSelectedBalance",fmt(balance));$("runnerAmount").value="";$("runnerReason").value="";$("runnerMode").value="add";text("runnerAdjustStatus","");void history(player,seq);$("runnerAdjust").scrollIntoView({block:"start",behavior:"smooth"})}
$("runnerWalletSearchForm").onsubmit=e=>{e.preventDefault();if(submitting)return;const q=$("runnerWalletSearch").value.trim().toLowerCase();if(!/^[a-f0-9]{0,64}$/.test(q)){text("runnerWalletStatus","Bitte eine gültige Spieler-ID eingeben.");return}query=q;offset=0;closeAdjust();void load()};
$("runnerWalletRefresh").onclick=()=>{if(!submitting){closeAdjust();void load()}};
$("runnerPrev").onclick=()=>{if(!submitting){offset=Math.max(0,offset-50);closeAdjust();void load()}};
$("runnerNext").onclick=()=>{if(!submitting){offset+=50;closeAdjust();void load()}};
$("runnerNewWallet").onclick=()=>openAdjust(query,0);
$("runnerCancel").onclick=()=>{if(!submitting)closeAdjust()};
$("runnerAdjustForm").onsubmit=async e=>{e.preventDefault();if(submitting||!selected)return;
 const x=selected,mode=$("runnerMode").value,amount=Number($("runnerAmount").value),reason=$("runnerReason").value.trim(),seq=selection,next=mode==="add"?x.balance+amount:mode==="subtract"?x.balance-amount:amount;
 if(!Number.isSafeInteger(amount)||amount<0||amount>1000000||(amount===0&&mode!=="set")||next<0||!Number.isSafeInteger(next)||reason.length<2){text("runnerAdjustStatus","Gültige Menge und Grund angeben; Guthaben darf nicht negativ werden.");return}
 if(!confirm("Guthaben wirklich von "+fmt(x.balance)+" auf "+fmt(next)+" Diamanten ändern?"))return;
 submitting=true;$("runnerApply").disabled=true;text("runnerAdjustStatus","Änderung wird gespeichert …");
 try{const d=await api("adjust",{player:x.player,mode,amount,reason,expectedBalance:x.balance,requestId:crypto.randomUUID()});if(seq!==selection)return;
 if(!d.ok){if(Number.isSafeInteger(d.balance)){x.balance=d.balance;text("runnerSelectedBalance",fmt(d.balance))}text("runnerAdjustStatus",d.error==="balance_changed"?"Das Guthaben wurde zwischenzeitlich geändert. Bitte den neuen Stand prüfen.":"Nicht genügend Guthaben.");void load();return}
 x.balance=d.balance;text("runnerSelectedBalance",fmt(d.balance));text("runnerAdjustStatus","Gespeichert.");$("runnerAmount").value="";$("runnerReason").value="";void history(x.player,seq);void load();
 }catch(e){if(seq===selection){text("runnerAdjustStatus",e.message+" Bitte aktualisieren, bevor du erneut speicherst.");$("runnerApply").disabled=true;selected=null}}
 finally{submitting=false;if(selected&&seq===selection)$("runnerApply").disabled=false}
};
function activate(){if(location.hash==="#runner-admin"&&dashboard.classList.contains("show")&&token()&&!loaded)void load()}
window.GalaxyRunnerAdmin={activate,reset};window.addEventListener("hashchange",activate);activate();
})();
