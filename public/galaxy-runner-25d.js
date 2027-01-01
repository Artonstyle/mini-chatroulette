import {makeRenderer,worlds,characters} from "/runner-tv-renderer.js?v=1";
const {LANE,FAR,laneScale,Z,POWER,crystalY,crystalContact,runPose,clamp,choose,createRun,seededRandom,STEP}=globalThis.GalaxyRunnerEngine;
function normalizeScores(raw){return Array.isArray(raw)?raw.filter(x=>x&&Number.isSafeInteger(x.score)&&x.score>=0&&Number.isSafeInteger(x.crystals)&&x.crystals>=0).map(x=>({score:x.score,crystals:x.crystals})).sort((a,b)=>b.score-a.score).slice(0,8):[]}

const $=id=>document.getElementById(id),canvas=$("world");
let renderer;try{renderer=await makeRenderer(canvas)}catch(error){$("overlayTitle").textContent="Grafik nicht verfügbar";$("overlayText").textContent="Bitte Seite neu laden."; $("play").textContent="Laden fehlgeschlagen";throw error}
let run=createRun(),mode="ready",last=performance.now(),dirty=true,scoreHistory=[],accumulator=0;
const SCORE_KEY="galaxy-runner-25d-local-v2",OLD_SCORE_KEY="galaxy-runner-25d-local-v1";
try{
 const saved=localStorage.getItem(SCORE_KEY);
 if(saved!==null)scoreHistory=normalizeScores(JSON.parse(saved));
 else{scoreHistory=normalizeScores(normalizeScores(JSON.parse(localStorage.getItem(OLD_SCORE_KEY)||"[]")).map(x=>({crystals:x.crystals,score:Math.max(0,Math.floor((x.score-x.crystals*25)/3))+x.crystals*10})));localStorage.setItem(SCORE_KEY,JSON.stringify(scoreHistory))}
}catch{}
const fmt=n=>n.toLocaleString("de-DE");
function setHud(){ pumpWallet(run);updateWalletHud();$("score").textContent=fmt(run.score);$("crystals").textContent=fmt(run.crystals);$("best").textContent=fmt(Math.max(scoreHistory[0]?.score||0,run.score));const active=Object.entries(run.power).filter(([k,v])=>v>0);$("power").hidden=!active.length;if(active.length){$("powerName").textContent=active.map(([k])=>POWER[k].name).join(" · ");let [k,t]=active[0];$("powerFill").style.width=100*t/POWER[k].duration+"%";}}
function saveScore(){if(!run.score)return;scoreHistory=normalizeScores([...scoreHistory,{score:run.score,crystals:run.crystals}]);try{localStorage.setItem(SCORE_KEY,JSON.stringify(scoreHistory))}catch{}}
function openOverlay(next,title,copy,button){mode=next;$("overlay").hidden=false;$("overlayTitle").textContent=title;$("overlayText").textContent=copy;$("play").textContent=button;$("result").hidden=next!=="over";$("scores").hidden=true;$("runnerMenu").hidden=false;$("how").hidden=false;$("play").hidden=false;$("pause").disabled=true;if(next==="over"){$("endScore").textContent=fmt(run.score);$("endCrystals").textContent=fmt(run.crystals)}updateWalletHud();dirty=true;}
async function begin(){
 if(mode==="starting"||mode==="playing")return;
 if(mode!=="paused"){
  mode="starting";$("shopOpen").disabled=true;$("runnerStyleOpen").disabled=true;$("play").disabled=true;$("play").textContent="Start …";$("walletStatus").hidden=true;
  const ticket=await walletApi("start",{},3500).catch(()=>null);
  run=ticket?createRun(seededRandom(ticket.seed)):createRun();run.walletTicket=ticket?.ticket||null;run.ticks=0;run.actions=[];run.rewardState="";run.rewardUnits=0;run.rewardTotal=0;run.rewardSeen=0;run.rewardPending=null;run.rewardBusy=false;run.rewardLastTry=0;
  startRankRun(run);accumulator=0;$("play").disabled=false;$("shopOpen").disabled=false;$("runnerStyleOpen").disabled=false;
 }
 mode="playing";$("rankStatus").hidden=true;$("overlay").hidden=true;$("pause").disabled=false;last=performance.now();setHud();dirty=true;
}
function pause(){if(mode==="playing")openOverlay("paused","Pause","Bereit für die nächste Runde?","Weiterspielen")}
function end(){saveScore();setHud();openOverlay("over","Lauf beendet","Schaffst du einen neuen Rekord?","Noch einmal");void publishRun(run);void claimWallet(run)}
$("play").onclick=begin;$("pause").onclick=pause;

