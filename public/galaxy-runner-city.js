import {characters,CHAR_FRAMES,TURN_ATLAS} from "/runner-tv-renderer.js?v=2";
const THREE=await import("three").catch(e=>{document.getElementById("overlayText").textContent="Die 3D-Bibliothek konnte nicht geladen werden. Bitte Seite neu laden.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e});
const {GLTFLoader}=await import("https://cdn.jsdelivr.net/npm/three@0.160.1/examples/jsm/loaders/GLTFLoader.js");
const {MeshoptDecoder}=await import("https://cdn.jsdelivr.net/npm/three@0.160.1/examples/jsm/libs/meshopt_decoder.module.js");
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function getAsset(url){try{return await loader.loadAsync(url)}catch(e){document.getElementById("overlayTitle").textContent="3D-Modell nicht geladen";document.getElementById("overlayText").textContent="Bitte Seite erneut laden. Das Spiel benötigt seine 3D-Modelle.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e}}
const carAsset=await getAsset("/runner-car.glb");
const [facadeImage,roadImage]=await Promise.all(["/runner-facades.webp","/runner-road.webp"].map(src=>new Promise((resolve,reject)=>{let i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error("Textur konnte nicht geladen werden: "+src));i.src=src}))).catch(e=>{document.getElementById("overlayText").textContent="Stadt-Texturen konnten nicht geladen werden.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e});
const {LANE,FAR,laneScale,Z,POWER,crystalY,crystalContact,runPose,clamp,choose,createRun,seededRandom,STEP}=globalThis.GalaxyRunnerEngine;
function normalizeScores(raw){return Array.isArray(raw)?raw.filter(x=>x&&Number.isSafeInteger(x.score)&&x.score>=0&&Number.isSafeInteger(x.crystals)&&x.crystals>=0).map(x=>({score:x.score,crystals:x.crystals})).sort((a,b)=>b.score-a.score).slice(0,8):[]}

const $=id=>document.getElementById(id),canvas=$("world");
let renderer; try { renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:"high-performance"}); } catch(e) { $("overlayTitle").textContent="3D nicht verfügbar"; $("overlayText").textContent="Dieser Browser unterstützt WebGL nicht. Bitte versuche Chrome, Safari oder Firefox."; $("play").textContent="WebGL fehlt"; throw e; }
let w=0,h=0,f=0,horizon=0,dpr=1,run=createRun(),mode="ready",last=performance.now(),raf=0,dirty=true,scoreHistory=[],accumulator=0;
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
const scene=new THREE.Scene();
scene.fog=new THREE.FogExp2(0x4a466a,.012);
const camera=new THREE.PerspectiveCamera(57,1,.1,220);
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.55));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.06;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const sun=new THREE.DirectionalLight(0xffc7a6,2.1);sun.position.set(-5,9,4);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-7,right:7,top:8,bottom:-8,near:.5,far:28});sun.shadow.normalBias=.035;sun.shadow.bias=-.00015;scene.add(sun);
scene.add(new THREE.HemisphereLight(0xb7c9ff,0x273148,1.30));
const rim=new THREE.DirectionalLight(0x88e9ff,2.7);rim.position.set(6,4,2);scene.add(rim);
function tex(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());return t}
let seed=123456;function rnd(){seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296}
const sky=tex(1024,512,(c,w,h)=>{let g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#111a44');g.addColorStop(.38,'#505389');g.addColorStop(.57,'#ca86a2');g.addColorStop(.73,'#77759c');g.addColorStop(1,'#242644');c.fillStyle=g;c.fillRect(0,0,w,h);for(let i=0;i<180;i++){c.fillStyle='rgba(228,230,255,'+(.12+rnd()*.45)+')';c.fillRect(rnd()*w,rnd()*h*.45,1.2,1.2)}for(let i=0;i<38;i++){let x=rnd()*w,y=h*(.3+rnd()*.24);let cloud=c.createRadialGradient(x,y,0,x,y,40+rnd()*90);cloud.addColorStop(0,'#ffb8d022');cloud.addColorStop(1,'#ffb8d000');c.save();c.translate(x,y);c.scale(2.4,.28);c.translate(-x,-y);c.fillStyle=cloud;c.fillRect(x-160,y-160,320,320);c.restore()}});
sky.mapping=THREE.EquirectangularReflectionMapping;scene.background=sky;scene.environment=sky;
const mat=(color,roughness=.7,metalness=.1,emissive=0,emissiveIntensity=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness,emissive,emissiveIntensity});
const asphalt=new THREE.Texture(roadImage);asphalt.needsUpdate=true;asphalt.colorSpace=THREE.SRGBColorSpace;asphalt.wrapS=asphalt.wrapT=THREE.RepeatWrapping;asphalt.repeat.set(2,19);asphalt.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
const roadMat=mat(0xffffff,.30,.42);roadMat.map=asphalt;roadMat.envMapIntensity=.75;
const railMat=mat(0x303c50,.33,.7),darkMat=mat(0x29354a,.4,.7),white=mat(0xb9d8e6,.55,.2,0xa9d9ff,.25),cyan=mat(0x5cfaff,.27,.15,0x39e6ff,2.3),amber=mat(0xffc274,.3,.2,0xff963a,2.4);
const glass=mat(0x354a6b,.22,.45),silver=mat(0x7d8caa,.3,.66);
const boxGeo=new THREE.BoxGeometry(1,1,1);
function box(parent,m,x,y,z,sx,sy,sz){const o=new THREE.Mesh(boxGeo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);parent.add(o);return o}
function mesh(parent,g,m,x=0,y=0,z=0){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);parent.add(o);return o}
const trackWidth=7.6;
const road=box(scene,roadMat,0,-.12,-61,trackWidth,.24,146);road.receiveShadow=true;
for(const s of [-1,1]){box(scene,railMat,s*3.93,.18,-61,.45,.36,146);box(scene,cyan,s*3.76,.39,-61,.035,.035,146);box(scene,railMat,s*4.12,-.2,-61,.16,.18,146)}
// Moving roadway stripes and lit guardrails.
const roadChunks=[];const chunkLength=12,chunkCount=11;
for(let i=0;i<chunkCount;i++){let g=new THREE.Group();scene.add(g);for(const x of [-1.12,1.12]){box(g,white,x,.015,0,.065,.016,5.5)}
 for(const s of [-1,1]){box(g,railMat,s*4.05,.72,0,.075,.09,chunkLength);box(g,silver,s*4.05,.46,-4,.10,.9,.12);box(g,silver,s*4.05,.46,4,.10,.9,.12);box(g,amber,s*3.66,.018,3,.12,.02,1.7);box(g,cyan,s*3.66,.02,-3,.10,.02,1.7)}
 roadChunks.push(g)}