const RANK_KEY="galaxy-runner-rank-v1";
let rankPrefs={player:"",nickname:"",enabled:false};
try{const saved=JSON.parse(localStorage.getItem(RANK_KEY)||"null");if(saved&&typeof saved.player==="string"&&/^[a-f0-9]{64}$/.test(saved.player))rankPrefs={player:saved.player,nickname:typeof saved.nickname==="string"?saved.nickname.slice(0,24):"",enabled:saved.enabled===true}}catch{}
if(!rankPrefs.player){try{rankPrefs.player=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("")}catch{}}
function saveRankPrefs(){try{localStorage.setItem(RANK_KEY,JSON.stringify(rankPrefs));return true}catch{return false}}
saveRankPrefs();
let walletBalance=null,walletToday=null,walletDailyLimit=250,walletReads=0,walletClaims=0;
async function walletApi(action,extra={},timeout=11000){
 if(!rankPrefs.player||!saveRankPrefs())throw Error("Spielerschlüssel nicht speicherbar");
 const r=await fetch("/api/runner-wallet",{method:"POST",headers:{"Content-Type":"application/json","x-galaxy-runner":"1"},body:JSON.stringify({action,player:rankPrefs.player,...extra}),signal:AbortSignal.timeout(timeout)});
 if(!r.ok)throw Error("Guthaben momentan nicht erreichbar");return r.json();
}
function updateWallet(data){if(!Number.isSafeInteger(data.balance)||data.balance<0||!Number.isSafeInteger(data.today)||data.today<0)return;walletBalance=data.balance;walletToday=data.today;if(Number.isSafeInteger(data.daily_limit)&&data.daily_limit>0)walletDailyLimit=data.daily_limit;$("walletBalance").textContent=fmt(data.balance);$("walletToday").textContent=fmt(data.today)+" / "+fmt(walletDailyLimit)+" heute verdient";updateWalletHud()}
function updateWalletHud(){
 const el=$("walletBalance").parentNode;
 const eligible=mode==="playing"||mode==="paused"||mode==="over";
 el.dataset.sync=eligible&&run.rewardBusy?"pending":eligible&&Date.now()<(run.rewardFlash||0)?"credited":"";
 el.title=eligible&&run.rewardBusy?"Guthaben wird geprüft":eligible&&!run.walletTicket?"Offline-Lauf":"Bestätigtes Galaxy-Guthaben";
}
function refreshWallet(){
 const seq=++walletReads;if(walletClaims)return;
 walletApi("balance").then(data=>{if(seq===walletReads&&!walletClaims)updateWallet(data)}).catch(()=>{if(seq===walletReads&&walletBalance===null){$("walletBalance").textContent="—";$("walletToday").textContent="Nicht erreichbar";updateWalletHud()}});
}
function walletMessage(message){$("walletStatus").textContent=message;$("walletStatus").hidden=!message}
// Keep only the newest unprocessed milestone; the server verifies its complete input prefix.
function captureWallet(s){
 if(!s.walletTicket||s.ticks<1800||s.ticks>108000||s.crystals<50)return;
 const units=Math.min(100,Math.floor(s.crystals/50));
 if(units<=s.rewardSeen)return;
 s.rewardSeen=units;s.rewardPending={ticket:s.walletTicket,ticks:s.ticks,actions:s.actions.slice(),units};
}
function endWalletMessage(s){
 if(run!==s||mode!=="over")return;
 if(s.rewardBusy){walletMessage("Kristalle werden geprüft …");return}
 if(s.rewardPending){walletMessage("Guthaben noch nicht bestätigt.");return}
 if(s.rewardTotal>0)walletMessage("+"+fmt(s.rewardTotal)+" 💎 Guthaben bereits gutgeschrieben!");
 else if(!s.walletTicket)walletMessage("Offline-Lauf · kein Guthaben.");
 else if(s.rewardUnits>0)walletMessage("Tageslimit erreicht – "+fmt(walletDailyLimit)+" 💎.");
 else walletMessage("Kein Guthaben: mindestens 30 Sek. und 50 Kristalle pro Lauf.");
}
function pumpWallet(s,force=false){
 if(!s||!s.rewardPending||s.rewardBusy||(!force&&s.rewardAttempt===s.rewardPending.units&&Date.now()-s.rewardLastTry<5000))return;
 const milestone=s.rewardPending;s.rewardBusy=true;s.rewardAttempt=milestone.units;s.rewardLastTry=Date.now();++walletReads;++walletClaims;updateWalletHud();
 walletApi("progress",{ticket:milestone.ticket,ticks:milestone.ticks,actions:milestone.actions}).then(data=>{
  if(!Number.isSafeInteger(data.processed)||data.processed<milestone.units||!Number.isSafeInteger(data.credited)||!Number.isSafeInteger(data.balance)||!Number.isSafeInteger(data.today))throw Error("Ungültige Gutschrift");
  if(data.credited>s.rewardTotal)s.rewardFlash=Date.now()+1400;
  s.rewardTotal=data.credited;s.rewardUnits=data.processed;
  if(s.rewardPending?.units<=data.processed)s.rewardPending=null;
  updateWallet(data);
 }).catch(()=>{if(run===s&&mode==="over")walletMessage("Guthaben noch nicht bestätigt. Bitte kurz warten.");}).finally(()=>{
  s.rewardBusy=false;--walletClaims;updateWalletHud();endWalletMessage(s);
  if(s.rewardPending&&s.rewardUnits>=milestone.units)pumpWallet(s,true);
  else if(s.rewardPending&&run===s&&mode==="over"&&(s.rewardRetries||0)<2){s.rewardRetries=(s.rewardRetries||0)+1;setTimeout(()=>{if(run===s)pumpWallet(s,true)},5000)}
  if(!walletClaims&&!s.rewardPending)refreshWallet();
 });
}
function claimWallet(s){captureWallet(s);pumpWallet(s,true);endWalletMessage(s)}
window.addEventListener("galaxy-shop-balance",()=>refreshWallet());$("shopDialog").addEventListener("close",()=>refreshWallet());
refreshWallet();document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshWallet()});
let rankPeriod="all",rankRequest=0;
function rankStatus(message){$("rankStatus").textContent=message;$("rankStatus").hidden=!message;}
async function rankApi(action,extra={}){if(!rankPrefs.player)throw Error("Kein Spielerschlüssel");const r=await fetch("/api/runner-ranking",{method:"POST",headers:{"Content-Type":"application/json","x-galaxy-runner":"1"},body:JSON.stringify({action,player:rankPrefs.player,version:2,...extra}),signal:AbortSignal.timeout(11000)});if(!r.ok)throw Error("Rangliste nicht erreichbar");return r.json()}
function startRankRun(s){if(rankPrefs.enabled){s.rankNickname=rankPrefs.nickname;s.rankTicket=rankApi("start").then(v=>v.ticket).catch(()=>null)}}
async function publishRun(s){
 if(!s.score||!rankPrefs.enabled||!s.rankTicket)return;
 if(run===s&&mode==="over")rankStatus("Online-Rekord wird geprüft …");
 try{const ticket=await s.rankTicket;if(!ticket||!rankPrefs.enabled)throw Error("Keine Verbindung");await rankApi("submit",{ticket,nickname:s.rankNickname,score:s.score,crystals:s.crystals,elapsed:s.elapsed});if(run===s&&mode==="over")rankStatus("Online-Rekord aktualisiert.");if(!$("scores").hidden&&rankPeriod!=="local")void loadRanking(rankPeriod)}
 catch{if(run===s&&mode==="over")rankStatus("Online-Speicherung nicht möglich. Dein Lauf bleibt lokal gespeichert.")}
}
function rankRow(x,i,local=false){const li=document.createElement("li"),left=document.createElement("span"),name=document.createElement("b"),detail=document.createElement("small"),points=document.createElement("strong");const rank=local?i+1:x.rank;name.textContent=(rank<=3?["🥇","🥈","🥉"][rank-1]:rank+".")+" "+(local?"Lauf":x.nickname)+(x.mine?" · Du":"");detail.textContent=fmt(x.crystals)+" Kristalle";points.textContent=fmt(x.score);left.append(name,detail);li.append(left,points);if(x.mine)li.classList.add("rank-self");return li}
async function loadRanking(period){
 rankPeriod=period;const request=++rankRequest;$("rankMine").hidden=true;$("scoreList").replaceChildren();
 document.querySelectorAll("[data-rank-period]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.rankPeriod===period)));
 if(period==="local"){$("rankNote").textContent=scoreHistory.length?"Auf diesem Gerät gespeichert.":"Noch keine abgeschlossenen Läufe."; $("scoreList").replaceChildren(...scoreHistory.map((x,i)=>rankRow(x,i,true)));return}
 $("rankNote").textContent="Rangliste wird geladen …";
 try{const data=await rankApi("list",{period});if(request!==rankRequest)return;const top=Array.isArray(data.top)?data.top:[];$("scoreList").replaceChildren(...top.map((x,i)=>rankRow(x,i)));$("rankNote").textContent=top.length?"Top 100 · beste Punktzahl je Spieler":"Noch keine Rekorde. Sei der Erste!";if(data.me){$("rankMine").textContent="Dein Platz: "+fmt(data.me.rank)+" · "+fmt(data.me.score)+" Punkte";$("rankMine").hidden=false}}
 catch{if(request===rankRequest)$("rankNote").textContent="Online-Rangliste momentan nicht erreichbar."}
}
$("rankName").value=rankPrefs.nickname;$("rankOptIn").checked=rankPrefs.enabled;
$("rankSave").onclick=()=>{const nickname=$("rankName").value.normalize("NFKC").trim().replace(/\s+/gu," "),enabled=$("rankOptIn").checked;
 if(enabled&&(nickname.length<2||nickname.length>24||!/^[\p{L}\p{N} _.-]+$/u.test(nickname))){$("rankSettingsStatus").textContent="Bitte 2–24 Zeichen: Buchstaben, Zahlen, Leerzeichen, . _ -";return}
 const previous=rankPrefs;rankPrefs={...rankPrefs,nickname,enabled};if(!saveRankPrefs()){rankPrefs=previous;$("rankSettingsStatus").textContent="Teilnahme nicht gespeichert. Browserspeicher nicht verfügbar.";return}
 $("rankSettingsStatus").textContent=enabled?"Aktiv. Dein nächster neuer Lauf zählt online.":"Teilnahme deaktiviert. Bisherige Online-Rekorde bleiben erhalten.";};
$("rankDelete").onclick=async()=>{if(!confirm("Alle deine Online-Rekorde löschen? Lokale Läufe bleiben erhalten."))return;$("rankDelete").disabled=true;
 try{await rankApi("delete");rankPrefs.enabled=false;saveRankPrefs();$("rankOptIn").checked=false;$("rankSettingsStatus").textContent="Online-Rekorde gelöscht. Teilnahme ausgeschaltet.";void loadRanking(rankPeriod)}
 catch{$("rankSettingsStatus").textContent="Löschen momentan nicht möglich. Bitte erneut versuchen."}finally{$("rankDelete").disabled=false}};
document.querySelectorAll("[data-rank-period]").forEach(b=>b.onclick=()=>void loadRanking(b.dataset.rankPeriod));
$("leaderboard").onclick=()=>{$("scores").hidden=false;$("runnerMenu").hidden=true;$("play").hidden=true;$("how").hidden=true;$("rankStatus").hidden=true;$("walletStatus").hidden=true;$("result").hidden=true;$("overlayTitle").hidden=true;$("overlayText").hidden=true;$("rankSettings").open=!rankPrefs.enabled;void loadRanking("all")};
$("closeScores").onclick=()=>{++rankRequest;$("scores").hidden=true;$("runnerMenu").hidden=false;$("play").hidden=false;$("how").hidden=false;$("overlayTitle").hidden=false;$("overlayText").hidden=false;$("result").hidden=mode!=="over";};
function action(a){if(mode==="playing"){
 if(run.walletTicket&&run.actions.length<12000){if(run.actions.length>=8&&run.actions[run.actions.length-8][0]===run.ticks)return;run.actions.push([run.ticks,a])}
 else if(run.walletTicket){run.walletTicket=null}
 run.action(a);dirty=true}}
document.querySelectorAll("[data-action]").forEach(b=>b.addEventListener("pointerdown",e=>{e.preventDefault();action(b.dataset.action)}));
document.querySelectorAll("[data-action]").forEach(b=>b.addEventListener("click",e=>{if(e.detail===0)action(b.dataset.action)}));
const keys={ArrowLeft:"left",a:"left",ArrowRight:"right",d:"right",ArrowUp:"jump",w:"jump"," ":"jump",ArrowDown:"slide",s:"slide"};
document.addEventListener("keydown",e=>{if(e.key==="Escape"||e.key.toLowerCase()==="p"){if(mode==="playing"){e.preventDefault();pause()}return}if(mode==="playing"&&keys[e.key]){e.preventDefault();if(!e.repeat)action(keys[e.key])}});
let touch=null;canvas.addEventListener("pointerdown",e=>{if(mode!=="playing")return;touch={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture?.(e.pointerId)});canvas.addEventListener("pointerup",e=>{if(!touch||touch.id!==e.pointerId)return;const dx=e.clientX-touch.x,dy=e.clientY-touch.y;touch=null;if(Math.max(Math.abs(dx),Math.abs(dy))<18)return;action(Math.abs(dx)>Math.abs(dy)?dx<0?"left":"right":dy<0?"jump":"slide")});canvas.addEventListener("pointercancel",()=>touch=null);
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
if(window.parent!==window){$("back").onclick=e=>{e.preventDefault();pause();window.parent.postMessage({type:"galaxy-runner-close"},location.origin)}}

// Cosmetic choices do not affect the deterministic server-verified game state.
const STYLE_KEY="galaxy-runner-tv-style-v1";let style={world:"auto",character:"classic"};
try{const saved=JSON.parse(localStorage.getItem(STYLE_KEY)||"null");if(saved){if(saved.world==="auto"||worlds.some(x=>x.id===saved.world))style.world=saved.world;if(characters.some(x=>x.id===saved.character))style.character=saved.character}}catch{}
const artDialog=$("runnerStyleDialog"),worldList=$("runnerWorlds"),charList=$("runnerCharacters"),previewCanvas=$("runnerCharacterPreview");
function saveStyle(){try{localStorage.setItem(STYLE_KEY,JSON.stringify(style))}catch{};dirty=true;paintChoices()}
function choiceButton(item,list,kind){const b=document.createElement("button");b.type="button";b.className="runner-choice";b.dataset.id=item.id;
 if(kind==="world"&&item.url){const image=document.createElement("img");image.src=item.url;image.alt="";b.append(image)}
 if(kind==="character"){const view=document.createElement("canvas");view.width=100;view.height=132;view.setAttribute("aria-hidden","true");renderer.preview(view,item.id);b.append(view)}
 const label=document.createElement("span");label.textContent=item.name;b.append(label);
 b.onclick=()=>{style[kind]=item.id;saveStyle()};list.append(b);}
choiceButton({id:"auto",name:"Galaxie-Tour · automatisch"},worldList,"world");worlds.forEach(x=>choiceButton(x,worldList,"world"));characters.forEach(x=>choiceButton(x,charList,"character"));
function paintChoices(){for(const [list,kind] of [[worldList,"world"],[charList,"character"]])for(const b of list.children)b.setAttribute("aria-pressed",String(b.dataset.id===style[kind]));
 $("runnerStyleOpen").textContent="✦ "+characters.find(x=>x.id===style.character).name+" · "+(style.world==="auto"?"Galaxie-Tour":worlds.find(x=>x.id===style.world).name);
 $("runnerPreviewName").textContent=characters.find(x=>x.id===style.character).name;
 renderer.preview(previewCanvas,style.character,0);}
$("runnerStyleOpen").onclick=()=>{if(mode==="starting"||mode==="playing")return;paintChoices();artDialog.showModal()};
$("runnerStyleClose").onclick=()=>artDialog.close();paintChoices();
function resize(){renderer.resize();dirty=true}
window.addEventListener("resize",resize);if(window.ResizeObserver)new ResizeObserver(resize).observe(canvas);
resize();$("play").disabled=false;$("play").textContent="Spiel starten";setHud();
let hudLast=0,choiceFrame=-1;
function frame(now){const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;
 if(mode==="playing"){accumulator+=dt;while(accumulator>=STEP&&!run.dead){run.step(STEP);run.ticks++;captureWallet(run);accumulator-=STEP}if(run.dead)end();if(now-hudLast>90){setHud();hudLast=now}dirty=true}
 if(dirty){$("currentWorld").textContent=renderer.paint(run,style.world,style.character);dirty=false}
 if(artDialog.open){const angle=Math.floor(now/700)%8;if(angle!==choiceFrame){choiceFrame=angle;renderer.preview(previewCanvas,style.character,angle)}}
 requestAnimationFrame(frame)}
 requestAnimationFrame(frame);
 // Public support ID is a one-way hash, never the wallet's private browser key.
 async function setupSupportId(){if(!rankPrefs.player)return;const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("galaxy-wallet:"+rankPrefs.player)));$("runnerSupportId").value=Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("");}
 setupSupportId().catch(()=>{$("runnerSupportId").value="Nicht verfügbar"});
 $("runnerCopyId").onclick=async()=>{try{await navigator.clipboard.writeText($("runnerSupportId").value);$("runnerCopyStatus").textContent="Spieler-ID kopiert."}catch{$("runnerSupportId").select();$("runnerCopyStatus").textContent="Bitte markierte Spieler-ID kopieren."}};
 setInterval(()=>{if(!document.hidden&&!walletClaims)refreshWallet()},30000);


$("runnerChooseMode").addEventListener("click",e=>{if(mode==="starting"){e.preventDefault();return}if(mode==="paused"&&!confirm("Diesen Lauf beenden und ein anderes Spiel auswählen?"))e.preventDefault()});