const facadeMats=[];
for(let n=0;n<4;n++){const t=tex(512,512,(c,w,h)=>{c.drawImage(facadeImage,(n%2)*facadeImage.width/2,Math.floor(n/2)*facadeImage.height/2,facadeImage.width/2,facadeImage.height/2,0,0,w,h)});t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(1,2.5);
 const m=mat(0xffffff,.41,.30);m.map=t;m.emissiveMap=t;m.emissive=new THREE.Color(0xacc4ff);m.emissiveIntensity=.30;m.envMapIntensity=.65;facadeMats.push(m)}
const haloMap=tex(128,128,(c,w,h)=>{let g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,"#ffffff");g.addColorStop(.13,"#ffffffaa");g.addColorStop(.35,"#ffffff35");g.addColorStop(1,"#ffffff00");c.fillStyle=g;c.fillRect(0,0,w,h)});
function halo(parent,color,x,y,z,size,opacity=.55){const m=new THREE.SpriteMaterial({map:haloMap,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false});const a=new THREE.Sprite(m);a.position.set(x,y,z);a.scale.set(size,size,1);parent.add(a);return a}
const pink=mat(0xef88ff,.3,.2,0xe044ff,3);
// Soft projected illumination on the wet road. Shared materials avoid costly dynamic lights on phones.
const streakMap=tex(128,256,(c,w,h)=>{let g=c.createRadialGradient(w/2,h/2,1,w/2,h/2,w/2);g.addColorStop(0,'#ffffff95');g.addColorStop(.24,'#ffffff48');g.addColorStop(.65,'#ffffff14');g.addColorStop(1,'#ffffff00');c.save();c.translate(w/2,h/2);c.scale(1,2);c.translate(-w/2,-h/2);c.fillStyle=g;c.fillRect(0,0,w,h);c.restore()});
const surfaceGlow=new Map();const glowGeo=new THREE.PlaneGeometry(1,1);
function roadGlow(parent,color,x,z,width,length,opacity=.55){const key=color+':'+opacity;let m=surfaceGlow.get(key);if(!m){m=new THREE.MeshBasicMaterial({map:streakMap,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false,toneMapped:false});surfaceGlow.set(key,m)}const o=mesh(parent,glowGeo,m,x,.026,z);o.rotation.x=-Math.PI/2;o.scale.set(width,length,1);return o}
for(const g of roadChunks){for(const side of [-1,1]){roadGlow(g,0xffad59,side*3.23,3,1.5,5,.65);roadGlow(g,0x24d4f7,side*3.25,-3,1.45,5,.56)}}
const warmWindow=mat(0x9a704a,.27,.25,0xffbd73,1.1), neonGlass=mat(0x2d617d,.23,.55,0x2479b3,.42);
const foliage=mat(0xbb618e,.83,.03,0x6a284b,.28),foliageLight=mat(0xf0a2be,.78,.02,0x87426f,.25),trunk=mat(0x51404e,.82,.05);
const leavesGeo=new THREE.IcosahedronGeometry(.65,1),trunkGeo=new THREE.CylinderGeometry(.065,.13,1.35,6);
function planter(g,x,z){box(g,railMat,x,.25,z,.83,.5,1.12);mesh(g,trunkGeo,trunk,x,1.12,z);for(let n=0;n<4;n++){const a=n*Math.PI/2;const leaf=mesh(g,leavesGeo,n%2?foliage:foliageLight,x+Math.cos(a)*.37,1.9+(n%2)*.24,z+Math.sin(a)*.41);leaf.scale.set(1,.75,.9)}}

const neonMats=[cyan,amber,pink];
const buildingSegments=[],holograms=[];
const holoLine=new THREE.MeshBasicMaterial({color:0x54dfff,transparent:true,opacity:.76,depthWrite:false,toneMapped:false});
const holoCore=new THREE.MeshBasicMaterial({color:0x37aee8,transparent:true,opacity:.20,wireframe:true,depthWrite:false,toneMapped:false});
const holoHaloGeo=new THREE.TorusGeometry(1.45,.025,5,40),holoCoreGeo=new THREE.IcosahedronGeometry(.63,2);
function hologram(g,x,y,z){const h=new THREE.Group();h.position.set(x,y,z);g.add(h);mesh(h,holoCoreGeo,holoCore);const a=mesh(h,holoHaloGeo,holoLine);a.rotation.set(.85,.25,.5);const b=mesh(h,holoHaloGeo,holoLine);b.rotation.set(-.6,.9,-.35);b.scale.setScalar(1.15);halo(h,0x27dbff,0,0,0,3,.37);holograms.push(h);box(g,neonGlass,x,y-1.6,z,1.34,.12,1.34);box(g,cyan,x,y-1.51,z,.80,.045,.8)}
function tower(g,x,z,w,d,h,n){let m=facadeMats[n%4],y=h/2-3;box(g,m,x,y,z,w,h,d);box(g,darkMat,x,h-3,z,w*1.04,.22,d*1.04);if(n%3===0){box(g,m,x,h-1,z,w*.74,4,d*.78);box(g,neonMats[n%3],x,h+1.05,z,w*.76,.06,d*.8)};for(const sy of [h*.22-3,h*.61-3]){box(g,railMat,x,sy,z,w*1.045,.24,d*1.045);if(n%2===0)box(g,neonMats[n%3],x,sy+.15,z,w*1.055,.035,d*1.055)}if(n%3===0){box(g,glass,x,h-2,z,w*.55,2,d*.6);box(g,cyan,x,h-.9,z,w*.58,.07,d*.62)}else if(n%3===1){box(g,amber,x-w*.45,h*.55-3,z-d*.51,.06,h*.65,.05)}
 if(n%2===0){box(g,glass,x+w*.42,y,z-d*.52,w*.12,h,.12);box(g,cyan,x+w*.47,y,z-d*.6,.035,h*.8,.035)}
 if(n%4===0){box(g,railMat,x,h-3.1,z,.1,3,.1);box(g,amber,x,h-1.6,z,.17,.22,.17)}
}
for(let i=0;i<9;i++){let g=new THREE.Group();scene.add(g);for(let side of [-1,1]){let n=i*2+(side===1?1:0);let x=side*(8.7+rnd()*3.8),h=9+rnd()*23; tower(g,x,0,3.8+rnd()*2,6.5,h,n);tower(g,side*(15+rnd()*5),-5,6+rnd()*3,9,18+rnd()*25,n+2);
 box(g,railMat,side*5.0,-.45,0,1.55,.8,14);
 // Lamps and side signage.
 box(g,darkMat,side*4.8,1.8,-3,.1,3.6,.1);box(g,amber,side*4.55,3.55,-3,.62,.08,.23);halo(g,0xffbb73,side*4.55,3.55,-3,1.55,.52);
 if(n%2===0){box(g,darkMat,side*5.5,3.3,2,.26,3.4,1.6);box(g,neonMats[n%3],side*5.34,3.3,2,.05,2.9,.13);halo(g,n%3===0?0x45daff:n%3===1?0xffba70:0xdd6dff,side*5.25,3.3,2,2.5,.4)}
 if(n%3===0){box(g,glass,side*6.4,1.5,0,2.4,2.6,5.6);box(g,railMat,side*6.4,2.85,0,2.6,.18,5.7);box(g,amber,side*5.12,2.78,0,.065,.065,5.5);box(g,warmWindow,side*5.17,1.55,0,.04,1.7,4.6);for(let j=-1;j<2;j++)box(g,darkMat,side*5.12,1.55,j*1.52,.07,1.8,.08);roadGlow(g,0xffa65e,side*3.65,0,1.7,6,.45)}
 if(n%4===0)planter(g,side*5.0,4.2);
 if(n%3===1){box(g,neonGlass,side*5.8,4.1,-3,.13,5.2,1.35);box(g,cyan,side*5.72,4.1,-3,.035,3.8,.09);halo(g,0x3ebcfa,side*5.67,4.1,-3,2.6,.29)}
 }if(i===2||i===7)hologram(g,6.65,7.7,-1.7);buildingSegments.push(g)}
// Distant stationary skyline.
for(let i=0;i<16;i++){const s=i%2?1:-1;const h=22+rnd()*47;tower(scene,s*(16+rnd()*38),-100-rnd()*54,5+rnd()*8,7+rnd()*8,h,i)}
const planetMaterial=new THREE.ShaderMaterial({vertexShader:`varying vec3 vN; varying vec3 vP; void main(){vN=normalize(normalMatrix*normal);vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec3 vN;varying vec3 vP;void main(){vec3 n=normalize(vN);float lit=max(0.,dot(n,normalize(vec3(-.72,.45,.58))));float band=.5+.5*sin(vP.y*.87+sin(vP.x*.42)*.7+sin(vP.z*.7)*.4);float cloud=.5+.5*sin(vP.y*2.9+sin(vP.x*1.2)*.5+sin(vP.z)*.65);vec3 c=mix(vec3(.18,.22,.39),vec3(.67,.45,.69),band*.32+cloud*.085+.17);c*=.23+lit*1.24;float rim=pow(1.-max(0.,n.z),3.);c+=vec3(.32,.23,.5)*rim*.8;gl_FragColor=vec4(c,1.);}`});
const planet=mesh(scene,new THREE.SphereGeometry(8.7,40,28),planetMaterial,3,28,-145);
const ring=mesh(scene,new THREE.TorusGeometry(12.8,.075,6,70),new THREE.MeshBasicMaterial({color:0xbba7e7,transparent:true,opacity:.57}),3,28,-145);ring.rotation.x=1.0;ring.rotation.z=.4;
const contact=tex(128,128,(c,w,h)=>{let g=c.createRadialGradient(64,64,5,64,64,62);g.addColorStop(0,'#000000c0');g.addColorStop(.55,'#00000070');g.addColorStop(1,'#00000000');c.fillStyle=g;c.fillRect(0,0,w,h)});
const shadowMat=new THREE.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false,opacity:.8});
const shadow=mesh(scene,new THREE.PlaneGeometry(1.7,2.0),shadowMat,0,.025,0);shadow.rotation.x=-Math.PI/2;
const player=new THREE.Group();scene.add(player);
// The original character is rendered as a camera-facing transparent animated sprite.
const avatarImage=src=>new Promise((resolve,reject)=>{let i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error("Avatar konnte nicht geladen werden: "+src));i.src=src});
const [spriteImage,runSpriteImage]=await Promise.all([avatarImage("/runner-avatar-atlas.webp?v=1"),avatarImage("/runner-avatar-stride.webp?v=2")]).catch(e=>{document.getElementById("overlayText").textContent="Avatar konnte nicht geladen werden. Bitte neu laden.";throw e});
function spriteTexture(img){const t=new THREE.Texture(img);t.colorSpace=THREE.SRGBColorSpace;t.needsUpdate=true;t.minFilter=THREE.LinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;return t}
const poseTexture=spriteTexture(spriteImage),runTexture=spriteTexture(runSpriteImage);
// Cosmetics use the same TV sprite sheets and saved preference as Galaxy Space.
const STYLE_KEY="galaxy-runner-tv-style-v1";
let style={world:"auto",character:"classic"};
try{const saved=JSON.parse(localStorage.getItem(STYLE_KEY)||"null");if(saved){if(typeof saved.world==="string")style.world=saved.world;if(characters.some(x=>x.id===saved.character))style.character=saved.character}}catch{}
const customImages=Object.fromEntries(await Promise.all(["nova","rex","shadow","turn-a","turn-b"].map(async key=>[key,await avatarImage("/runner-tv-assets/"+key+".webp").catch(()=>null)])));
const availableCharacters=characters.filter(o=>!o.img||customImages[o.img]);
if(!availableCharacters.some(o=>o.id===style.character))style.character="classic";
const customTextures=Object.fromEntries(availableCharacters.filter(o=>o.img).map(o=>[o.img,spriteTexture(customImages[o.img])]));
const artDialog=$("runnerStyleDialog"),charList=$("runnerCharacters"),previewCanvas=$("runnerCharacterPreview");
function characterPreview(canvas,id,angle=0){const ctx=canvas.getContext("2d"),sheet=TURN_ATLAS[id]||TURN_ATLAS.classic,order=[0,1,2,3,4,3,2,1],step=Math.floor(angle)%8,f=sheet.frames[order[step]],im=customImages[sheet.key],height=canvas.height*.94,width=height*f[2]/f[3];ctx.clearRect(0,0,canvas.width,canvas.height);if(!im)return;ctx.save();ctx.translate(canvas.width/2,0);if(step>4)ctx.scale(-1,1);ctx.drawImage(im,...f,-width/2,canvas.height-height,width,height);ctx.restore()}
function paintChoices(){for(const b of charList.children)b.setAttribute("aria-pressed",String(b.dataset.id===style.character));const name=availableCharacters.find(o=>o.id===style.character).name;$("runnerStyleOpen").textContent="✦ "+name;$("runnerPreviewName").textContent=name;characterPreview(previewCanvas,style.character)}
for(const o of availableCharacters){const b=document.createElement("button"),view=document.createElement("canvas"),label=document.createElement("span");b.type="button";b.className="runner-choice";b.dataset.id=o.id;view.width=100;view.height=132;view.setAttribute("aria-hidden","true");characterPreview(view,o.id);label.textContent=o.name;b.append(view,label);b.onclick=()=>{style.character=o.id;try{localStorage.setItem(STYLE_KEY,JSON.stringify(style))}catch{};paintChoices();dirty=true};charList.append(b)}
$("runnerStyleOpen").onclick=()=>{if(mode==="starting"||mode==="playing")return;paintChoices();artDialog.showModal()};
$("runnerStyleClose").onclick=()=>artDialog.close();paintChoices();

const avatarMaterial=new THREE.SpriteMaterial({map:runTexture,transparent:true,alphaTest:.03,depthWrite:false,toneMapped:false});
const avatar=new THREE.Sprite(avatarMaterial);avatar.center.set(.5,0);player.add(avatar);avatar.renderOrder=3;
// Four distinct half-stride poses. Mirroring the second half guarantees both legs perform every phase.
const strideFrames=[{"x":184,"y":16,"w":300,"h":616,"anchor":0.578,"height":2.156},{"x":750,"y":17,"w":273,"h":592,"anchor":0.544,"height":2.072},{"x":204,"y":640,"w":280,"h":610,"anchor":0.541,"height":2.135},{"x":731,"y":640,"w":311,"h":609,"anchor":0.582,"height":2.132}];
const actionFrames=[{"x":637,"y":680,"w":287,"h":407,"anchor":0.547,"height":1.62},{"x":943,"y":800,"w":285,"h":385,"anchor":0.54,"height":1.32}];
let avatarFrame="";
function showAvatar(frame,mirror=false,action=false){const key=`classic:${action}:${frame}:${mirror}`;if(key===avatarFrame)return;avatarFrame=key;const f=(action?actionFrames:strideFrames)[frame],tex=action?poseTexture:runTexture,iw=tex.image.width,ih=tex.image.height;
 avatarMaterial.map=tex;tex.repeat.set((mirror?-1:1)*f.w/iw,f.h/ih);tex.offset.set((mirror?f.x+f.w:f.x)/iw,1-(f.y+f.h)/ih);
 avatar.scale.set(f.height*f.w/f.h,f.height,1);avatar.center.set(mirror?1-f.anchor:f.anchor,0);
}
function showCustomAvatar(character,frame){const key=character+":"+frame;if(key===avatarFrame)return;avatarFrame=key;
 const tex=customTextures[character],f=CHAR_FRAMES[character][frame],iw=tex.image.width,ih=tex.image.height;
 avatarMaterial.map=tex;tex.repeat.set(f[2]/iw,f[3]/ih);tex.offset.set(f[0]/iw,1-(f[1]+f[3])/ih);
 avatar.scale.set(f[5]*f[2]/f[3],f[5],1);avatar.center.set(f[4],0);}
const flyingCars=[];
const carTemplate=carAsset.scene;let carBounds=new THREE.Box3().setFromObject(carTemplate),carSize=carBounds.getSize(new THREE.Vector3()),carCenter=carBounds.getCenter(new THREE.Vector3());
function carModel(parent,width=1.75){const root=new THREE.Group(),obj=carTemplate.clone(true);const f=width/carSize.x;obj.position.set(-carCenter.x*f,-carBounds.min.y*f,-carCenter.z*f);obj.scale.setScalar(f);root.add(obj);parent.add(root);return root}
for(let i=0;i<5;i++){const g=new THREE.Group();scene.add(g);let car=carModel(g,2.4);car.rotation.y=(i%2?1:-1)*.25;halo(g,0x44eaff,0,.12,0,2.8,.33);flyingCars.push(g)}
// Open, chamfered gateway structure: strictly decorative, entire three-lane course remains passable.
const bridges=[];
const portalDark=mat(0x25364a,.31,.72),portalPanel=mat(0x52667c,.42,.55),portalTrim=mat(0xa6c8d1,.32,.72);
const gatePath=[[-3.73,.02],[-3.73,3.15],[-2.90,4.02],[2.90,4.02],[3.73,3.15],[3.73,.02]];
const gateGeo=new THREE.BoxGeometry(1,1,1);
const gateCyan=new THREE.MeshBasicMaterial({color:0x28ddff,toneMapped:false}),gateViolet=new THREE.MeshBasicMaterial({color:0xda70ff,toneMapped:false});
function beam(g,a,b,width,depth,m,z=0){const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);const o=mesh(g,gateGeo,m,(a[0]+b[0])/2,(a[1]+b[1])/2,z);o.scale.set(width,l+width*.24,depth);o.rotation.z=-Math.atan2(dx,dy);return o}
for(let i=0;i<4;i++){const g=new THREE.Group();scene.add(g);const light=i===2?gateViolet:gateCyan,lightColor=i===2?0xa35cff:0x32e6ff;
 for(let j=0;j<gatePath.length-1;j++){const a=gatePath[j],b=gatePath[j+1];beam(g,a,b,.48,.8,portalDark);beam(g,a,b,.36,.065,portalPanel,.43);beam(g,a,b,.105,.045,light,.485);}
 for(const side of [-1,1]){box(g,portalDark,side*3.73,.23,0,.77,.46,1.36);box(g,portalTrim,side*3.73,.48,0,.59,.12,1.0);box(g,amber,side*3.78,2.2,.46,.15,.83,.05);box(g,portalPanel,side*3.73,1.25,.44,.27,.21,.08);halo(g,lightColor,side*3.6,2.75,.48,2.25,.30);roadGlow(g,lightColor,side*3.1,.55,2.0,4.8,.75);roadGlow(g,0xffa74e,side*3.53,-.75,.75,2.6,.65)}
 box(g,portalDark,0,4.06,0,1.46,.63,.94);box(g,portalPanel,0,4.07,.49,1.16,.36,.055);box(g,light,0,4.04,.53,.9,.085,.035);halo(g,lightColor,0,4.02,.58,2.6,.27);roadGlow(g,lightColor,0,.12,6.6,1.75,.34);bridges.push(g)}
const shield=mesh(player,new THREE.SphereGeometry(1.15,24,16),new THREE.MeshPhysicalMaterial({color:0x43f8e6,transparent:true,opacity:.11,roughness:.18,metalness:.15,emissive:0x20d2df,emissiveIntensity:.3,depthWrite:false,side:THREE.DoubleSide}),0,1,0);shield.visible=false;
const magnet=mesh(player,new THREE.TorusGeometry(.8,.018,6,32),new THREE.MeshBasicMaterial({color:0xda70ff}),0,.6,0);magnet.rotation.x=Math.PI/2;magnet.visible=false;
const crystalMat=mat(0x2cc9c8,.22,.52,0x08d6db,.95),crystalInner=mat(0xb8ffff,.2,.3,0x33ffff,1.0);
const crystalGeo=new THREE.OctahedronGeometry(.23);const obstacleMats={magnet:mat(0xef8dff,.25,.35,0xc45dff,1.7),shield:mat(0x91ffc9,.25,.35,0x5bffc1,1.7)};
const itemPool=new Map(),unused={};
const cargo=mat(0x667789,.45,.6),cargoPanel=mat(0x303c4e,.46,.4),black=mat(0x111921,.7,.15);
const truckShell=mat(0x75889d,.42,.57),truckInset=mat(0x394b60,.44,.53),truckGlass=mat(0x172b3b,.22,.35),truckTire=mat(0x121a21,.88,.04),truckRed=mat(0xff9b58,.26,.25,0xff5933,1.8),truckCool=mat(0x80eaff,.27,.2,0x19bddd,1.1);
function freightPod(g){
 // Chamfered cargo body made as one extruded polygon: recognizable rear doors and tall vehicle silhouette.
 const sh=new THREE.Shape();sh.moveTo(-.77,.35);sh.lineTo(-.77,1.53);sh.lineTo(-.57,1.76);sh.lineTo(.57,1.76);sh.lineTo(.77,1.53);sh.lineTo(.77,.35);sh.lineTo(.58,.19);sh.lineTo(-.58,.19);sh.closePath();
 const bodyGeo=new THREE.ExtrudeGeometry(sh,{depth:2.08,bevelEnabled:true,bevelThickness:.055,bevelSize:.055,bevelSegments:1,steps:1});bodyGeo.translate(0,0,-1.04);mesh(g,bodyGeo,truckShell);
 box(g,truckInset,0,.91,1.11,1.36,1.21,.055);for(const side of [-1,1]){box(g,truckShell,side*.33,.93,1.15,.62,1.06,.10);box(g,truckInset,side*.67,.91,1.2,.055,1.06,.09);box(g,truckTire,side*.56,.23,-.67,.43,.40,.48);box(g,truckTire,side*.56,.23,.67,.43,.40,.48);box(g,truckRed,side*.58,.40,1.22,.28,.085,.04);box(g,truckRed,side*.58,1.45,1.15,.22,.085,.04);box(g,truckInset,side*.81,.82,0,.09,.21,1.78);box(g,truckCool,side*.81,.78,.32,.05,.035,.61);roadGlow(g,0xff7434,side*.48,1.4,.70,1.4,.7)}
 box(g,truckInset,0,.26,1.16,1.48,.14,.21);box(g,truckGlass,0,1.23,-1.13,1.27,.39,.065);box(g,truckCool,0,1.65,-.1,.92,.035,1.18);box(g,truckInset,0,.84,1.21,.055,.92,.055);
 // Geometric fleet mark, no text or real-world branding.
 for(const sign of [-1,1]){const o=box(g,truckCool,sign*.15,1.03,1.23,.03,.27,.04);o.rotation.z=sign*.55}box(g,truckCool,0,1.15,1.23,.29,.03,.04);
}
function createItem(kind){let g=new THREE.Group();g.userData.kind=kind;scene.add(g);
 if(kind==='crystal'||POWER[kind]){let m=kind==='crystal'?crystalMat:obstacleMats[kind];mesh(g,crystalGeo,m);let inner=mesh(g,new THREE.OctahedronGeometry(.11),crystalInner);let edge=new THREE.LineSegments(new THREE.EdgesGeometry(crystalGeo),new THREE.LineBasicMaterial({color:0xaaffff,transparent:true,opacity:.78}));g.add(edge);halo(g,kind==="crystal"?0x36ebdf:POWER[kind].color,0,0,0,.85,.58);g.scale.y=1.55;if(kind!=='crystal'){g.scale.x=1.55;g.scale.z=1.55;g.scale.y=2.1}return g}
 if(kind==='block'){freightPod(g)}
 if(kind==='jump'){box(g,cargo,0,.34,0,1.9,.65,.56);box(g,cargoPanel,0,.36,.33,1.66,.40,.08);for(const s of [-1,1])box(g,amber,s*.58,.49,.39,.45,.09,.035)}
 if(kind==='slide'){for(const s of [-1,1]){box(g,railMat,s*.84,1.04,0,.16,2.08,.42);box(g,cyan,s*.75,1.40,.23,.045,1.3,.04)}box(g,cargo,0,1.55,0,1.91,.37,.45);box(g,cyan,0,1.43,.25,1.68,.06,.05)}
 return g}
const used=new Set();
function updateItems(){used.clear();for(const o of run.items){if(!o.attract&&(o.z<-5||o.z>88))continue;let g=itemPool.get(o);if(!g){let a=unused[o.kind];g=a?.pop()||createItem(o.kind);itemPool.set(o,g)}used.add(o);g.visible=true;g.position.set((o.lane-1)*LANE*laneScale,0,-o.z*Z);if(o.kind==='crystal'||POWER[o.kind]){g.position.y=crystalY(run,o);if(o.attract)g.position.set(o.attract.x,o.attract.y,o.attract.z);g.rotation.y=run.elapsed*2.7+o.z*.1}}
 for(const [o,g] of itemPool)if(!used.has(o)){g.visible=false;(unused[o.kind]??=[]).push(g);itemPool.delete(o)}}
const pickupFx=Array.from({length:16},()=>{let g=new THREE.Group();scene.add(g);let flare=halo(g,0x68fff0,0,0,0,.65,.6);flare.material.depthTest=false;let r=mesh(g,new THREE.TorusGeometry(.23,.015,6,24),new THREE.MeshBasicMaterial({color:0x9fffff,transparent:true,depthWrite:false,depthTest:false}),0,0,0);r.renderOrder=10;g.visible=false;return {g,flare,r}});
function showPickups(){pickupFx.forEach(({g,flare,r},i)=>{const p=run.pickups[i];g.visible=!!p;if(!p)return;let a=(run.elapsed-p.time)/.46;g.position.set(p.x,p.y,p.z);g.scale.setScalar(.6+a*1.35);flare.material.opacity=(1-a)*.64;r.material.opacity=(1-a)*.85;r.quaternion.copy(camera.quaternion)})}
function cycle(i,len,count,d){return 6-((i*len+d)%(len*count)+len*count)%(len*count)}

function updateScene(){
 const d=run.distance*Z;
 roadChunks.forEach((g,i)=>{g.position.z=cycle(i,chunkLength,chunkCount,-d)});
 buildingSegments.forEach((g,i)=>{g.position.z=cycle(i,14,9,-d)});holograms.forEach((g,i)=>{g.rotation.y=run.elapsed*.45+i;g.position.y=7.7+Math.sin(run.elapsed*1.6+i)*.15});
 asphalt.offset.y=d/146*19;bridges.forEach((g,i)=>{g.position.z=cycle(i,40,4,30-d)});flyingCars.forEach((g,i)=>{g.position.set((i%2?1:-1)*(6.6+i%3),5.5+i%3*2,cycle(i,29,5,-d-run.elapsed*8)-9)})
 const sliding=run.slide>0,jumping=run.jump>0;
 const x=run.x*laneScale,t=run.elapsed*12;
 player.position.set(x,run.jump*.95,0);
 const pose=runPose(run.stride),phase=run.stride*Math.PI*2;
 const selected=availableCharacters.find(o=>o.id===style.character);if(selected?.img)showCustomAvatar(selected.img,sliding?5:jumping?4:Math.floor(run.stride*4)%4);else if(sliding||jumping)showAvatar(sliding?1:0,false,true);else showAvatar(pose.index,pose.mirror);
 avatar.position.set(sliding||jumping?0:Math.sin(phase)*.018,sliding||jumping?0:.025*(1-Math.cos(phase*2)),0);
 avatarMaterial.rotation=(run.lane-1-run.x/LANE)*-.075+(sliding||jumping?0:Math.sin(phase)*.018);
 shadow.position.x=x;shadow.material.opacity=jumping?.35:.8;
 shield.visible=run.power.shield>0;magnet.visible=run.power.magnet>0;magnet.rotation.z=run.elapsed*2;
 updateItems();showPickups();
 const portrait=camera.aspect<.85;camera.position.set(x*.92,portrait?3.35:3.45,portrait?5.85:6.25);camera.lookAt(x*.80,1.30,-8.5);
 renderer.render(scene,camera);
}
function batchStatic(group){const batches=new Map();for(const obj of [...group.children]){if(!obj.isMesh||obj.isInstancedMesh||obj.children.length||Array.isArray(obj.material)||obj.material.transparent)continue;const key=obj.geometry.uuid+obj.material.uuid+obj.castShadow+obj.receiveShadow;(batches.get(key)||batches.set(key,[]).get(key)).push(obj)}
 for(const list of batches.values()){if(list.length<3)continue;const first=list[0],inst=new THREE.InstancedMesh(first.geometry,first.material,list.length);inst.castShadow=first.castShadow;inst.receiveShadow=first.receiveShadow;list.forEach((obj,i)=>{obj.updateMatrix();inst.setMatrixAt(i,obj.matrix);group.remove(obj)});inst.instanceMatrix.needsUpdate=true;inst.computeBoundingSphere();group.add(inst)}}
for(const group of [...roadChunks,...buildingSegments,...bridges,scene])batchStatic(group);
function resize3D(){let r=canvas.getBoundingClientRect();camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.fov=camera.aspect>1.3?55:61;camera.updateProjectionMatrix();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);dirty=true}
window.addEventListener('resize',resize3D);if(window.ResizeObserver)new ResizeObserver(resize3D).observe(canvas);
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();pause();$( 'overlayText').textContent='Grafikverbindung verloren. Bitte Seite neu laden.'; $('play').disabled=true});
resize3D();$('play').disabled=false;$('play').textContent='Spiel starten';setHud();
let hudLast=0,choiceFrame=-1;function frame(now){let dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;if(mode==='playing'){accumulator+=dt;while(accumulator>=STEP&&!run.dead){run.step(STEP);run.ticks++;captureWallet(run);accumulator-=STEP}if(run.dead)end();if(now-hudLast>90){setHud();hudLast=now}dirty=true}if(dirty){updateScene();dirty=false}if(artDialog.open){const angle=Math.floor(now/700)%8;if(angle!==choiceFrame){choiceFrame=angle;characterPreview(previewCanvas,style.character,angle)}}requestAnimationFrame(frame)}requestAnimationFrame(frame);



 // Public support ID is a one-way hash, never the wallet's private browser key.
 async function setupSupportId(){if(!rankPrefs.player)return;const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("galaxy-wallet:"+rankPrefs.player)));$("runnerSupportId").value=Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("");}
 setupSupportId().catch(()=>{$("runnerSupportId").value="Nicht verfügbar"});
 $("runnerCopyId").onclick=async()=>{try{await navigator.clipboard.writeText($("runnerSupportId").value);$("runnerCopyStatus").textContent="Spieler-ID kopiert."}catch{$("runnerSupportId").select();$("runnerCopyStatus").textContent="Bitte markierte Spieler-ID kopieren."}};
 setInterval(()=>{if(!document.hidden&&!walletClaims)refreshWallet()},30000);

$("runnerChooseMode").addEventListener("click",e=>{if(mode==="starting"){e.preventDefault();return}if(mode==="paused"&&!confirm("Diesen Lauf beenden und ein anderes Spiel auswählen?"))e.preventDefault()});
