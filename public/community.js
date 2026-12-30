"use strict";
(() => {
const $=id=>document.getElementById(id);
const PREF="mini-community-profile-v1", SECRET="mini-community-secret-v1";
const RESUME_KEY="mini-community-join-v1",RESUME_TTL=24*60*60*1000;
const statusText={online:"Online",away:"Abwesend",busy:"Beschäftigt",offline:"Offline",blocked:"Blockiert"};
function presenceFor(id){if(isAdminThread(id))return ws?.readyState===WebSocket.OPEN?'online':'offline';if(prefs.blocks.includes(id))return "blocked";const u=users.get(id);return u&&ws?.readyState===WebSocket.OPEN?(["online","away","busy"].includes(u.status)?u.status:"online"):"offline"}
function presenceLabel(id){if(isAdminThread(id))return node('span','presence-label','Verwaltung · privat');const state=presenceFor(id);return node("span","presence-label "+state,statusText[state])}
function canSend(id){return !!id&&users.has(id)&&!prefs.blocks.includes(id)&&ws?.readyState===WebSocket.OPEN}
function saveDraft(){if(!selected)return;const value=$("messageInput").value;if(value){drafts.delete(selected);drafts.set(selected,value);while(drafts.size>100)drafts.delete(drafts.keys().next().value)}else drafts.delete(selected)}
const ADMIN_PREFIX="admin-case:";
const isAdminThread=id=>typeof id==="string"&&id.startsWith(ADMIN_PREFIX);
const users=new Map(), threads=new Map(), drafts=new Map(), replyDrafts=new Map();
const validReplyId=id=>typeof id==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(id);
let onlineCount=0,self=null,selected=null,ws=null,desired=false,retry=0,retryTimer=0,filter="all",inboxFilter="all",db=null,storageWarned=false,typingTimer=0,lastTyping=0;
let prefs={name:"",gender:"",city:"",status:"online",age:"",interests:"",bio:"",intent:"",languages:"",photo:"",theme:"ice",sound:"on",blocks:[],blockNames:Object.create(null),favorites:[],pins:[]};
try{const p=JSON.parse(localStorage.getItem(PREF)||"null");if(p&&typeof p==="object"){for(const k of ["name","gender","city","status","age","interests","bio","intent","languages","photo","theme","sound"])if(typeof p[k]==="string")prefs[k]=p[k];for(const k of ["blocks","favorites","pins"])if(Array.isArray(p[k]))prefs[k]=p[k].filter(v=>typeof v==="string").slice(0,200);if(p.blockNames&&typeof p.blockNames==="object")for(const id of prefs.blocks)if(/^[a-f0-9]{40}$/.test(id)&&typeof p.blockNames[id]==="string")prefs.blockNames[id]=p.blockNames[id].slice(0,24)}}catch{}
let secret;try{secret=localStorage.getItem(SECRET)}catch{}
if(!/^[a-f0-9]{64}$/.test(secret||"")){secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");try{localStorage.setItem(SECRET,secret)}catch{}}
function savePrefs(){try{localStorage.setItem(PREF,JSON.stringify(prefs))}catch{storageWarning()}}
function storageWarning(){if(!storageWarned){storageWarned=true;notify("Lokale Speicherung ist in diesem Browser nicht verfügbar. Nachrichten bleiben nur bis zum Schließen erhalten.")}}
const themes=["ice","pink","black","gold"];if(!themes.includes(prefs.theme))prefs.theme="ice";document.documentElement.dataset.chatTheme=prefs.theme;
let soundContext=null,lastSound=0;
function unlockSound(){try{const A=window.AudioContext||window.webkitAudioContext;if(A){soundContext??=new A();if(soundContext.state==="suspended")soundContext.resume().catch(()=>{})}}catch{}}
function playNotice(){if(prefs.sound!=="on"||!soundContext||soundContext.state!=="running"||Date.now()-lastSound<800)return;lastSound=Date.now();try{const t=soundContext.currentTime,o=soundContext.createOscillator(),g=soundContext.createGain();o.type="sine";o.frequency.setValueAtTime(660,t);o.frequency.setValueAtTime(880,t+.08);g.gain.setValueAtTime(.035,t);g.gain.exponentialRampToValueAtTime(.001,t+.22);o.connect(g);g.connect(soundContext.destination);o.start(t);o.stop(t+.23)}catch{}}
function notify(s){$("notice").textContent=s;$("notice").hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>$("notice").hidden=true,4200)}
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
let pendingReport=null,reportWidget=null,reportTargetId=null;
$("reportDetails").addEventListener("toggle",()=>{if(!$("reportDetails").open||pendingReport)return;reportTargetId=selected;const t=threads.get(reportTargetId);reportWidget=window.GalaxyReportEvidence.mount($("reportEvidence"),(t?.messages||[]).filter(m=>!m.deleted&&!m.voice&&!m.flirt&&!m.gift&&m.state!=="failed"&&m.state!=="pending").map(m=>({text:m.text,direction:m.mine?"sent":"received",at:m.at})));});
function reportFeedback(message){const el=$("reportFeedback");el.textContent=message;if(message&&$("optionsDialog").open){try{el.scrollIntoView({block:"nearest"});}catch(_){}}}
function finishReport(message,success=false,requestId=""){
 if(requestId&&pendingReport?.id!==requestId)return;
 if(pendingReport)clearTimeout(pendingReport.timer);
 pendingReport=null;$("reportButton").disabled=success;
 $("reportButton").textContent=success?"✓ Gespeichert":"An Admin melden";
 reportFeedback(message);notify(message);
}


/* Private voice notes: only microphone recordings deliberately sent by the user. */
const VOICE_MAX=96*1024,VOICE_LIMIT=15,VOICE_LOCAL_LIMIT=80;
const VOICE_TEXT="🎙️ Sprachnachricht";
const voiceMimes=new Set(["audio/webm","audio/ogg","audio/mp4"]);
let voiceDraft=null,voicePlayer=null,voiceKey="";
function validVoice(v){return !!v&&voiceMimes.has(v.mime)&&Number.isInteger(v.seconds)&&v.seconds>=1&&v.seconds<=VOICE_LIMIT&&typeof v.data==="string"&&v.data.length>=16&&v.data.length<=VOICE_MAX*4/3&&v.data.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(v.data);}
function voiceSupported(){return !!(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder)}
function voiceTime(n){n=Math.max(0,Math.floor(Number(n)||0));return Math.floor(n/60)+":"+String(n%60).padStart(2,"0")}
function syncVoicePlayer(){
    for(const row of document.querySelectorAll("[data-voice-key]")){
        const active=row.dataset.voiceKey===voiceKey&&voicePlayer,playing=active&&!voicePlayer.paused&&!voicePlayer.ended;
        const seconds=Number(row.dataset.voiceSeconds)||0,elapsed=active?Math.min(seconds,voicePlayer.currentTime||0):0;
        const btn=row.querySelector("button");btn.textContent=playing?"Ⅱ":"▶";btn.setAttribute("aria-label",playing?"Sprachnachricht pausieren":"Sprachnachricht abspielen");
        row.querySelector("progress").value=seconds?Math.min(1,elapsed/seconds):0;row.querySelector("small").textContent=playing||elapsed>0?voiceTime(elapsed)+" / "+voiceTime(seconds):voiceTime(seconds);
    }
}
function stopVoicePlayback(){if(voicePlayer){voicePlayer.pause();voicePlayer.removeAttribute("src");voicePlayer.load();voicePlayer=null;}voiceKey="";syncVoicePlayer()}
function playVoice(key,v){
    if(!validVoice(v)||voiceDraft&&voiceDraft.phase!=="ready")return;
    if(voicePlayer&&voiceKey===key){if(!voicePlayer.paused){voicePlayer.pause();syncVoicePlayer();return;}if(voicePlayer.ended)voicePlayer.currentTime=0;}
    else{stopVoicePlayback();voiceKey=key;const audio=new Audio();voicePlayer=audio;audio.preload="none";audio.src="data:"+v.mime+";base64,"+v.data;
        for(const event of ["play","pause","timeupdate","ended"])audio.addEventListener(event,()=>{if(voicePlayer===audio)syncVoicePlayer()});
        audio.addEventListener("error",()=>{if(voicePlayer===audio){stopVoicePlayback();notify("Dieses Audioformat kann hier nicht abgespielt werden.")}});
    }
    const audio=voicePlayer;audio.play().catch(()=>{if(voicePlayer===audio){stopVoicePlayback();notify("Sprachnachricht konnte nicht abgespielt werden.")}});
}
function voicePlayerRow(key,v){
    const row=node("div","voice-player"),button=node("button","voice-play","▶"),meta=node("div","voice-meta"),bar=node("progress","voice-progress"),duration=node("small","",""+voiceTime(v.seconds));
    row.dataset.voiceKey=key;row.dataset.voiceSeconds=String(v.seconds);button.type="button";button.setAttribute("aria-label","Sprachnachricht abspielen");button.onclick=()=>playVoice(key,v);
    bar.max=1;bar.value=0;bar.setAttribute("aria-label","Wiedergabefortschritt");meta.append(node("strong","","Sprachnachricht"),bar,duration);row.append(button,meta);return row;
}
function trimVoiceHistory(current){
    const entries=[];
    for(const t of threads.values())for(const m of t.messages)if(m.voice)entries.push({t,m});
    entries.sort((a,b)=>(b.m.at||0)-(a.m.at||0));
    const changed=new Set();for(const {t,m} of entries.slice(VOICE_LOCAL_LIMIT)){if(voiceKey===t.user.id+":"+m.id)stopVoicePlayback();delete m.voice;m.voiceExpired=true;m.text="🎙️ Sprachnachricht (nicht mehr lokal verfügbar)";changed.add(t);}
    for(const t of changed)if(t!==current)persist(t);
}
function syncVoiceControls(){
    const d=voiceDraft,blocked=prefs.blocks.includes(selected);
    $("voicePanel").hidden=!d;$("messageForm").hidden=blocked||!!d;
    $("voiceButton").disabled=!canSend(selected)||!voiceSupported()||!!callState;
    $("privateCallButton").disabled=!canSend(selected)||!!callState||!!d||users.get(selected)?.status==="busy";
    $("voiceButton").title=voiceSupported()?"Sprachnachricht aufnehmen":"Dieser Browser unterstützt keine Sprachaufnahme";
    $("voiceStop").hidden=d?.phase!=="recording";$("voiceSend").hidden=d?.phase!=="ready";
    $("voicePreview").hidden=d?.phase!=="ready";
    if(d)$("voiceStatus").textContent=d.phase==="requesting"?"Mikrofon wird geöffnet …":d.phase==="processing"?"Aufnahme wird vorbereitet …":d.phase==="recording"?"● "+voiceTime((Date.now()-d.started)/1000)+" / 0:15":"Aufnahme anhören oder senden";
}
function releaseVoice(d){clearInterval(d.timer);if(d.recorder&&d.recorder.state!=="inactive")try{d.recorder.stop()}catch{}d.stream?.getTracks().forEach(t=>t.stop());}
function cancelVoice(message=""){
    const d=voiceDraft;if(!d)return;voiceDraft=null;releaseVoice(d);if(voiceKey==="draft")stopVoicePlayback();$("voicePreview").replaceChildren();syncVoiceControls();if(message)notify(message);
}
function stopRecording(){
    const d=voiceDraft;if(!d||d.phase!=="recording")return;d.seconds=Math.min(VOICE_LIMIT,Math.max(1,Math.ceil((Date.now()-d.started)/1000)));d.phase="processing";syncVoiceControls();releaseVoice(d);
}
async function startRecording(){
    if(voiceDraft||!canSend(selected)||callState)return;if(!voiceSupported()){notify("Sprachaufnahme wird von diesem Browser nicht unterstützt.");return;}
    stopVoicePlayback();setGiftPanel(false);$("emojiPanel").hidden=true;
    const d={peer:selected,phase:"requesting",chunks:[],bytes:0,stream:null,recorder:null,timer:null};voiceDraft=d;syncVoiceControls();
    try{
        const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false});
        if(voiceDraft!==d){stream.getTracks().forEach(t=>t.stop());return;}d.stream=stream;
        if(!canSend(d.peer)||selected!==d.peer||callState||document.hidden){cancelVoice();return;}
        const formats=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4","audio/webm"];
        const format=formats.find(x=>MediaRecorder.isTypeSupported?.(x));
        const options={audioBitsPerSecond:24000,...(format?{mimeType:format}:{})};
        const rec=new MediaRecorder(stream,options);d.recorder=rec;
        rec.ondataavailable=e=>{if(voiceDraft!==d||!e.data.size)return;d.bytes+=e.data.size;if(d.bytes>VOICE_MAX){cancelVoice("Aufnahme zu groß. Bitte kürzer aufnehmen.");return;}d.chunks.push(e.data)};
        rec.onerror=()=>{if(voiceDraft===d)cancelVoice("Mikrofonaufnahme fehlgeschlagen.")};
        rec.onstop=async()=>{
            if(voiceDraft!==d)return;clearInterval(d.timer);stream.getTracks().forEach(t=>t.stop());d.phase="processing";syncVoiceControls();
            try{
                const mime=(rec.mimeType||d.chunks[0]?.type||"").split(";")[0].toLowerCase(),blob=new Blob(d.chunks,{type:mime});d.chunks=[];
                if(!voiceMimes.has(mime)||!blob.size||blob.size>VOICE_MAX)throw Error("format");
                const reader=new FileReader();const data=await new Promise((ok,fail)=>{reader.onload=()=>ok(String(reader.result).split(",")[1]);reader.onerror=fail;reader.readAsDataURL(blob)});
                if(voiceDraft!==d)return;const voice={mime,data,seconds:d.seconds||Math.min(VOICE_LIMIT,Math.max(1,Math.ceil((Date.now()-d.started)/1000)))};if(!validVoice(voice))throw Error("format");
                d.voice=voice;d.phase="ready";$("voicePreview").replaceChildren(voicePlayerRow("draft",voice));syncVoiceControls();syncVoicePlayer();
            }catch{if(voiceDraft===d)cancelVoice("Aufnahme konnte nicht gespeichert werden. Bitte erneut versuchen.")}
        };
        d.started=Date.now();rec.start(250);d.phase="recording";syncVoiceControls();d.timer=setInterval(()=>{if(voiceDraft!==d)return;if(Date.now()-d.started>=VOICE_LIMIT*1000)stopRecording();else syncVoiceControls()},150);
    }catch{if(voiceDraft===d)cancelVoice("Mikrofon nicht verfügbar. Bitte erlaube den Mikrofonzugriff.")}
}
function sendVoice(){
    const d=voiceDraft,t=d&&threads.get(d.peer);if(!d||d.phase!=="ready"||!t||!validVoice(d.voice))return;
    if(selected!==d.peer||!canSend(d.peer)){cancelVoice("Nutzer ist gerade nicht erreichbar.");return;}
    if(ws.bufferedAmount>16384){notify("Verbindung gerade langsam. Bitte erneut versuchen.");return;}
    const id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    const original=replySource(t,replyDrafts.get(d.peer)),reference=original&&!original.deleted?{replyTo:original.id}:{};
    const m={id,text:VOICE_TEXT,voice:d.voice,at:Date.now(),mine:true,state:"pending",senderName:self?.name||prefs.name||"Ich",senderGender:self?.gender||prefs.gender,...reference};
    if(!send({type:"message",to:d.peer,text:VOICE_TEXT,id,voice:d.voice,...reference})){notify("Keine Verbindung. Bitte erneut versuchen.");return;}
    t.messages.push(m);replyDrafts.delete(d.peer);cancelVoice();trimVoiceHistory(t);persist(t);renderMessages();renderLists();
}
$("voiceButton").onclick=startRecording;
$("voiceStop").onclick=stopRecording;
$("voiceCancel").onclick=()=>cancelVoice();
$("voiceSend").onclick=sendVoice;


/* Galaxy Games: server-authoritative game sessions. */
const gameCatalog=Object.freeze({ttt:{title:"Tic-Tac-Toe",size:9},four:{title:"Vier in einer Reihe",size:42},rps:{title:"Schnick-Schnack-Schnuck",size:0}});
const gameHands=Object.freeze({rock:"✊ Stein",paper:"✋ Papier",scissors:"✌️ Schere"});
const gameName=g=>gameCatalog[g.kind]?.title||gameCatalog.ttt.title;
let gameState=null,gameCollapsed=false;
const validGameState=g=>g&&typeof g.id==="string"&&g.peer&&/^[a-f0-9]{40}$/.test(g.peer.id)&&typeof g.peer.name==="string"&&Object.hasOwn(gameCatalog,g.kind)&&["X","O"].includes(g.mark)&&["invite","active","finished"].includes(g.phase)&&Array.isArray(g.board)&&g.board.length===gameCatalog[g.kind].size&&g.board.every(x=>["","X","O"].includes(x))&&["","X","O"].includes(g.turn)&&["","X","O","draw"].includes(g.result)&&(g.kind!=="rps"||((g.choice===""||Object.hasOwn(gameHands,g.choice))&&typeof g.opponentReady==="boolean"&&(g.phase!=="finished"||Object.hasOwn(gameHands,g.opponentChoice))));
function gameStatus(g){
    if(g.phase==="invite")return g.mark==="X"?"Einladung gesendet …":g.peer.name+" möchte mit dir spielen.";
    if(g.phase==="finished")return g.result==="draw"?"Unentschieden!":g.result===g.mark?"Du hast gewonnen! 🎉":"Dein Spielpartner hat gewonnen.";
    if(g.kind==="rps")return g.choice?"Warte auf die Wahl deines Spielpartners …":"Wähle Stein, Papier oder Schere.";
    return g.turn===g.mark?"Du bist dran":"Dein Spielpartner ist dran";
}
function renderGame(){
    const g=gameState,selectedGame=g&&g.peer.id===selected&&!prefs.blocks.includes(g.peer.id),inProgress=g&&g.phase!=="finished";
    const visible=!!selectedGame&&!gameCollapsed&&(!matchMedia("(max-width:730px)").matches||$("workspace").dataset.mobile==="chat");
    $("gamePanel").hidden=!visible;
    $("gameBanner").hidden=!g||visible||prefs.blocks.includes(g.peer.id)||!self;
    $("gameMenuButton").disabled=!canSend(selected)&&!g;
    $("gameMenuButton").textContent="🎮 Galaxy Games";
    $("gamesResume").hidden=!g;
    $("gamesResume").textContent=g?"Spiel öffnen · "+gameName(g):"Spiel öffnen";
    for(const b of $("gamesChoices").querySelectorAll("[data-game-kind]"))b.disabled=!canSend(selected)||!!inProgress;
    if(!g)return;
    const status=gameStatus(g),playable=g.phase==="active"&&canSend(g.peer.id);
    $("gameTitle").textContent="🎮 "+gameName(g);
    $("gamePanel").dataset.kind=g.kind;
    $("gamePanel").setAttribute("aria-label",gameName(g));
    $("gameBannerText").textContent=g.peer.name+" · "+(g.phase==="invite"?"Spieleinladung":g.phase==="finished"?"Spiel beendet":gameName(g));
    $("gameStatus").textContent=status;
    $("gameSymbol").textContent=g.phase==="invite"?"":g.kind==="rps"?(g.phase==="finished"?gameHands[g.choice]+" · "+gameHands[g.opponentChoice]:g.choice?"Deine Wahl: "+gameHands[g.choice]:g.opponentReady?"Partner hat gewählt":"Beide wählen verdeckt"):g.kind==="four"?(g.mark==="X"?"Du spielst Blau":"Du spielst Pink"):"Du spielst "+g.mark;
    $("gameBoard").hidden=g.phase==="invite"||g.kind!=="ttt";
    $("fourGame").hidden=g.phase==="invite"||g.kind!=="four";
    $("rpsGame").hidden=g.phase==="invite"||g.kind!=="rps";
    $("gameAccept").hidden=g.phase!=="invite"||g.mark!=="O";
    $("gameDecline").hidden=g.phase!=="invite"||g.mark!=="O";
    $("gameEnd").hidden=g.phase==="invite"&&g.mark==="O";
    $("gameEnd").textContent=g.phase==="finished"?"Schließen":g.phase==="invite"?"Abbrechen":"Beenden";
    $("gameReplay").hidden=g.phase!=="finished";
    $("gameReplay").disabled=!canSend(g.peer.id);
    if(g.kind==="ttt")for(const [i,b] of Array.from($("gameBoard").children).entries()){
        b.textContent=g.board[i];b.dataset.mark=g.board[i];b.disabled=!playable||g.turn!==g.mark||!!g.board[i];
        b.setAttribute("aria-label","Feld "+(i+1)+(g.board[i]?", "+g.board[i]:", frei"));
    }
    if(g.kind==="four"){
        for(const [i,b] of Array.from($("fourColumns").children).entries())b.disabled=!playable||g.turn!==g.mark||!!g.board[i];
        for(const [i,cell] of Array.from($("fourBoard").children).entries()){
            cell.dataset.mark=g.board[i];cell.setAttribute("aria-label","Reihe "+(Math.floor(i/7)+1)+", Spalte "+(i%7+1)+(g.board[i]?(g.board[i]==="X"?", Blau":", Pink"):", frei"));
        }
    }
    if(g.kind==="rps"){
        for(const b of $("rpsGame").querySelectorAll("[data-hand]")){b.disabled=!playable||!!g.choice;b.setAttribute("aria-pressed",String(g.choice===b.dataset.hand));}
    }
}
function gameInvite(peer,kind){
    if(!Object.hasOwn(gameCatalog,kind)||!canSend(peer)){notify("Spielpartner ist nicht erreichbar.");return;}
    if(gameState&&gameState.phase!=="finished"){notify("Beende zuerst dein aktuelles Spiel.");return;}
    if(send({type:"game-invite",to:peer,kind}))notify("Spieleinladung wird gesendet …");
    else notify("Keine Verbindung.");
}
function openGame(){
    const g=gameState;if(!g||prefs.blocks.includes(g.peer.id))return;
    if($("gamesDialog").open)$("gamesDialog").close();
    gameCollapsed=false;openChat(users.get(g.peer.id)||threads.get(g.peer.id)?.user||g.peer);renderGame();
}
function resetGame(message=""){
    gameState=null;gameCollapsed=false;renderGame();if(message)notify(message);
}
function handleGameEvent(d){
    if(d.type==="game-error"){notify(d.message||"Spiel nicht verfügbar.");return;}
    if(d.type==="game-ended"){if(gameState?.id===d.id)resetGame(d.message);return;}
    if(d.type!=="game-state")return;
    // The original Tic-Tac-Toe server did not include a game kind.
    d={...d,kind:d.kind??"ttt"};
    if(!validGameState(d)||prefs.blocks.includes(d.peer.id))return;
    const fresh=gameState?.id!==d.id;
    gameState=d;if(fresh){gameCollapsed=false;if(d.phase==="invite"&&d.mark==="O"){playNotice();notify(d.peer.name+" lädt dich zu "+gameName(d)+" ein.");}}
    renderGame();
}
for(let i=0;i<9;i++){
    const b=node("button","game-cell");b.type="button";b.setAttribute("aria-label","Feld "+(i+1));b.onclick=()=>{
        const g=gameState;if(g?.kind==="ttt"&&g.phase==="active"&&g.turn===g.mark&&!g.board[i]&&canSend(g.peer.id))send({type:"game-move",id:g.id,cell:i});
    };$("gameBoard").append(b);
}
for(let i=0;i<7;i++){
    const b=node("button","four-drop","↓");b.type="button";b.setAttribute("aria-label","Stein in Spalte "+(i+1)+" werfen");
    b.onclick=()=>{const g=gameState;if(g?.kind==="four"&&g.phase==="active"&&g.turn===g.mark&&!g.board[i]&&canSend(g.peer.id))send({type:"game-move",id:g.id,cell:i})};
    $("fourColumns").append(b);
}
for(let i=0;i<42;i++)$("fourBoard").append(node("span","four-slot"));
for(const b of $("rpsGame").querySelectorAll("[data-hand]"))b.onclick=()=>{const g=gameState;if(g?.kind==="rps"&&g.phase==="active"&&!g.choice&&canSend(g.peer.id))send({type:"game-move",id:g.id,choice:b.dataset.hand})};
$("gameMenuButton").onclick=()=>{$("optionsDialog").close();renderGame();if(!$("gamesDialog").open)$("gamesDialog").showModal()};
$("gamesResume").onclick=openGame;
for(const b of $("gamesChoices").querySelectorAll("[data-game-kind]"))b.onclick=()=>{const kind=b.dataset.gameKind;$("gamesDialog").close();gameInvite(selected,kind)};
$("gameBannerOpen").onclick=openGame;
$("gameMinimize").onclick=()=>{gameCollapsed=true;renderGame()};
$("gameAccept").onclick=()=>{const g=gameState;if(g?.phase==="invite"&&g.mark==="O")send({type:"game-response",id:g.id,accept:true})};
$("gameDecline").onclick=()=>{const g=gameState;if(g?.phase==="invite"&&g.mark==="O")send({type:"game-response",id:g.id,accept:false})};
$("gameEnd").onclick=()=>{const g=gameState;if(!g)return;if(g.phase==="finished")resetGame();else send({type:"game-end",id:g.id})};
$("gameReplay").onclick=()=>{const g=gameState;if(g?.phase==="finished")gameInvite(g.peer.id,g.kind)};


/* Browser-local text translation. Never send message text to a translation endpoint. */
const translateLanguages=Object.freeze({de:"Deutsch",en:"Englisch",tr:"Türkisch",ar:"Arabisch",bg:"Bulgarisch",bn:"Bengalisch",zh:"Chinesisch (vereinfacht)","zh-Hant":"Chinesisch (traditionell)",da:"Dänisch",fi:"Finnisch",fr:"Französisch",el:"Griechisch",he:"Hebräisch",hi:"Hindi",id:"Indonesisch",it:"Italienisch",ja:"Japanisch",kn:"Kannada",ko:"Koreanisch",hr:"Kroatisch",lt:"Litauisch",mr:"Marathi",nl:"Niederländisch",no:"Norwegisch",pl:"Polnisch",pt:"Portugiesisch",ro:"Rumänisch",ru:"Russisch",sv:"Schwedisch",sk:"Slowakisch",sl:"Slowenisch",es:"Spanisch",ta:"Tamil",te:"Telugu",th:"Thailändisch",cs:"Tschechisch",uk:"Ukrainisch",hu:"Ungarisch",vi:"Vietnamesisch"});
const localTranslations=new Map();
let translationSelection=null,translationJob=null,translationTargetLanguage="de";
try{const saved=localStorage.getItem("galaxy-translation-language");if(Object.hasOwn(translateLanguages,saved))translationTargetLanguage=saved}catch{}
function translationSupported(){return typeof window.Translator?.availability==="function"&&typeof window.Translator?.create==="function";}
function detectionSupported(){return typeof window.LanguageDetector?.availability==="function"&&typeof window.LanguageDetector?.create==="function";}
function translatable(m){return !!m&&!m.deleted&&!m.flirt&&!m.gift&&!m.voice&&!m.voiceExpired&&typeof m.text==="string"&&m.text.trim().length>0&&m.text.length<=2000;}
function translationEntry(m){const entry=localTranslations.get(m);if(!translatable(m)||!entry||entry.original!==m.text){localTranslations.delete(m);return null;}return entry;}
function translationBubble(m){
    const entry=translationEntry(m);if(!entry)return null;
    const box=node("div","translation-result"),head=node("div","translation-result-head"),remove=node("button","translation-remove","×");
    head.append(node("strong","","🌐 "+translateLanguages[entry.source]+" → "+translateLanguages[entry.target]),remove);
    remove.type="button";remove.setAttribute("aria-label","Übersetzung ausblenden");remove.onclick=()=>{localTranslations.delete(m);renderMessages()};
    box.append(head,node("div","translation-text",entry.text));return box;
}
function forgetTranslation(m){localTranslations.delete(m);if(translationSelection?.m===m){cancelTranslation();if($("translationDialog").open)$("translationDialog").close();}}
function forgetThreadTranslations(t){for(const m of t?.messages||[])forgetTranslation(m)}
function cancelTranslation(){const job=translationJob;translationJob=null;if(job)job.controller.abort();syncTranslationUI()}
function syncTranslationUI(){
    const available=translationSupported(),busy=!!translationJob;
    $("translationSource").disabled=!available||busy;$("translationTarget").disabled=!available||busy;
    $("translationDetect").hidden=!detectionSupported();$("translationDetect").disabled=!available||busy;
    $("translationRun").disabled=!available||busy||!Object.hasOwn(translateLanguages,$("translationSource").value)||!Object.hasOwn(translateLanguages,$("translationTarget").value);
}
function translationStatus(text){$("translationStatus").textContent=text;}
function openTranslation(){
    const a=actionTarget,m=actionMessage(a);
    if(!a||!translatable(m))return;
    cancelTranslation();translationSelection={peer:a.peer,id:a.id,m,original:m.text};
    const old=translationEntry(m);
    $("translationSource").value=old?.source||"";
    $("translationTarget").value=old?.target||translationTargetLanguage;
    $("translationOriginal").textContent=m.text;
    translationStatus(translationSupported()?"Wähle die Sprache der Nachricht oder lass sie erkennen. Beim ersten Mal kann ein Sprachpaket heruntergeladen werden.":"Dieser Browser oder dieses Gerät unterstützt lokale Übersetzungen noch nicht. Es werden keine Nachrichten an einen externen Dienst gesendet.");
    syncTranslationUI();$("messageActionDialog").close();$("translationDialog").showModal();
}
function stillCurrent(job){
    const s=translationSelection;
    return translationJob===job&&!job.controller.signal.aborted&&!!s&&job.selection===s&&$("translationDialog").open&&translatable(s.m)&&s.m.text===s.original&&actionMessage(s)===s.m;
}
function startTranslationJob(){
    if(!translationSelection||translationJob||!translatable(translationSelection.m)||actionMessage(translationSelection)!==translationSelection.m)return null;
    const job={controller:new AbortController(),selection:translationSelection};translationJob=job;syncTranslationUI();return job;
}
function downloadMonitor(job){return m=>m.addEventListener("downloadprogress",e=>{if(stillCurrent(job)){const fraction=Number(e.loaded);translationStatus(Number.isFinite(fraction)?"Sprachpaket wird geladen … "+Math.max(0,Math.min(100,Math.round(fraction*100)))+" %":"Sprachpaket wird geladen …")}})}
function translationError(err){
    if(err?.name==="NotAllowedError")return "Bitte erneut auf die Schaltfläche tippen, um das Sprachpaket zu laden.";
    if(err?.name==="QuotaExceededError")return "Diese Nachricht ist für die lokale Übersetzung zu lang.";
    if(err?.name==="NotSupportedError")return "Die Sprache oder das Gerät wird für lokale Übersetzung nicht unterstützt.";
    return "Lokale Übersetzung gerade nicht möglich. Prüfe Browser, Speicherplatz und Verbindung für den Sprachpaket-Download.";
}
async function detectTranslationLanguage(){
    if(!detectionSupported()||!translationSupported())return;
    const job=startTranslationJob();if(!job)return;let detector;
    try{
        translationStatus("Sprache wird erkannt …");
        if(await window.LanguageDetector.availability()==="unavailable"){if(stillCurrent(job))translationStatus("Spracherkennung nicht verfügbar. Bitte Sprache selbst auswählen.");return;}
        if(!stillCurrent(job))return;
        detector=await window.LanguageDetector.create({signal:job.controller.signal,monitor:downloadMonitor(job)});
        if(!stillCurrent(job))return;
        const results=await detector.detect(job.selection.original,{signal:job.controller.signal});
        if(!stillCurrent(job))return;
        const candidate=Array.isArray(results)?results[0]:null;
        let lang=candidate?.detectedLanguage;
        if(!Object.hasOwn(translateLanguages,lang)&&typeof lang==="string")lang=lang.split("-")[0];
        if(!Object.hasOwn(translateLanguages,lang)||!(candidate.confidence>=0.65)){
            translationStatus("Sprache nicht sicher erkannt oder lokal nicht unterstützt. Bitte manuell auswählen.");return;
        }
        $("translationSource").value=lang;translationStatus("Erkannt: "+translateLanguages[lang]+". Bitte prüfen und auf Übersetzen tippen.");
    }catch(err){if(stillCurrent(job))translationStatus(translationError(err));}
    finally{try{detector?.destroy()}catch{}if(translationJob===job){translationJob=null;syncTranslationUI()}}
}
async function translateMessageLocally(){
    if(!translationSupported())return;
    const source=$("translationSource").value,target=$("translationTarget").value;
    if(!Object.hasOwn(translateLanguages,source)||!Object.hasOwn(translateLanguages,target))return;
    if(source===target){translationStatus("Die Nachricht ist bereits in der gewählten Zielsprache. Wähle eine andere Sprache.");return;}
    const job=startTranslationJob();if(!job)return;let translator;
    try{
        translationStatus("Sprachpaket wird geprüft …");
        const options={sourceLanguage:source,targetLanguage:target};
        if(await window.Translator.availability(options)==="unavailable"){if(stillCurrent(job))translationStatus("Dieses Sprachpaar ist auf deinem Gerät lokal nicht verfügbar.");return;}
        if(!stillCurrent(job))return;
        translator=await window.Translator.create({...options,signal:job.controller.signal,monitor:downloadMonitor(job)});
        if(!stillCurrent(job))return;
        translationStatus("Nachricht wird lokal übersetzt …");
        const translated=await translator.translate(job.selection.original,{signal:job.controller.signal});
        if(!stillCurrent(job))return;
        if(typeof translated!=="string"||!translated.trim())throw Error("empty translation");
        localTranslations.delete(job.selection.m);localTranslations.set(job.selection.m,{original:job.selection.original,source,target,text:translated.slice(0,8000)});
        while(localTranslations.size>60)localTranslations.delete(localTranslations.keys().next().value);
        translationTargetLanguage=target;try{localStorage.setItem("galaxy-translation-language",target)}catch{}
        translationJob=null;$("translationDialog").close();
        if(selected===job.selection.peer)renderMessages();
        notify("Nachricht lokal übersetzt.");
    }catch(err){if(stillCurrent(job))translationStatus(translationError(err));}
    finally{try{translator?.destroy()}catch{}if(translationJob===job){translationJob=null;syncTranslationUI()}}
}
for(const [code,label] of Object.entries(translateLanguages)){
    const from=node("option","",label),to=node("option","",label);from.value=to.value=code;
    $("translationSource").append(from);$("translationTarget").append(to);
}
$("translationSource").onchange=$("translationTarget").onchange=syncTranslationUI;
$("translationDetect").onclick=detectTranslationLanguage;
$("translationRun").onclick=translateMessageLocally;
$("translationDialog").addEventListener("close",()=>{if(!$("translationDialog").open){cancelTranslation();translationSelection=null;$("translationOriginal").textContent="";}});
$("messageTranslate").onclick=openTranslation;

// Gifts use the normal private message transport, so older clients receive readable text.
const giftCatalog=Object.freeze({
    heart:{emoji:"❤️",text:"Ein Herz für dich ❤️",glow:"#ff8bb9"},
    rose:{emoji:"🌹",text:"Eine Rose für dich 🌹",glow:"#ef74b0"},
    star:{emoji:"⭐",text:"Ein Stern für dich ⭐",glow:"#ffd57e"}
});
const validGift=kind=>typeof kind==="string"&&Object.hasOwn(giftCatalog,kind);
let giftEffectTimer=0,lastGiftSentAt=0;
function setGiftPanel(open){
    open=!!open&&canSend(selected);
    $("giftPanel").hidden=!open;$("giftButton").setAttribute("aria-expanded",String(open));
    if(open)$("emojiPanel").hidden=true;
}
function clearGiftEffect(){
    clearTimeout(giftEffectTimer);$("giftEffect").hidden=true;$("giftEffect").replaceChildren();
}
function playGift(kind,peer){
    if(!validGift(kind)||!activeConversation(peer))return;
    clearGiftEffect();
    const config=giftCatalog[kind],effect=$("giftEffect"),burst=node("div","gift-burst");
    burst.style.setProperty("--gift-glow",config.glow);
    burst.append(node("span","gift-burst-ring"),node("span","gift-burst-icon",config.emoji));
    for(let i=0;i<8;i++){const spark=node("span","gift-burst-spark",i%2?"✧":"✦");spark.style.setProperty("--angle",(i*45)+"deg");burst.append(spark)}
    effect.append(burst);effect.hidden=false;giftEffectTimer=setTimeout(clearGiftEffect,1900);
}
function sendGift(kind){
    if(!validGift(kind))return;
    const peer=selected,t=threads.get(peer);
    if(!t||!canSend(peer)){setGiftPanel(false);notify("Nutzer ist offline oder nicht erreichbar.");return;}
    if(Date.now()-lastGiftSentAt<10000){notify("Bitte warte einen Moment bis zum nächsten Geschenk.");return;}
    const id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
    const text=giftCatalog[kind].text;
    const m={id,text,gift:kind,flirt:true,at:Date.now(),mine:true,state:"pending",senderName:self?.name||prefs.name||"Ich",senderGender:self?.gender||prefs.gender};
    t.messages.push(m);
    if(!send({type:"message",to:peer,text,id,gift:kind})){m.state="failed";notify("Keine Verbindung.");}else lastGiftSentAt=Date.now();
    setGiftPanel(false);persist(t);renderMessages();renderLists();
}
function title(u){if(isAdminThread(u.id))return '🛡 '+u.name;return (u.gender==="m"?"♂ ":u.gender==="f"?"♀ ":"")+u.name}
function color(u){return u.gender==="m"?"male":u.gender==="f"?"female":""}
const validPhotoURL=v=>typeof v==="string"&&v.length<=12000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
if(!validPhotoURL(prefs.photo))prefs.photo="";
let photoDraft="",photoJob=0,photoLoading=false,photoFrame=0,photoTimer=0,pendingPhoto=null,photoAckTimer=0;
function submitPhoto(data){if(!send({type:"photo-set",photo:data}))return false;pendingPhoto=data;clearTimeout(photoAckTimer);photoAckTimer=setTimeout(()=>{if(pendingPhoto!==null){pendingPhoto=null;notify("Speichern des Profilfotos wurde nicht bestätigt. Bitte erneut versuchen.")}},12000);return true}
const photoCache=new Map(),photoRequested=new Map();
function paintAvatar(el,photo,initial){
    if(photo&&validPhotoURL(photo)){const img=node("img");img.alt="";img.decoding="async";img.src=photo;img.onerror=()=>{if(img.parentNode===el)el.textContent=initial};el.replaceChildren(img)}
    else el.textContent=initial;
}
function avatar(el,u){
    if(isAdminThread(u.id)){el.className='avatar admin-chat-avatar';el.textContent='✓';el.dataset.photoId='';el.dataset.photoVersion='';delete el.dataset.shopFrame;return;}
    el.className="avatar "+color(u)+(el.id==="partnerAvatar"?" profile-link":"");
    el.dataset.shopFrame=["frame-neon","frame-solar","frame-eclipse"].includes(u.shopFrame)?u.shopFrame:"";
    const initial=(u.name?.[0]||"?").toUpperCase();
    el.dataset.photoId=u.id||"";el.dataset.photoInitial=initial;
    const live=users.get(u.id),version=live?.photoVersion||"";
    el.dataset.photoVersion=version;
    const cached=photoCache.get(u.id);
    paintAvatar(el,u.id===self?.id?prefs.photo:version&&cached?.version===version?cached.photo:"",initial);
    schedulePhotos();
}
function visibleAvatar(el){
    if(!el.getClientRects().length||el.closest("[hidden]")||el.closest("dialog:not([open])"))return false;
    const b=el.getBoundingClientRect();if(b.bottom<=0||b.top>=innerHeight||b.right<=0||b.left>=innerWidth)return false;
    const rows=el.closest(".rows");if(rows){const r=rows.getBoundingClientRect();if(b.bottom<=r.top||b.top>=r.bottom)return false}
    return true;
}
function schedulePhotos(){
    if(photoFrame)return;photoFrame=requestAnimationFrame(()=>{photoFrame=0;pumpPhotos()});
}
function pumpPhotos(){
    if(photoTimer||ws?.readyState!==WebSocket.OPEN)return;
    const els=[...document.querySelectorAll("#contactAvatar,#partnerAvatar"),...document.querySelectorAll(".rows [data-photo-version]")];
    for(const el of els){
        const id=el.dataset.photoId,u=users.get(id),version=u?.photoVersion;
        if(!version||!visibleAvatar(el)||photoCache.get(id)?.version===version||photoRequested.get(id)===version)continue;
        if(send({type:"photo-get",to:id,version})){photoRequested.set(id,version);photoTimer=setTimeout(()=>{photoTimer=0;schedulePhotos()},1000)}
        break;
    }
}
function receivePhoto(d){
    if(!users.has(d.id)||prefs.blocks.includes(d.id)||users.get(d.id).photoVersion!==d.version||!validPhotoURL(d.photo))return;
    photoCache.set(d.id,{version:d.version,photo:d.photo});
    for(const el of document.querySelectorAll("[data-photo-id]"))if(el.dataset.photoId===d.id&&el.dataset.photoVersion===d.version)paintAvatar(el,d.photo,el.dataset.photoInitial||"?");
}
function clearPhoto(id){photoCache.delete(id);photoRequested.delete(id)}
function readPhotoBytes(file){
    return new Promise((resolve,reject)=>{
        const reader=new FileReader();
        const timer=setTimeout(()=>{reader.abort();reject(Error("Das Bild konnte nicht geladen werden. Ist es auf dem Handy gespeichert?"))},25000);
        const done=(fn,value)=>{clearTimeout(timer);fn(value)};
        reader.onload=()=>done(resolve,reader.result);
        reader.onerror=()=>done(reject,Error("Android konnte die Bilddatei nicht lesen. Bitte aus dem Gerätespeicher wählen."));
        reader.onabort=()=>done(reject,Error("Das Lesen der Bilddatei wurde abgebrochen."));
        try{reader.readAsArrayBuffer(file)}catch{done(reject,Error("Die Bilddatei konnte nicht geöffnet werden."))}
    });
}
function photoMime(bytes,file){
    const b=new Uint8Array(bytes),ascii=(start,len)=>String.fromCharCode(...b.subarray(start,start+len));
    if(b[0]===255&&b[1]===216)return "image/jpeg";
    if(b[0]===137&&ascii(1,3)==="PNG")return "image/png";
    if(ascii(0,3)==="GIF")return "image/gif";
    if(ascii(0,4)==="RIFF"&&ascii(8,4)==="WEBP")return "image/webp";
    if(ascii(0,2)==="BM")return "image/bmp";
    if(ascii(4,4)==="ftyp"){
        const brands=ascii(8,Math.min(56,b.length-8));
        if(/avif|avis/.test(brands))return "image/avif";
        if(/heic|heix|hevc|hevx|heif|mif1|msf1/.test(brands))return "image/heic";
    }
    const ext=(file.name||"").split(".").pop().toLowerCase();
    const types={jpg:"image/jpeg",jpeg:"image/jpeg",jfif:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",bmp:"image/bmp",avif:"image/avif",heic:"image/heic",heif:"image/heif",tif:"image/tiff",tiff:"image/tiff",ico:"image/x-icon",svg:"image/svg+xml"};
    return types[ext]||file.type||"application/octet-stream";
}
function loadPhotoImage(url){
    return new Promise((resolve,reject)=>{
        const img=new Image();
        const timer=setTimeout(()=>{img.onload=img.onerror=null;img.src="";reject(Error("Bild konnte nicht geladen werden."))},18000);
        img.onload=()=>{clearTimeout(timer);resolve(img)};
        img.onerror=()=>{clearTimeout(timer);reject(Error("Bildformat wird nicht unterstützt."))};
        img.src=url;
    });
}
function photoBitmap(source){
    return new Promise((resolve,reject)=>{
        let timedOut=false;
        const timer=setTimeout(()=>{timedOut=true;reject(Error("Bildverarbeitung dauert zu lange."))},18000);
        createImageBitmap(source).then(bitmap=>{clearTimeout(timer);if(timedOut)bitmap.close();else resolve(bitmap)},e=>{clearTimeout(timer);reject(e)});
    });
}
async function compressPhoto(file,wallpaper=false){
    if(!file||!file.size)throw Error("Das Bild ist leer. Bitte lade es zuerst auf dein Handy.");
    if(file.size>50*1024*1024)throw Error("Das Bild ist größer als 50 MB. Bitte vor dem Auswählen verkleinern.");
    // Read the original while the Android file picker still owns its URI; work only with a local copy.
    const bytes=await readPhotoBytes(file);
    if(!bytes?.byteLength)throw Error("Das Bild konnte nicht gelesen werden. Bitte aus dem Gerätespeicher wählen.");
    const mime=photoMime(bytes,file),source=new Blob([bytes],{type:mime});
    const url=URL.createObjectURL(source);
    let bitmap=null;
    try{
        let img,w=0,h=0;
        try{img=await loadPhotoImage(url);w=img.naturalWidth;h=img.naturalHeight;}
        catch{if(typeof createImageBitmap==="function"){try{bitmap=await photoBitmap(source);img=bitmap;w=bitmap.width;h=bitmap.height;}catch{}}}
        if(!w||!h)throw Error(mime==="image/heic"||mime==="image/heif"?"Dieses HEIC-Foto wird von deinem Browser nicht unterstützt. Bitte als JPG speichern und erneut wählen.":"Dieses Bild kann dein Browser nicht öffnen. Bitte als JPG oder PNG speichern und erneut wählen.");
        const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{alpha:false});
        if(!ctx)throw Error("Foto konnte nicht verarbeitet werden.");
        if(wallpaper){
            for(const maxSide of [1280,960,720,540]){
                const scale=Math.min(1,maxSide/Math.max(w,h));
                canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
                ctx.fillStyle="#142737";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
                for(const quality of [.82,.68,.52,.36]){
                    const data=canvas.toDataURL("image/jpeg",quality);
                    if(validWallpaperPhoto(data))return data;
                }
            }
            throw Error("Hintergrundfoto konnte nicht ausreichend komprimiert werden.");
        }
        const side=Math.min(w,h),x=(w-side)/2,y=(h-side)/2;
        for(const size of [256,224,192,160,128,96]){
            canvas.width=canvas.height=size;ctx.fillStyle="#142737";ctx.fillRect(0,0,size,size);ctx.drawImage(img,x,y,side,side,0,0,size,size);
            for(const q of [.8,.65,.5,.35,.2]){const data=canvas.toDataURL("image/jpeg",q);if(validPhotoURL(data))return data}
        }
        throw Error("Foto konnte nicht ausreichend komprimiert werden.");
    }finally{bitmap?.close();URL.revokeObjectURL(url)}
}
// Independent, local-only wallpaper settings. The photo is never part of prefs or a socket message.
const WALLPAPER_KEY="mini-community-wallpaper-v1";
const sceneWallpapers=["cyber","neon-street","aurora","orbit"];
const wallpaperPresets=["ice","black","midnight","galaxy",...sceneWallpapers];
const validWallpaperPhoto=v=>typeof v==="string"&&v.length<=250000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
function normalizeWallpaper(value){
    const photo=validWallpaperPhoto(value?.photo)?value.photo:"";
    const kind=wallpaperPresets.includes(value?.kind)?value.kind:value?.kind==="photo"&&photo?"photo":"";
    return {kind,photo};
}
let wallpaper={kind:"",photo:""},wallpaperJob=0;
try{wallpaper=normalizeWallpaper(JSON.parse(localStorage.getItem(WALLPAPER_KEY)||"null"))}catch{}
function paintWallpaper(){
    if(sceneWallpapers.includes(wallpaper.kind))document.documentElement.dataset.chatWallpaper=wallpaper.kind;else delete document.documentElement.dataset.chatWallpaper;
    for(const el of [$("messages"),$("wallpaperPreview")]){
        if(wallpaper.kind)el.dataset.wallpaper=wallpaper.kind;else delete el.dataset.wallpaper;
        if(wallpaper.kind==="photo"&&validWallpaperPhoto(wallpaper.photo))el.style.setProperty("--wallpaper-image",'url("'+wallpaper.photo+'")');
        else el.style.removeProperty("--wallpaper-image");
    }
    document.querySelectorAll("[data-wallpaper-choice]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.wallpaperChoice===wallpaper.kind)));
    $("wallpaperUsePhoto").hidden=!wallpaper.photo;$("wallpaperUsePhoto").setAttribute("aria-pressed",String(wallpaper.kind==="photo"));
    $("wallpaperRemovePhoto").hidden=!wallpaper.photo;
}
function applyWallpaper(next){
    wallpaper=normalizeWallpaper(next);paintWallpaper();
    try{
        if(!wallpaper.kind&&!wallpaper.photo)localStorage.removeItem(WALLPAPER_KEY);
        else localStorage.setItem(WALLPAPER_KEY,JSON.stringify(wallpaper));
        $("wallpaperHint").textContent="Übernommen · nur auf diesem Gerät gespeichert.";
    }catch{$("wallpaperHint").textContent="Übernommen · dein Browser konnte die Einstellung nicht dauerhaft speichern."}
}
function selectWallpaper(kind){++wallpaperJob;applyWallpaper({...wallpaper,kind})}
function openWallpaper(){
    paintWallpaper();$("wallpaperHint").textContent="Nur auf diesem Gerät sichtbar. Die Auswahl wird sofort übernommen.";
    if(!$("wallpaperDialog").open)$("wallpaperDialog").showModal();
}
$("profileWallpaper").onclick=openWallpaper;
$("chatWallpaper").onclick=()=>{$("optionsDialog").close();openWallpaper()};
document.querySelectorAll("[data-wallpaper-choice]").forEach(b=>b.onclick=()=>selectWallpaper(b.dataset.wallpaperChoice));
$("wallpaperUsePhoto").onclick=()=>selectWallpaper("photo");
$("wallpaperReset").onclick=()=>selectWallpaper("");
$("wallpaperRemovePhoto").onclick=()=>{++wallpaperJob;applyWallpaper({kind:wallpaper.kind==="photo"?"":wallpaper.kind,photo:""})};
$("wallpaperAnyButton").onclick=()=>$("wallpaperPhotoAny").click();
$("wallpaperPhoto").onchange=$("wallpaperPhotoAny").onchange=async e=>{
    const input=e.target,file=input.files?.[0];if(!file)return;
    const job=++wallpaperJob;$("wallpaperHint").textContent="Foto wird auf deinem Gerät verkleinert …";
    try{
        const photo=await compressPhoto(file,true);
        if(job===wallpaperJob)applyWallpaper({kind:"photo",photo});
    }catch(err){
        if(job===wallpaperJob)$("wallpaperHint").textContent=err.message||"Foto konnte nicht geöffnet werden.";
    }finally{if(input.files?.[0]===file)input.value=""}
};
$("wallpaperDialog").addEventListener("close",()=>{++wallpaperJob});
paintWallpaper();

document.addEventListener("scroll",schedulePhotos,true);
window.addEventListener("resize",schedulePhotos);
function time(t){return new Date(t).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"})}
function openDb(){return new Promise(resolve=>{
    if(!window.indexedDB){storageWarning();resolve();return}
    const request=indexedDB.open("MiniCommunityLocal-v1",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("threads",{keyPath:"key"});
    request.onerror=()=>{storageWarning();resolve()};
    request.onsuccess=()=>{db=request.result;resolve()};
})}
function readLocal(id){return new Promise(resolve=>{
    if(!db){resolve();return}
    const r=db.transaction("threads").objectStore("threads").getAll();
    r.onsuccess=()=>{for(const t of r.result){if(t.owner===id&&t.user?.id&&!isAdminThread(t.user.id)&&Array.isArray(t.messages)){const live=threads.get(t.user.id);const stored=t.messages.slice(-500).map(m=>m.mine&&m.state==="pending"?{...m,state:"failed"}:m);if(live){const ids=new Set(stored.map(m=>m.id));live.messages=[...stored,...live.messages.filter(m=>!ids.has(m.id))].slice(-500);live.unread+=Math.max(0,Number(t.unread)||0);if(!live.reportProof&&validReportProof(t.reportProof))live.reportProof=t.reportProof}else threads.set(t.user.id,{user:t.user,messages:stored,unread:Math.max(0,Number(t.unread)||0),reportProof:validReportProof(t.reportProof)?t.reportProof:""})}}resolve()};
    r.onerror=()=>{storageWarning();resolve()};
})}
function persist(t){if(isAdminThread(t.user.id)||!db||!self)return;try{const tx=db.transaction("threads","readwrite");tx.onerror=storageWarning;tx.objectStore("threads").put({key:self.id+":"+t.user.id,owner:self.id,user:t.user,messages:t.messages.slice(-500),unread:t.unread,reportProof:getReportProof(t.user.id)})}catch{storageWarning()}}
function deleteThread(id){if(db&&self){try{db.transaction("threads","readwrite").objectStore("threads").delete(self.id+":"+id)}catch{storageWarning()}}}
function getThread(u){let t=threads.get(u.id);if(!t){t={user:u,messages:[],unread:0};threads.set(u.id,t)}else t.user=u;return t}
function send(d){if(ws?.readyState!==WebSocket.OPEN)return false;try{ws.send(JSON.stringify(d));return true}catch{return false}}

function setConnection(s,online=false){$("connection").textContent=s;$("connection").classList.toggle("online",online)}
function mobile(screen){if(screen!=="chat"){cancelVoice();stopVoicePlayback();setGiftPanel(false);clearGiftEffect()}$("inboxMenu").open=false;$("workspace").dataset.mobile=screen;renderGame();schedulePhotos();document.querySelectorAll("[data-screen]").forEach(b=>b.classList.toggle("active",b.dataset.screen===screen))}
function activeConversation(id){return selected===id&&!document.hidden&&(!matchMedia("(max-width:730px)").matches||$("workspace").dataset.mobile==="chat")}
function readThread(t){if(isAdminThread(t.user.id)){if(activeConversation(t.user.id))markAdminSeen(t);return;}if(!activeConversation(t.user.id)||prefs.blocks.includes(t.user.id))return;t.unread=0;for(const m of t.messages.filter(m=>!m.mine&&!m.read).slice(-30))if(send({type:"read",to:t.user.id,id:m.id}))m.read=true;persist(t)}
function inboxStamp(at,now=new Date()){
    const d=new Date(at);if(!at||!Number.isFinite(d.getTime()))return "";
    if(d.toDateString()===now.toDateString())return time(at);
    const yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
    if(d.toDateString()===yesterday.toDateString())return "Gestern";
    return d.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",...(d.getFullYear()!==now.getFullYear()?{year:"2-digit"}:{})});
}
function makeThreadRow(u){
    const t=threads.get(u.id),m=t?.messages.at(-1),state=presenceFor(u.id),unread=state==="blocked"?0:t?.unread||0;
    const row=node("button","person-row thread-row "+color(u)+(selected===u.id?" active":"")+(unread?" unread":"")+(state==="blocked"?" thread-blocked":""));
    row.type="button";
    const avWrap=node("span","thread-avatar-wrap"),av=node("span","avatar");avatar(av,u);
    const dot=node("span","status-dot "+state);dot.setAttribute("aria-hidden","true");avWrap.append(av,dot);row.append(avWrap);
    const details=node("span","person-details thread-details"),name=node("strong",color(u),title(u));
    const status=node("small","thread-presence");status.append(presenceLabel(u.id));
    const preview=node("small","thread-preview",m?(m.mine?"Du: ":"")+(m.deleted?"Nachricht gelöscht":m.text):"Noch keine Nachrichten");
    details.append(name);if(state!=="blocked")details.append(status);details.append(preview);row.append(details);
    const extra=node("span","row-extra thread-extra"),stamp=inboxStamp(m?.at);
    if(state==="blocked")extra.append(node("span","thread-block-label","Blockiert"));
    if(stamp){const el=node("time","thread-time",stamp);el.dateTime=new Date(m.at).toISOString();extra.append(el)}
    const flags=node("span","thread-flags");
    if(prefs.pins.includes(u.id)){const pin=node("span","thread-pin","📌");pin.title="Angeheftet";flags.append(pin)}
    if(prefs.favorites.includes(u.id)){const favorite=node("span","thread-favorite","★");favorite.title="Favorit";flags.append(favorite)}
    if(unread){const count=node("span","badge",unread>99?"99+":String(unread));count.setAttribute("aria-label",unread+" ungelesene Nachrichten");flags.append(count)}
    if(flags.childElementCount)extra.append(flags);
    if(extra.childElementCount)row.append(extra);
    row.onclick=()=>openChat(u);return row;
}
function makeRow(u,kind){if(kind==="thread")return makeThreadRow(u);
    const unread=Math.max(0,threads.get(u.id)?.unread||0);
    const row=node("button","person-row roster-person"+(selected===u.id?" active":""));row.type="button";row.setAttribute("aria-label","Chat mit "+u.name+" öffnen"+(unread?", "+unread+" ungelesene Nachrichten":""));
    const wrap=node("span","roster-avatar-wrap"),av=node("span","avatar");avatar(av,u);
    const state=presenceFor(u.id),dot=node("span","status-dot "+state);dot.setAttribute("aria-hidden","true");wrap.append(av,dot);row.append(wrap);
    const details=node("span","person-details");const name=node("strong",color(u),title(u));if(prefs.favorites.includes(u.id)){const star=node("span","roster-star"," ★");star.title="Favorit";name.append(star)}
    const sub=node("span","roster-person-sub");const status=node("small","roster-person-status "+state,statusText[state]||"Offline");sub.append(status);if(u.city)sub.append(node("small","roster-person-meta","· "+u.city));details.append(name,sub);row.append(details);
    row.append(node("span","roster-chat-label","Chat ›"));row.onclick=()=>openChat(u);return row;
}
function renderLists(){
    const connected=ws?.readyState===WebSocket.OPEN&&!!self&&$("connection").classList.contains("online");
    const visible=connected?[...users.values()].filter(u=>!prefs.blocks.includes(u.id)):[];
    const q=$("peopleSearch").value.trim().toLocaleLowerCase("de");
    const found=visible.filter(u=>(filter==="all"||u.gender===filter)&&(u.name.toLocaleLowerCase("de").includes(q)||(u.city||"").toLocaleLowerCase("de").includes(q))).sort((a,b)=>Number(prefs.favorites.includes(b.id))-Number(prefs.favorites.includes(a.id))||a.name.localeCompare(b.name,"de"));
    $("rosterAll").textContent=connected?visible.length:"–";$("rosterCountLabel").textContent=visible.length===1?"anderer Nutzer":"andere Nutzer";$("rosterMen").textContent=connected?visible.filter(u=>u.gender==="m").length:"–";$("rosterWomen").textContent=connected?visible.filter(u=>u.gender==="f").length:"–";
    $("rosterInvite").disabled=!connected;
    const searchActive=!!q&&!!found.length;
    $("rosterResults").hidden=!searchActive;$("rosterResults").textContent=searchActive?found.length+" Treffer":"";
    $("peopleList").replaceChildren(...found.map(u=>makeRow(u,"people")));
    $("rosterEmpty").hidden=!!found.length;
    const filtered=!!q||filter!=="all",noMatches=connected&&filtered&&visible.length>0;
    $("rosterEmptyTitle").textContent=!connected?"Verbindung wird aufgebaut …":noMatches?"Keine passenden Nutzer":"Noch keine anderen Nutzer online";
    $("rosterReset").hidden=!noMatches;
    renderInbox();
}
function renderInbox(){
    const query=$("inboxSearch").value.trim().toLocaleLowerCase("de");
    const filtered=!!query||inboxFilter!=="all";$("inboxMenuToggle").classList.toggle("filtered",filtered);$("inboxMenuToggle").setAttribute("aria-label",filtered?"Chatübersicht filtern – Filter aktiv":"Chatübersicht filtern");$("inboxResetFilter").hidden=!filtered;
    const all=[...threads.values()].filter(t=>{
        if(inboxFilter==="favorites"&&!prefs.favorites.includes(t.user.id))return false;
        const u=users.get(t.user.id)||t.user;
        return !query||String(u.name||"").toLocaleLowerCase("de").includes(query);
    }).sort((a,b)=>Number(prefs.pins.includes(b.user.id))-Number(prefs.pins.includes(a.user.id))||(b.messages.at(-1)?.at||0)-(a.messages.at(-1)?.at||0));
    $("threads").replaceChildren(...all.map(t=>makeRow(users.get(t.user.id)||t.user,"thread")));
    if(!all.length)$("threads").append(node("p","empty-row",query?"Keine passenden Chats.":inboxFilter==="favorites"?"Noch keine Favoriten.":"Deine privaten Unterhaltungen erscheinen hier."));
    const unread=[...threads.values()].reduce((sum,t)=>sum+(prefs.blocks.includes(t.user.id)?0:t.unread),0);$("totalUnread").textContent=unread?String(unread):"";$("totalUnread").classList.toggle("inbox-unread-count",!!unread);$("mobileUnread").textContent=unread>99?"99+":unread?String(unread):"";$("mobileUnread").hidden=!unread;$("mobileInbox").classList.toggle("has-unread",!!unread);$("mobileInbox").setAttribute("aria-label",unread?"Chats, "+unread+" ungelesene Nachrichten":"Chats");
}
function renderHeader(){const t=threads.get(selected);if(!t)return;if(isAdminThread(selected)){renderAdminHeader(t);return;}
    for(const id of ['starButton','moreButton','privateCallButton','giftButton','voiceButton','partnerAvatar','partnerProfile'])$(id).hidden=false;$('messageInput').maxLength=2000;$('composerHint').textContent='Offline · Du kannst schreiben, aber noch nicht senden.';const u=users.get(selected)||t.user;avatar($("partnerAvatar"),u);$("partnerName").textContent=title(u);$("partnerName").className=color(u);$("partnerStatus").replaceChildren(presenceLabel(u.id),document.createTextNode((u.city?" · "+u.city:"")+" · Gast"));$("starButton").textContent=prefs.favorites.includes(u.id)?"★":"☆";$("pinButton").textContent=prefs.pins.includes(u.id)?"Anheftung lösen":"Chat anheften";const available=canSend(u.id),isBlocked=prefs.blocks.includes(u.id);$("chatUnblockPanel").hidden=!isBlocked;if(voiceDraft&&(voiceDraft.peer!==selected||!available||callState))cancelVoice();syncVoiceControls();$("messageInput").disabled=isBlocked;$("emojiButton").disabled=isBlocked;$("partnerAvatar").disabled=$("partnerProfile").disabled=isBlocked;$("blockButton").textContent=isBlocked?"Blockierung aufheben":"Nutzer blockieren";$("reportButton").disabled=isBlocked;if(isBlocked){$("emojiPanel").hidden=true;$("replyDraft").hidden=true;$("typing").textContent="";}else renderReplyDraft();$("sendButton").disabled=!available;$("giftButton").disabled=!available;if(!available)setGiftPanel(false);$("sendButton").title=available?"Senden":"Senden erst möglich, wenn der Nutzer online ist";$("privateCallButton").disabled=!available||!!callState||!!voiceDraft||u.status==="busy";$("messageInput").placeholder="Nachricht schreiben...";$("composerHint").hidden=available||isBlocked;}
function replySource(t,id){return validReplyId(id)?t?.messages.find(m=>m.id===id):null;}
function replyInfo(t,id){
    const original=replySource(t,id);
    if(!original)return {name:"Nachricht",text:"Original auf diesem Gerät nicht verfügbar.",gender:""};
    if(original.deleted)return {name:"Nachricht",text:"Diese Nachricht wurde gelöscht.",gender:""};
    const sender=original.mine?self||prefs:t.user;
    const name=original.senderName||sender?.name||(original.mine?"Ich":"Partner");
    const gender=original.senderGender||sender?.gender||"";
    return {name,text:typeof original.text==="string"?original.text:"",gender};
}
function makeReplyQuote(t,id){
    const q=replyInfo(t,id),b=node("button","reply-quote"+(q.gender==="m"?" quote-male":q.gender==="f"?" quote-female":""));
    b.type="button";b.append(node("strong","reply-name",q.name),node("span","reply-text",q.text));
    b.setAttribute("aria-label","Zitierte Nachricht: "+q.name);
    b.onclick=()=>{const target=Array.from($("messages").querySelectorAll("[data-message-id]")).find(el=>el.dataset.messageId===id);
        if(!target){notify("Die ursprüngliche Nachricht ist auf diesem Gerät nicht verfügbar.");return}
        target.scrollIntoView({block:"center",behavior:"auto"});target.classList.remove("reply-highlight");void target.offsetWidth;target.classList.add("reply-highlight");
    };
    return b;
}
function renderReplyDraft(){
    if(prefs.blocks.includes(selected)){$("replyDraft").hidden=true;return;}
    const t=threads.get(selected),id=replyDrafts.get(selected),original=replySource(t,id);
    if(!original||original.deleted){if(selected)replyDrafts.delete(selected);$("replyDraft").hidden=true;return}
    const q=replyInfo(t,id);
    $("replyDraftName").textContent=q.name;$("replyDraftText").textContent=q.text;
    $("replyDraft").dataset.gender=q.gender;$("replyDraft").hidden=false;
}
function renderMessages(){
    const t=threads.get(selected);if(!t)return;if(isAdminThread(selected)){renderAdminMessages(t);return;}
    renderReplyDraft();const container=$("messages"),items=[node("div","event","Privater Chat · Verlauf auf diesem Gerät")];
    let previous=null;
    for(const m of t.messages.slice(-500)){
        const sender=m.mine?self||{name:prefs.name,gender:prefs.gender}:t.user;
        const senderName=typeof m.senderName==="string"&&m.senderName?m.senderName:sender?.name||(m.mine?"Ich":"Partner");
        const senderGender=["m","f"].includes(m.senderGender)?m.senderGender:sender?.gender;
        const senderClass=senderGender==="m"?" sender-male":senderGender==="f"?" sender-female":"";
        const at=new Date(m.at);
        const grouped=previous&&previous.mine===m.mine&&previous.name===senderName&&previous.gender===senderGender&&!previous.deleted&&!m.deleted&&at-previous.at>=0&&at-previous.at<=300000&&at.toDateString()===previous.at.toDateString();
        const b=node("div","bubble"+(m.mine?" mine":"")+senderClass+(m.deleted?" deleted":"")+(m.flirt&&!m.deleted?" flirt":"")+(validGift(m.gift)&&!m.deleted?" galaxy-gift":"")+(m.state==="read"?" read":m.state==="failed"?" failed":"")+(grouped?" grouped":""));
        b.dataset.messageId=m.id;
        if(!grouped)b.append(node("div","bubble-name",(senderGender==="m"?"♂ ":senderGender==="f"?"♀ ":"")+senderName));
        if(!m.deleted&&validReplyId(m.replyTo)&&m.replyTo!==m.id)b.append(makeReplyQuote(t,m.replyTo));
        const line=node("div","message-line");
        const stamp=time(m.at)+(m.edited&&!m.deleted?" · bearbeitet":"")+(m.mine?({pending:" · …",sent:" · ✓",read:" · ✓✓",failed:" · Nicht gesendet"}[m.state]||""):"");
        const options=node("button","time",stamp);
        options.type="button";options.title="Nachrichtenoptionen";options.setAttribute("aria-label","Nachrichtenoptionen für "+senderName+", "+stamp);options.onclick=()=>openMessageActions(m.id,t.user.id);
        if(!m.deleted&&validVoice(m.voice)){b.classList.add("voice-bubble");line.append(voicePlayerRow(t.user.id+":"+m.id,m.voice),options)}else line.append(node("span","message-body",m.deleted?"Diese Nachricht wurde gelöscht.":m.text),document.createTextNode(" "),options);
        b.append(line);const translation=translationBubble(m);if(translation)b.append(translation);addReactionUI(b,m,t.user.id);items.push(b);
        previous={mine:m.mine,name:senderName,gender:senderGender,at,deleted:m.deleted};
    }
    if(!t.messages.length)items.push(node("p","event","Schreib eine erste Nachricht."));
    container.replaceChildren(...items);syncVoicePlayer();container.scrollTop=container.scrollHeight;
}
function openChat(u){if(selected!==u.id){cancelVoice();stopVoicePlayback();}saveDraft();const t=getThread(u);selected=u.id;if(!isAdminThread(u.id)&&users.has(u.id))send({type:"report-contact",to:u.id});setGiftPanel(false);clearGiftEffect();$("messageInput").value=drafts.get(u.id)||"";$("empty").hidden=true;$("chat").hidden=false;$("typing").textContent="";$("emojiPanel").hidden=true;mobile("chat");renderHeader();renderMessages();readThread(t);renderLists()}
function hideChat(){cancelVoice();stopVoicePlayback();saveDraft();setGiftPanel(false);clearGiftEffect();selected=null;renderReplyDraft();$("messageInput").value="";$("chat").hidden=true;$("empty").hidden=false;mobile("people");renderLists()}
function refresh(){renderLists();if(selected)renderHeader();renderBlocked();renderGame()}
function profileSelf(){if(!self)return;$("selfName").textContent=self.name;avatar($("selfAvatar"),self);$("photoPreview").dataset.shopFrame=self.shopFrame||"";prefs.name=self.name;prefs.gender=self.gender;prefs.city=self.city;prefs.status=self.status;for(const k of ["age","interests","bio","intent","languages"])if(typeof self[k]==="string")prefs[k]=self[k];savePrefs()}
let pendingLoad=Promise.resolve();
let joinTimer=0,joinGeneration=0,manualJoinPending=false,joinInProgress=false,dbReady=null;
function validResumeTime(value,now=Date.now()){return Number.isSafeInteger(value)&&value>0&&value<=now&&now-value<RESUME_TTL}
function canResumeJoin(){
    try{return validResumeTime(Number(localStorage.getItem(RESUME_KEY)))&&["m","f"].includes(prefs.gender)&&window.MiniAgeConsent.has()}catch{return false}
}
function rememberJoin(){try{localStorage.setItem(RESUME_KEY,String(Date.now()))}catch{}}
function forgetJoin(){try{localStorage.removeItem(RESUME_KEY)}catch{}}
function finishJoinUI(){
    clearTimeout(joinTimer);joinTimer=0;joinInProgress=false;$("joinSubmit").disabled=false;$("joinResume").hidden=true;$("joinForm").hidden=false;
}
function stopJoinAttempt(message="",forget=false){
    cancelTranslation();localTranslations.clear();if($("translationDialog").open)$("translationDialog").close();resetGame();cancelVoice();stopVoicePlayback();++joinGeneration;desired=false;manualJoinPending=false;clearTimeout(retryTimer);finishJoinUI();
    const socket=ws;ws=null;try{socket?.close()}catch{}
    if(forget)forgetJoin();
    $("workspace").hidden=true;$("joinView").hidden=false;$("joinError").textContent=message;
    setConnection("Nicht verbunden");
}
async function startJoin(manual){
    if(joinInProgress||desired||ws?.readyState===WebSocket.CONNECTING||ws?.readyState===WebSocket.OPEN)return;
    const generation=++joinGeneration;joinInProgress=true;manualJoinPending=manual;desired=true;retry=0;
    $("joinError").textContent="";$("joinSubmit").disabled=true;
    if(!manual){$("workspace").hidden=true;$("joinView").hidden=false;$("joinForm").hidden=true;$("joinResume").hidden=false;setConnection("Verbinde …")}
    joinTimer=setTimeout(()=>{if(joinGeneration===generation&&joinInProgress)stopJoinAttempt("Server nicht erreichbar. Bitte erneut versuchen.")},140000);
    try{
        dbReady??=openDb();
        const ready=window.GalaxyWake?window.GalaxyWake.waitForReady():Promise.resolve(true);
        if(window.GalaxyWake&&!window.GalaxyWake.isReady()){
            setConnection("Server startet …");
            $("joinResumeStatus").textContent="Der Server wird im Hintergrund gestartet. Bitte warte einen Moment.";
            if(manual){$("joinForm").hidden=true;$("joinResume").hidden=false;}
        }
        // Wait for the server to wake before starting the normal 15-second join timeout.
        const [,online]=await Promise.all([dbReady,ready]);
        if(joinGeneration!==generation||!desired)return;
        if(!online){stopJoinAttempt("Server nicht erreichbar. Bitte erneut versuchen.");return;}
        $("joinError").textContent="";$("joinResumeStatus").textContent="Dein Gastprofil wird verbunden.";
        clearTimeout(joinTimer);joinTimer=setTimeout(()=>{if(joinGeneration===generation&&joinInProgress)stopJoinAttempt("Verbindung nicht möglich. Bitte erneut versuchen.")},15000);
        connect();
    }catch{if(joinGeneration===generation)stopJoinAttempt("Textchat konnte nicht geöffnet werden. Bitte erneut versuchen.")}
}
function resumeTextChat(){if(canResumeJoin())startJoin(false)}

// Official support conversations use the normal inbox but never masquerade as peer chats.
let adminPending=null;
function adminThreadId(id){return ADMIN_PREFIX+id;}
function applyAdminCases(items){
 if(!Array.isArray(items))return;
 const ids=new Set();
 for(const r of items){
  if(typeof r.id!=="string"||!/^[-a-f0-9]{36}$/i.test(r.id))continue;
  const id=adminThreadId(r.id);ids.add(id);
  const old=threads.get(id),previousIds=new Set(old?.messages.map(m=>m.id)||[]),seen=Date.parse(r.case_reporter_seen_at)||0;
  const messages=(Array.isArray(r.case_messages)?r.case_messages:[]).filter(m=>typeof m.text==="string"&&["admin","reporter"].includes(m.from)).map(m=>({id:m.id,text:m.text,at:Date.parse(m.at),mine:m.from==="reporter",senderName:m.from==="admin"?"Galaxy Admin":"Du",state:"sent"})).filter(m=>Number.isFinite(m.at));
  const localSeen=Math.max(seen,old?.localSeen||0);
  const unread=messages.filter(m=>!m.mine&&m.at>localSeen).length;
  const t={user:{id,name:"Galaxy Admin · #"+r.id.slice(0,8).toUpperCase(),gender:"",status:"online"},caseId:r.id,reason:r.reason,expiresAt:r.expires_at,messages,unread,localSeen};
  threads.set(id,t);
  if(messages.some(m=>!m.mine&&m.at>localSeen&&!previousIds.has(m.id))&&!activeConversation(id)){playNotice();}
  if(selected===id){renderAdminHeader(t);renderAdminMessages(t);markAdminSeen(t);}
 }
 for(const id of [...threads.keys()])if(isAdminThread(id)&&!ids.has(id)){threads.delete(id);drafts.delete(id);if(selected===id)hideChat();}
 renderInbox();
}
function markAdminSeen(t){
 if(document.hidden||!activeConversation(t.user.id))return;
 const newest=t.messages.filter(m=>!m.mine).at(-1);if(!newest||newest.at<=t.localSeen)return;
 if(send({type:"admin-chat-seen",caseId:t.caseId,seenAt:new Date(newest.at).toISOString()})){t.localSeen=newest.at;t.unread=0;renderInbox();}
}
function renderAdminHeader(t){
 avatar($("partnerAvatar"),t.user);$("partnerName").textContent="🛡 Galaxy Admin";$("partnerName").className="";$("partnerStatus").textContent="#"+t.caseId.slice(0,8).toUpperCase()+" · "+t.reason;
 for(const id of ["starButton","moreButton","privateCallButton","giftButton","voiceButton"])$(id).hidden=true;
 $("partnerAvatar").disabled=$("partnerProfile").disabled=true;
 $("chatUnblockPanel").hidden=true;$("replyDraft").hidden=true;$("emojiPanel").hidden=true;setGiftPanel(false);$("messageForm").hidden=false;
 const ready=ws?.readyState===WebSocket.OPEN&&Date.parse(t.expiresAt)>Date.now()&&t.messages.length<30;
 $("messageInput").disabled=false;$("messageInput").maxLength=1000;$("messageInput").placeholder="Nachricht an Galaxy Admin …";$("emojiButton").disabled=false;
 $("sendButton").disabled=!ready||!!adminPending;$("composerHint").hidden=ready;
 $("composerHint").textContent=t.messages.length>=30?"Der Fall hat das Nachrichtenlimit erreicht.":"Admin-Chat momentan nicht erreichbar.";
}
function renderAdminMessages(t){
 const container=$("messages"),items=[node("div","event","Offizieller Galaxy-Admin-Chat · Fall #"+t.caseId.slice(0,8).toUpperCase()+" · "+t.reason)];
 for(const m of t.messages){const b=node("div","bubble"+(m.mine?" mine":" admin-chat-bubble"));b.append(node("div","bubble-name",m.mine?"Du":"Galaxy Admin · Verwaltung"));const line=node("div","message-line");line.append(node("span","message-body",m.text),document.createTextNode(" "),node("span","time",time(m.at)));b.append(line);items.push(b);}
 if(!t.messages.length)items.push(node("div","event","Du kannst hier mit der Verwaltung über deine Meldung schreiben."));
 container.replaceChildren(...items);container.scrollTop=container.scrollHeight;
}
function sendAdminChat(t,text){
 if(adminPending||!text||text.length>1000||t.messages.length>=30)return;
 const requestId=crypto.randomUUID?.();if(!requestId){notify("Browser unterstützt diese Nachricht nicht.");return;}
 if(!send({type:"admin-chat-reply",caseId:t.caseId,message:text,requestId})){notify("Keine Verbindung. Entwurf bleibt erhalten.");return;}
 const pending={requestId,id:t.user.id,text};adminPending=pending;renderAdminHeader(t);
 pending.timer=setTimeout(()=>{if(adminPending!==pending)return;adminPending=null;notify("Speicherung nicht bestätigt. Bitte Chat aktualisieren.");if(selected===pending.id)renderAdminHeader(t);send({type:"admin-chat-list"});},12000);
}
function finishAdminSend(d){
 const p=adminPending;if(!p||p.requestId!==d.requestId)return;clearTimeout(p.timer);adminPending=null;
 if(d.ok){if(selected===p.id&&$("messageInput").value.trim()===p.text){$("messageInput").value="";saveDraft();}else if(drafts.get(p.id)?.trim()===p.text)drafts.delete(p.id);notify("Nachricht an Admin gespeichert.");}
 else notify(d.message||"Nachricht nicht gespeichert.");
 if(selected===p.id&&threads.has(p.id))renderAdminHeader(threads.get(p.id));
}
setInterval(()=>{if(self&&!document.hidden&&[...threads.keys()].some(isAdminThread))send({type:"admin-chat-list"});},60000);
function handle(d){
    // The total includes this session; the list intentionally excludes it and blocked contacts.
    if(Number.isInteger(d.count)&&d.count>=0) onlineCount=d.count;
    if(d.type==="count"){renderLists();return;}
    if(typeof d.type==="string"&&d.type.startsWith("game-")){handleGameEvent(d);return;}
    if(typeof d.type==="string"&&d.type.startsWith("call-")){handleCallEvent(d);return;}
    if(d.type==="admin-chat-list"){const owner=self?.id;pendingLoad.then(()=>{if(owner&&self?.id===owner)applyAdminCases(d.items);});return;}
    if(d.type==="admin-chat-result"){finishAdminSend(d);return;}
    if(d.type==="admin-chat-error"){if([...threads.keys()].some(isAdminThread))notify(d.message);return;}
    if(d.type==="welcome"){
        const previous=self?.id,requested=prefs.name;self=d.self;users.clear();visitors.clear();renderVisitors();photoCache.clear();photoRequested.clear();for(const u of d.users)users.set(u.id,u);profileSelf();window.dispatchEvent(new CustomEvent("galaxy-shop-user",{detail:{id:self.id}}));if(manualJoinPending){rememberJoin();manualJoinPending=false}finishJoinUI();if(prefs.photo)submitPhoto(prefs.photo);if(requested&&requested!==self.name)notify("Dein Nutzername: "+self.name);retry=0;setConnection("Online",true);$("joinView").hidden=true;$("workspace").hidden=false;
        if(previous!==self.id){localTranslations.clear();threads.clear();replyDrafts.clear();renderReplyDraft();pendingLoad=readLocal(self.id).then(()=>{trimVoiceHistory();refresh();if(selected)renderMessages()})}
        refresh();if(selected&&users.has(selected)&&!isAdminThread(selected))send({type:"report-contact",to:selected});
    }else if(d.type==="profile"){self=d.self;profileSelf();refresh()}
    else if(d.type==="profile-visit"){if(!prefs.blocks.includes(d.from.id)){saveReportProof(d.from.id,d.reportProof);visitors.delete(d.from.id);visitors.set(d.from.id,{user:d.from,at:d.at});while(visitors.size>20)visitors.delete(visitors.keys().next().value);renderVisitors()}}
    else if(d.type==="reaction"||d.type==="reaction-sent"){pendingLoad.then(()=>{const mine=d.type==="reaction-sent",id=mine?d.to:d.from,t=threads.get(id);if(!t||prefs.blocks.includes(id)||!reactionValues.includes(d.reaction)&&d.reaction!=="")return;const m=t.messages.find(x=>x.id===d.id);if(!m||m.deleted)return;m[mine?"myReaction":"peerReaction"]=d.reaction;persist(t);if(selected===id)renderMessages()})}
    else if(d.type==="message-action"){pendingLoad.then(()=>receiveMessageAction(d))}
    else if(d.type==="message-action-result"){finishMessageAction(d)}
    else if(d.type==="photo"){receivePhoto(d)}
    else if(d.type==="photo-saved"){if(pendingPhoto!==null){const changed=prefs.photo!==pendingPhoto;prefs.photo=pendingPhoto;pendingPhoto=null;clearTimeout(photoAckTimer);self.photoVersion=d.version;savePrefs();avatar($("selfAvatar"),self);if(changed)notify("Profilfoto gespeichert.")}}
    else if(d.type==="photo-error"){pendingPhoto=null;clearTimeout(photoAckTimer);notify(d.message)}
    else if(d.type==="upsert"){if(prefs.blocks.includes(d.user.id))return;if(users.get(d.user.id)?.photoVersion!==d.user.photoVersion)clearPhoto(d.user.id);users.set(d.user.id,d.user);if(contactId===d.user.id&&$("contactDialog").open){showContact(contactDetails?{...contactDetails,...d.user}:d.user,!!contactDetails);}const t=threads.get(d.user.id);if(t){t.user=d.user;persist(t)}refresh()}
    else if(d.type==="leave"){users.delete(d.id);clearPhoto(d.id);if(contactId===d.id&&$("contactDialog").open)paintAvatar($("contactAvatar"),"",$("contactAvatar").dataset.photoInitial||"?");refresh();if(contactId===d.id&&$("contactDialog").open){contactOffline("Nutzer ist gerade nicht erreichbar.")}}
    else if(d.type==="message"){const person=d.from;saveReportProof(person.id,d.reportProof);if(prefs.blocks.includes(person.id))return;pendingLoad.then(()=>{if(!self||prefs.blocks.includes(person.id))return;users.set(person.id,person);const t=getThread(person);if(t.messages.some(m=>m.id===d.id))return;t.messages.push({id:d.id,text:d.text,at:d.at,mine:false,read:false,senderName:person.name,senderGender:person.gender,...(validGift(d.gift)?{gift:d.gift,flirt:true}:{}),...(validVoice(d.voice)?{voice:{mime:d.voice.mime,data:d.voice.data,seconds:d.voice.seconds}}:{}),...(validReplyId(d.replyTo)&&d.replyTo!==d.id?{replyTo:d.replyTo}:{})});if(!activeConversation(person.id))t.unread++;else readThread(t);playNotice();if(validVoice(d.voice))trimVoiceHistory(t);persist(t);if(selected===person.id)renderMessages();if(validGift(d.gift))playGift(d.gift,person.id);refresh()})}
    else if(d.type==="report-contact"){saveReportProof(d.to,d.reportProof)}
    else if(d.type==="profile-detail"){saveReportProof(d.user.id,d.reportProof);if($("contactDialog").open&&contactId===d.user.id&&users.has(d.user.id)&&!prefs.blocks.includes(d.user.id))showContact(d.user,true)}
    else if(d.type==="flirt"||d.type==="flirt-sent"){const mine=d.type==="flirt-sent",person=mine?users.get(d.to)||threads.get(d.to)?.user:d.from;if(!person||prefs.blocks.includes(person.id)||!["heart","wink"].includes(d.kind))return;saveReportProof(person.id,d.reportProof);pendingLoad.then(()=>{if(!self||prefs.blocks.includes(person.id))return;const t=getThread(users.get(person.id)||person);if(t.messages.some(m=>m.id===d.id))return;const heart=d.kind==="heart";const text=mine?(heart?"Ein Herz gesendet ❤️":"Ein Zwinkern gesendet 😉"):(heart?"Schickt dir ein Herz ❤️":"Zwinkert dir zu 😉");t.messages.push({id:d.id,text,at:d.at,mine,flirt:true,state:mine?"sent":undefined,read:false,senderName:mine?self.name:person.name,senderGender:mine?self.gender:person.gender});if(!mine){if(!activeConversation(person.id))t.unread++;else readThread(t);notify(person.name+(heart?" schickt dir ein Herz ❤️":" zwinkert dir zu 😉"))}else{if($("contactDialog").open&&contactId===person.id)$("contactNotice").textContent=heart?"Herz gesendet ❤️":"Zwinkern gesendet 😉";notify(heart?"Herz gesendet ❤️":"Zwinkern gesendet 😉")}persist(t);if(selected===person.id)renderMessages();refresh()})}
    else if(d.type==="sent"||d.type==="failed"||d.type==="read"){if(d.type==="sent")saveReportProof(d.to,d.reportProof);for(const t of threads.values()){const m=t.messages.find(m=>m.mine&&m.id===d.id&&(d.type!=="read"||t.user.id===d.from));if(!m)continue;const animate=d.type==="sent"&&m.state==="pending"&&validGift(m.gift);m.state=d.type==="sent"?(m.state==="read"?"read":"sent"):d.type==="read"?"read":"failed";if(d.at)m.at=d.at;persist(t);if(selected===t.user.id)renderMessages();if(animate)playGift(m.gift,t.user.id);break}if(d.type==="failed")notify(d.message||"Nachricht konnte nicht gesendet werden.")}
    else if(d.type==="typing"&&selected===d.from&&!prefs.blocks.includes(d.from)){$("typing").textContent=(users.get(d.from)?.name||"Nutzer")+" schreibt gerade …";clearTimeout(typingTimer);typingTimer=setTimeout(()=>$("typing").textContent="",2500)}
    else if(d.type==="blocked"){notify("Nutzer blockiert.");renderBlocked()}
    else if(d.type==="unblocked"){renderBlocked();refresh()}
    else if(d.type==="blocked-list"){
        if(Array.isArray(d.users)){
            let changed=false;
            for(const item of d.users)if(item&&prefs.blocks.includes(item.id)&&typeof item.name==="string"&&item.name&&!prefs.blockNames[item.id]){prefs.blockNames[item.id]=item.name.slice(0,24);changed=true;}
            if(changed)savePrefs();
            renderBlocked();
        }
    }
    else if(d.type==="reported"){finishReport(d.targetVerified===false?"✓ Meldung gespeichert. Nutzerkennung nicht bestätigt; Admin prüft den Fall.":"✓ Meldung gespeichert. Antworten findest du unter Meine Meldungen.",true,d.requestId)}
    else if(d.type==="report-error"){finishReport(d.message||"Meldung konnte nicht gespeichert werden.",false,d.requestId)}
    else if(d.type==="replaced"){desired=false;notify("Textchat wurde auf einem anderen Tab geöffnet.")}
    else if(d.type==="gender-required"){self=null;selected=null;stopJoinAttempt(d.message,true);$("joinGender").value="";notify(d.message)}
    else if(d.type==="moderation-suspended"){desired=false;const msg="Textchat gesperrt bis "+new Date(d.until).toLocaleString("de-DE")+". "+(d.reason||"");$("joinError").textContent=msg;notify(msg);window.alert(msg);} 
    else if(d.type==="moderation-warning"){window.alert("Verwarnung der Verwaltung:\n"+d.message);send({type:"moderation-warning-ack",id:d.id});}
    else if(d.type==="error"){if($("contactDialog").open)$("contactNotice").textContent=d.message;notify(d.message);$("joinError").textContent=d.message;if(joinInProgress||!self)stopJoinAttempt(d.message)}
}
// Report proofs are scoped to the current guest and additionally saved in local chat history.
const reportProofCache=new Map();
function validReportProof(token){return typeof token==="string"&&token.length>0&&token.length<=3000&&/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(token);}
function proofEnd(token){try{if(!validReportProof(token))return 0;const p=token.split(".")[0].replace(/-/g,"+").replace(/_/g,"/");const v=JSON.parse(atob(p+"=".repeat((4-p.length%4)%4)));return Number.isSafeInteger(v.until)?v.until:0;}catch{return 0;}}
function getReportProof(target){
 if(!self||!target)return "";
 let saved="";try{saved=JSON.parse(localStorage.getItem("galaxy-report-proofs-v1")||"[]").find(v=>v.owner===self.id&&v.target===target)?.token||"";}catch{}
 const candidates=[reportProofCache.get(self.id+":"+target),threads.get(target)?.reportProof,saved].filter(validReportProof);
 return candidates.sort((a,b)=>proofEnd(b)-proofEnd(a)).find(v=>proofEnd(v)>Date.now())||"";
}
function saveReportProof(target,token){
 if(!self||!validReportProof(token)||!/^[a-f0-9]{40}$/.test(target||"")||proofEnd(token)<=Date.now())return;
 const owner=self.id,key=owner+":"+target,prior=getReportProof(target);
 if(prior&&proofEnd(prior)>proofEnd(token))return;
 reportProofCache.delete(key);reportProofCache.set(key,token);while(reportProofCache.size>500)reportProofCache.delete(reportProofCache.keys().next().value);
 const t=threads.get(target);if(t)t.reportProof=token;
 try{const storageKey="galaxy-report-proofs-v1",items=JSON.parse(localStorage.getItem(storageKey)||"[]").filter(v=>!(v.owner===owner&&v.target===target)&&proofEnd(v.token)>Date.now());items.push({owner,target,token});localStorage.setItem(storageKey,JSON.stringify(items.slice(-100)));}catch{}
 pendingLoad.then(()=>{if(self?.id===owner){const thread=threads.get(target);if(thread){thread.reportProof=getReportProof(target);persist(thread);}}});
}
function connect(){
    if(!desired)return;
    if(joinInProgress&&!window.MiniAgeConsent.has()){stopJoinAttempt("Bitte bestätige, dass du mindestens 18 Jahre alt bist.",true);syncAgeConfirmation();return}
    const socket=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/community-ws");
    ws=socket;setConnection("Verbinde …");
    socket.onopen=()=>{if(ws===socket)send({type:"join",secret,name:prefs.name,gender:prefs.gender,city:prefs.city,status:prefs.status,age:prefs.age,interests:prefs.interests,bio:prefs.bio,intent:prefs.intent,languages:prefs.languages,blocks:prefs.blocks,gameVersion:2,relayVersion:2})};
    socket.onmessage=e=>{if(ws!==socket)return;try{handle(JSON.parse(e.data))}catch{notify("Eine Nachricht konnte nicht verarbeitet werden.")}};
    socket.onerror=()=>{};
    socket.onclose=e=>{if(ws!==socket)return;if(pendingReport)finishReport("Verbindung getrennt. Speicherung nicht bestätigt.",false,pendingReport.id);resetGame(gameState&&gameState.phase!=="finished"?"Spiel wegen Verbindungsabbruch beendet.":"");cancelVoice();clearMessageActions();endCall(false,"Verbindung getrennt.");visitors.clear();renderVisitors();if(pendingPhoto!==null){pendingPhoto=null;clearTimeout(photoAckTimer);notify("Foto konnte nicht bestätigt werden. Bitte erneut versuchen.")}if($("contactDialog").open){contactOffline("Verbindung unterbrochen.")}users.clear();photoCache.clear();photoRequested.clear();paintAvatar($("contactAvatar"),"",$("contactAvatar").dataset.photoInitial||"?");onlineCount=0;setConnection("Offline");for(const t of threads.values()){let changed=false;for(const m of t.messages)if(m.mine&&m.state==="pending"){m.state="failed";changed=true}if(changed)persist(t)}refresh();if(selected)renderMessages();if(e.code===1008)desired=false;if(desired){clearTimeout(retryTimer);retryTimer=setTimeout(connect,Math.min(15000,1000*2**Math.min(retry++,4)))}else if(joinInProgress||!self)stopJoinAttempt($("joinError").textContent||"Verbindung nicht möglich. Bitte erneut versuchen.")};
}
$("joinName").value=prefs.name;$("joinGender").value=prefs.gender;$("joinCity").value=prefs.city;
const ageCheckbox=$("ageConfirm");
function syncAgeConfirmation(){ageCheckbox.checked=window.MiniAgeConsent.has();}
syncAgeConfirmation();
ageCheckbox.addEventListener("change",()=>{if(ageCheckbox.checked)window.MiniAgeConsent.confirm();else{window.MiniAgeConsent.clear();forgetJoin()}});
window.addEventListener("pageshow",syncAgeConfirmation);
window.addEventListener("storage",e=>{if(e.key==="mini-age-confirmed-v1"||e.key===null)syncAgeConfirmation();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)syncAgeConfirmation();});
$("joinForm").onsubmit=e=>{e.preventDefault();unlockSound();if(!ageCheckbox.checked||!window.MiniAgeConsent.has()){syncAgeConfirmation();$("joinError").textContent="Bitte bestätige, dass du mindestens 18 Jahre alt bist.";ageCheckbox.focus();return;}if(!["m","f"].includes($("joinGender").value)){$("joinError").textContent="Bitte wähle Mann oder Frau.";$("joinGender").focus();return;}if(joinInProgress||desired)return;prefs.name=$("joinName").value.trim();prefs.gender=$("joinGender").value;prefs.city=$("joinCity").value.trim();savePrefs();startJoin(true)};
$("cancelResume").onclick=()=>stopJoinAttempt("",true);
document.addEventListener("pointerdown",unlockSound,{once:true});
$("messageForm").onsubmit=e=>{e.preventDefault();const text=$("messageInput").value.trim(),t=threads.get(selected);if(!text||!t)return;if(isAdminThread(selected)){sendAdminChat(t,text);return;}if(!canSend(selected)){notify("Nutzer ist offline. Dein Entwurf bleibt erhalten.");return;}const id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");const replyTo=replyDrafts.get(selected),original=replySource(t,replyTo),reference=original&&!original.deleted?{replyTo}:{};const m={id,text,at:Date.now(),mine:true,state:"pending",senderName:self?.name||prefs.name||"Ich",senderGender:self?.gender||prefs.gender,...reference};t.messages.push(m);if(!send({type:"message",to:selected,text,id,...reference})){m.state="failed";notify("Keine Verbindung.");}else {replyDrafts.delete(selected);$("messageInput").value="";saveDraft()}persist(t);renderMessages();renderLists()};
$("messageInput").oninput=()=>{saveDraft();if(Date.now()-lastTyping>1200&&canSend(selected)){lastTyping=Date.now();send({type:"typing",to:selected})}};
function setRosterFilter(value){filter=value;document.querySelectorAll("[data-filter]").forEach(x=>{const active=x.dataset.filter===value;x.classList.toggle("active",active);x.setAttribute("aria-pressed",String(active))});renderLists()}
document.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>setRosterFilter(b.dataset.filter));
$("rosterReset").onclick=()=>{$("peopleSearch").value="";setRosterFilter("all")};
$("rosterInvite").onclick=async()=>{const url=location.origin+"/community.html",fb=$("rosterInviteFeedback");fb.hidden=false;try{if(navigator.share){await navigator.share({title:"Galaxy Chatroulette",text:"Komm in den Galaxy Textchat!",url});fb.textContent="Link geteilt."}else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);fb.textContent="Einladungslink kopiert."}else{fb.textContent="Einladungslink: "+url}}catch(e){fb.textContent=e.name==="AbortError"?"Teilen abgebrochen.":"Einladungslink: "+url}};
function setInboxFilter(value){
    inboxFilter=value;
    document.querySelectorAll("[data-inbox]").forEach(b=>{const active=b.dataset.inbox===value;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active))});
    renderInbox();
}
document.querySelectorAll("[data-inbox]").forEach(b=>b.onclick=()=>{setInboxFilter(b.dataset.inbox);$("inboxMenu").open=false});
$("inboxResetFilter").onclick=()=>{$("inboxSearch").value="";setInboxFilter("all");$("inboxMenu").open=false};
document.addEventListener("pointerdown",e=>{const menu=$("inboxMenu");if(menu.open&&!menu.contains(e.target))menu.open=false});
$("inboxMenu").addEventListener("keydown",e=>{if(e.key==="Escape"&&$("inboxMenu").open){e.preventDefault();$("inboxMenu").open=false;$("inboxMenuToggle").focus()}});
document.querySelectorAll("[data-screen]").forEach(b=>b.onclick=()=>mobile(b.dataset.screen));
$("inboxSearch").oninput=renderInbox;$("peopleSearch").oninput=renderLists;
$("peopleSearch").addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();$("peopleSearch").value="";renderLists()}});
$("showPeople").onclick=()=>mobile("people");$("chatBack").onclick=()=>mobile("inbox");
let contactId=null,contactDetails=null;
const contactIntents={chat:"Nette Gespräche",friends:"Neue Freunde",flirt:"Flirten",games:"Gemeinsam spielen"};
function syncContactFavorite(){const favored=prefs.favorites.includes(contactId),btn=$("contactFavorite");btn.textContent=favored?"★":"☆";btn.setAttribute("aria-pressed",String(favored));btn.setAttribute("aria-label",favored?"Aus Favoriten entfernen":"Zu Favoriten hinzufügen");}
function contactOffline(message){
 contactDetails=null;$("contactWrite").textContent="Chat öffnen";$("contactFacts").replaceChildren();$("contactFacts").hidden=true;
 $("contactInfo").className="contact-presence offline";$("contactInfo").textContent="Offline";
 $("contactHeart").disabled=$("contactWink").disabled=true;
 for(const id of ["contactInterestsBox","contactBioBox","contactIntentBox","contactLanguagesBox"])$(id).hidden=true;
 $("contactNotice").textContent=message;
}
function showContact(u,details=false){
 if(details)contactDetails=u;
 avatar($("contactAvatar"),u);$("contactName").textContent=u.name||"Gast";$("contactName").className=color(u);
 const available=canSend(u.id),state=available?presenceFor(u.id):"offline";
 $("contactInfo").className="contact-presence "+state;$("contactInfo").textContent=statusText[state]||"Offline";
 const facts=[u.gender==="m"?"Mann":u.gender==="f"?"Frau":"",details&&available&&u.age?u.age+" Jahre (Eigenangabe)":"",u.city||""].filter(Boolean);
 $("contactFacts").replaceChildren(...facts.map(v=>node("span","contact-fact",v)));$("contactFacts").hidden=!facts.length;
 const intent=details&&available&&Object.hasOwn(contactIntents,u.intent)?contactIntents[u.intent]:"",bio=details&&available?u.bio||"":"",langs=details&&available?u.languages||"":"",interests=details&&available?u.interests||"":"";
 for(const [box,id,value] of [["contactBioBox","contactBio",bio],["contactIntentBox","contactIntent",intent],["contactLanguagesBox","contactLanguages",langs]]){$(box).hidden=!value;$(id).textContent=value;}
 const tags=interests.split(/[,;]+/).map(x=>x.trim()).filter(Boolean);$("contactInterests").replaceChildren(...tags.map(v=>node("span","contact-interest-tag",v)));$("contactInterestsBox").hidden=!tags.length;
 $("contactWrite").textContent=available?"Nachricht schreiben":"Chat öffnen";$("contactHeart").disabled=$("contactWink").disabled=!available;
 $("contactNotice").textContent=!available?"Nutzer ist gerade nicht erreichbar.":!details?"Profil wird geladen …":!bio&&!intent&&!langs&&!tags.length?"Noch keine weiteren freiwilligen Profilangaben.":"";
 syncContactFavorite();
}
function openContact(){const u=users.get(selected)||threads.get(selected)?.user;if(!u||prefs.blocks.includes(u.id))return;contactId=u.id;contactDetails=null;showContact(u);$("contactDialog").showModal();schedulePhotos();if(users.has(u.id)&&!send({type:"profile-get",to:u.id}))$("contactNotice").textContent="Keine Verbindung."}
$("partnerAvatar").onclick=$("partnerProfile").onclick=openContact;$("partnerAvatar").title=$("partnerProfile").title="Profil ansehen (Besuch sichtbar)";
$("contactDialog").addEventListener("close",()=>{contactDetails=null;});
$("contactWrite").onclick=()=>{$("contactDialog").close();if(contactId===selected&&!$("messageInput").disabled)$("messageInput").focus()};
$("contactFavorite").onclick=()=>{if(contactId){togglePref("favorites",contactId);syncContactFavorite()}};
$("contactMore").onclick=()=>{if(contactId===selected){$("contactDialog").close();$("moreButton").click()}};
function flirt(kind){if(!contactId||!users.has(contactId)||!send({type:"flirt",to:contactId,kind}))$("contactNotice").textContent="Nutzer ist nicht erreichbar."}
$("contactHeart").onclick=()=>flirt("heart");$("contactWink").onclick=()=>flirt("wink");
function setDraftPhoto(data){photoDraft=data;paintAvatar($("photoPreview"),data,(self?.name?.[0]||"?").toUpperCase());$("removePhoto").disabled=!data}
$("photoAnyButton").onclick=()=>{$("profilePhotoAny").click()};
$("profilePhoto").onchange=$("profilePhotoAny").onchange=async e=>{const input=e.target,file=input.files?.[0];if(!file)return;const job=++photoJob;photoLoading=true;$("profileSave").disabled=true;$("photoHint").textContent="Foto wird geladen und verkleinert …";try{const data=await compressPhoto(file);if(job!==photoJob)return;setDraftPhoto(data);$("photoHint").textContent="Foto bereit · mit Speichern veröffentlichen."}catch(e){if(job===photoJob)$("photoHint").textContent=e.message||"Foto konnte nicht gelesen werden."}finally{if(input.files?.[0]===file)input.value="";if(job===photoJob){photoLoading=false;$("profileSave").disabled=false}}};
$("removePhoto").onclick=()=>{++photoJob;photoLoading=false;$("profileSave").disabled=false;setDraftPhoto("");$("photoHint").textContent="Foto wird beim Speichern entfernt."};
$("profileDialog").addEventListener("close",()=>{++photoJob;photoLoading=false;$("profileSave").disabled=false});
window.addEventListener("galaxy-shop-ready",()=>{if(self)window.dispatchEvent(new CustomEvent("galaxy-shop-user",{detail:{id:self.id}}))});
window.addEventListener("galaxy-shop-proof",e=>{if(self&&typeof e.detail?.proof==="string")send({type:"shop-frame",proof:e.detail.proof})});
function profile(){if(!self)return;renderBlocked();$("themeSelect").value=prefs.theme;$("soundSetting").checked=prefs.sound==="on";renderVisitors();setDraftPhoto(prefs.photo);$("photoPreview").className="avatar "+color(self);$("photoHint").textContent="Freiwillig · nur während deiner Online-Sitzung sichtbar.";$("profileName").value=self.name;$("profileGender").value=self.gender;$("profileCity").value=self.city;$("profileStatus").value=self.status;$("profileAge").value=self.age??prefs.age;$("profileInterests").value=self.interests??prefs.interests;$("profileBio").value=self.bio??prefs.bio;$("profileIntent").value=self.intent??prefs.intent;$("profileLanguages").value=self.languages??prefs.languages;$("profileDialog").showModal()}
var blockedListSignature=null;
function renderBlocked(){
    const ids=[...new Set(prefs.blocks)].filter(id=>/^[a-f0-9]{40}$/.test(id));
    const label=ids.length?"("+ids.length+")":"";
    $("profileBlockedCount").textContent=label;$("inboxBlockedCount").textContent=label;
    if(!$("blockedDialog").open)return;
    const signature=JSON.stringify(ids.map(id=>[id,prefs.blockNames[id]||threads.get(id)?.user?.name||""]));
    if(signature===blockedListSignature)return;
    blockedListSignature=signature;
    const rows=ids.map(id=>{
        const person=threads.get(id)?.user;
        const name=prefs.blockNames[id]||person?.name||"Blockierter Nutzer";
        const row=node("div","blocked-row"),label=node("div","blocked-label"),btn=node("button","blocked-unblock","Entblocken");
        label.append(node("strong","",name));
        if(name==="Blockierter Nutzer")label.append(node("small","","ID: "+id.slice(0,8)));
        btn.type="button";btn.setAttribute("aria-label",name+" entblocken");
        btn.onclick=()=>unblockUser(id);row.append(label,btn);return row;
    });
    $("blockedList").replaceChildren(...(rows.length?rows:[node("p","empty-row","Du hast keine Nutzer blockiert.")]));
}
function openBlocked(){
    $("inboxMenu").open=false;
    if(!$("blockedDialog").open)$("blockedDialog").showModal();
    renderBlocked();
    send({type:"blocked-list"});
    pendingLoad.then(renderBlocked);
}
function unblockUser(id){
    if(!prefs.blocks.includes(id))return;
    // The local preference is authoritative after reconnect even if the user goes offline.
    prefs.blocks=prefs.blocks.filter(x=>x!==id);delete prefs.blockNames[id];savePrefs();
    if(send({type:"unblock",to:id}))notify("Blockierung aufgehoben.");
    else notify("Blockierung aufgehoben. Die Änderung gilt bei der nächsten Verbindung.");
    renderBlocked();refresh();
}
$("profileBlockedButton").onclick=$("inboxBlockedButton").onclick=openBlocked;
$("profileButton").onclick=$("mobileProfile").onclick=profile;
$("profileForm").onsubmit=e=>{e.preventDefault();if(photoLoading)return;if(pendingPhoto!==null){notify("Bitte warte, bis das Profilfoto gespeichert ist.");return;}if(!["m","f"].includes($("profileGender").value)){notify("Bitte wähle Mann oder Frau.");return;}if(send({type:"profile",name:$("profileName").value,gender:$("profileGender").value,city:$("profileCity").value,status:$("profileStatus").value,age:$("profileAge").value,interests:$("profileInterests").value,bio:$("profileBio").value,intent:$("profileIntent").value,languages:$("profileLanguages").value})){prefs.theme=themes.includes($("themeSelect").value)?$("themeSelect").value:"ice";prefs.sound=$("soundSetting").checked?"on":"off";document.documentElement.dataset.chatTheme=prefs.theme;savePrefs();if(prefs.sound==="on")unlockSound();if(photoDraft!==prefs.photo){if(!submitPhoto(photoDraft)){notify("Foto konnte nicht gesendet werden.");return}}$("profileDialog").close()}else notify("Keine Verbindung.")};
$("logout").onclick=()=>{forgetJoin();endCall(true);stopJoinAttempt();location.href="/"};
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>$(b.dataset.close).close());
function positionChatOptions(){
    const menu=$("optionsDialog"),anchor=$("moreButton").getBoundingClientRect();
    const viewportWidth=document.documentElement.clientWidth||window.innerWidth;
    const viewportHeight=window.visualViewport?.height||window.innerHeight;
    const width=Math.min(360,viewportWidth-16);
    const left=Math.max(8,Math.min(anchor.right-width,viewportWidth-width-8));
    const top=Math.max(8,Math.min(anchor.bottom+6,viewportHeight-160));
    menu.style.left=left+"px";menu.style.top=top+"px";menu.style.maxHeight=Math.max(0,viewportHeight-top-8)+"px";
}
$("moreButton").onclick=()=>{
    renderGame();const menu=$("optionsDialog");if(menu.open){menu.close();return}
    $("reportDetails").open=false;if(!pendingReport){reportFeedback("");$("reportButton").textContent="An Admin melden";$("reportButton").disabled=false;}positionChatOptions();menu.showModal();$("moreButton").setAttribute("aria-expanded","true");
};
$("optionsDialog").addEventListener("close",()=>{$("moreButton").setAttribute("aria-expanded","false");$("reportDetails").open=false});
$("optionsDialog").addEventListener("click",e=>{
    const menu=$("optionsDialog");if(e.target!==menu)return;
    const r=menu.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)menu.close();
});
window.addEventListener("resize",()=>{if($("optionsDialog").open)positionChatOptions()});
window.visualViewport?.addEventListener("resize",()=>{if($("optionsDialog").open)positionChatOptions()});
function togglePref(key,id){const a=prefs[key];prefs[key]=a.includes(id)?a.filter(x=>x!==id):[...a,id].slice(-200);savePrefs();refresh()}
$("starButton").onclick=()=>{if(selected)togglePref("favorites",selected)};
$("pinButton").onclick=()=>{if(selected)togglePref("pins",selected);$("optionsDialog").close()};
$("clearButton").onclick=()=>{if(!selected||!confirm("Diesen lokalen Nachrichtenverlauf löschen?"))return;const t=threads.get(selected);forgetThreadTranslations(t);stopVoicePlayback();t.messages=[];t.unread=0;deleteThread(selected);renderMessages();renderLists();$("optionsDialog").close()};
$("chatUnblockButton").onclick=()=>{if(selected)unblockUser(selected)};
$("blockButton").onclick=()=>{if(!selected)return;if(prefs.blocks.includes(selected)){$("optionsDialog").close();unblockUser(selected);return;}if(!confirm("Diesen Nutzer blockieren?"))return;const id=selected;if(prefs.blocks.length>=200&&!prefs.blocks.includes(id)){notify("Blockierliste voll. Hebe zuerst eine Blockierung auf.");return;}const person=users.get(id)||threads.get(id)?.user;if(person?.name)prefs.blockNames[id]=person.name.slice(0,24);prefs.blocks=[...new Set([...prefs.blocks,id])];if(gameState?.peer.id===id)resetGame();savePrefs();send({type:"block",to:id});users.delete(id);visitors.delete(id);renderVisitors();if(callState?.peer.id===id)endCall(true,"Anruf beendet.");clearPhoto(id);const t=threads.get(id);if(t){t.unread=0;persist(t)}saveDraft();setGiftPanel(false);clearGiftEffect();$("optionsDialog").close();refresh();notify("Nutzer blockiert. Du kannst ihn direkt im Chat wieder entblocken.")};
$("reportButton").onclick=()=>{
 if(pendingReport)return;
 if(!selected){reportFeedback("Kein Nutzer ausgewählt.");return;}
 if(ws?.readyState!==WebSocket.OPEN||!self){reportFeedback("Keine Verbindung zum Server. Bitte neu verbinden und erneut versuchen.");return;}
 if(reportTargetId!==selected||!reportWidget){reportFeedback("Bitte öffne das Meldeformular erneut.");return;}
 let evidence;try{evidence=reportWidget.collect();}catch(e){reportFeedback(e.message);return;}
 const targetName=(users.get(selected)||threads.get(selected)?.user)?.name||"";
 const id=crypto.randomUUID();
 pendingReport={id,timer:setTimeout(()=>finishReport("Keine Speicherbestätigung erhalten. Bitte später erneut versuchen.",false,id),15000)};
 $("reportButton").disabled=true;
 reportFeedback("Meldung wird gespeichert …");
 if(!send({type:"report",requestId:id,to:selected,reason:$("reportReason").value,targetName,reportProof:getReportProof(selected),...evidence})){finishReport("Keine Verbindung zum Server. Meldung nicht gesendet.",false,id);}
};
for(const e of ["😊","😂","❤️","👍","👋","😄","😉","😍","🙌","😎","🎉","😅"]){const b=node("button","",e);b.type="button";b.onclick=()=>{const input=$("messageInput"),start=input.selectionStart??input.value.length,end=input.selectionEnd??start;if(input.value.length-(end-start)+e.length<=input.maxLength){input.setRangeText(e,start,end,"end");saveDraft()}input.focus();$("emojiPanel").hidden=true};$("emojiPanel").append(b)}
$("emojiButton").onclick=()=>{setGiftPanel(false);$("emojiPanel").hidden=!$("emojiPanel").hidden};
$("giftButton").onclick=()=>setGiftPanel($("giftPanel").hidden);
$("giftClose").onclick=()=>{setGiftPanel(false);$("giftButton").focus()};
$("giftPanel").querySelectorAll("[data-gift]").forEach(b=>b.onclick=()=>sendGift(b.dataset.gift));
document.addEventListener("visibilitychange",()=>{if(document.hidden){cancelVoice();stopVoicePlayback();}if(!document.hidden&&self&&[...threads.keys()].some(isAdminThread))send({type:"admin-chat-list"});if(selected&&!document.hidden){const t=threads.get(selected);if(t)readThread(t);renderLists()}});

/* Session-only visitors and local message reactions. */
const visitors=new Map(),reactionValues=["❤️","😂","👍","😮","😢","🔥"];
let reactionTarget=null;
function renderVisitors(){
    $("visitorsCount").textContent=visitors.size?"("+visitors.size+")":"";
    const rows=[...visitors.values()].reverse().filter(v=>!prefs.blocks.includes(v.user.id)).map(v=>{
        const u=users.get(v.user.id)||v.user,b=node("button","person-row");b.type="button";const a=node("span","avatar");avatar(a,u);const d=node("span","person-details");d.append(node("strong",color(u),title(u)),node("small","",time(v.at)+(users.has(u.id)?" · Online":" · Offline")));b.append(a,d);b.disabled=!users.has(u.id);b.onclick=()=>{$("visitorsDialog").close();if($("profileDialog").open)$("profileDialog").close();openChat(u)};return b;
    });
    $("visitorsList").replaceChildren(...(rows.length?rows:[node("p","empty-row","Noch keine Profilbesuche.")]));
}
$("visitorsButton").onclick=()=>{renderVisitors();$("visitorsDialog").showModal();schedulePhotos()};
function openReaction(id,peer){
    const m=threads.get(peer)?.messages.find(x=>x.id===id);
    if(!m||m.deleted||!users.has(peer)||prefs.blocks.includes(peer)||m.mine&&["pending","failed"].includes(m.state))return;
    reactionTarget={id,peer};$("clearReaction").hidden=!m.myReaction;
    if(!$("reactionDialog").open)$("reactionDialog").showModal();
}
function chooseReaction(value){
    const t=reactionTarget;if(!t)return;
    if(!send({type:"reaction",id:t.id,to:t.peer,reaction:value})){notify("Keine Verbindung.");return}
    $("reactionDialog").close();
}
for(const emoji of reactionValues){const b=node("button","",emoji);b.type="button";b.onclick=()=>chooseReaction(emoji);$("reactionOptions").append(b)}
$("clearReaction").onclick=()=>chooseReaction("");
const pendingActions=new Map();
let actionTarget=null;
function actionMessage(t){return t&&threads.get(t.peer)?.messages.find(m=>m.id===t.id)}
function actionBusy(t){return [...pendingActions.values()].some(a=>a.peer===t.peer&&a.id===t.id)}
function remoteActionAllowed(t,m){return !!m?.mine&&!m.deleted&&!["pending","failed"].includes(m.state)&&canSend(t.peer)&&!actionBusy(t)}
function updateMessageThread(t){persist(t);renderLists();if(selected===t.user.id)renderMessages()}
function applyMessageAction(m,kind,text){
    if(!m||m.deleted)return false;
    if(kind==="edit"&&!m.flirt&&!m.voice&&!m.voiceExpired&&typeof text==="string"&&text.trim()&&text.length<=2000){forgetTranslation(m);m.text=text.trim();m.edited=true;return true}
    if(kind==="delete"){forgetTranslation(m);m.text="";m.deleted=true;delete m.replyTo;delete m.edited;delete m.myReaction;delete m.peerReaction;delete m.voice;delete m.voiceExpired;stopVoicePlayback();return true}
    return false;
}
function receiveMessageAction(d){
    const t=threads.get(d.from),m=t?.messages.find(m=>m.id===d.id&&!m.mine);
    let ok=false;
    if(m&&!prefs.blocks.includes(d.from)){
        ok=(m.deleted&&d.kind==="delete")||applyMessageAction(m,d.kind,d.text);
        if(ok)updateMessageThread(t);
    }
    send({type:"message-action-ack",id:d.id,opId:d.opId,to:d.from,ok});
}
function finishMessageAction(d){
    const a=pendingActions.get(d.opId);if(!a||a.id!==d.id)return;
    pendingActions.delete(d.opId);clearTimeout(a.timer);
    if(!d.ok){notify("Änderung nicht bestätigt. Bitte versuche es erneut.");return}
    const m=actionMessage(a);
    if(m?.mine&&applyMessageAction(m,a.kind,a.text))updateMessageThread(threads.get(a.peer));
    notify(a.kind==="edit"?"Nachricht bearbeitet.":"Nachricht für beide gelöscht.");
}
function clearMessageActions(){
    if(!pendingActions.size)return;
    for(const a of pendingActions.values())clearTimeout(a.timer);
    pendingActions.clear();notify("Verbindung unterbrochen. Änderungen nicht bestätigt.");
}
function requestMessageAction(t,kind,text){
    const m=actionMessage(t);
    if(!remoteActionAllowed(t,m)||kind==="edit"&&(m.flirt||m.voice||m.voiceExpired)){notify("Diese Änderung ist gerade nicht möglich.");return false}
    const opId=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
    const a={...t,kind,text,timer:null};
    if(!send({type:"message-action",id:t.id,to:t.peer,opId,kind,...(kind==="edit"?{text}:{})})){notify("Keine Verbindung.");return false}
    pendingActions.set(opId,a);
    a.timer=setTimeout(()=>finishMessageAction({id:a.id,opId,ok:false}),12000);
    return true;
}
function openMessageActions(id,peer){
    const t={id,peer},m=actionMessage(t);if(!m)return;
    actionTarget=t;const eligible=remoteActionAllowed(t,m);
    $("messageReply").hidden=prefs.blocks.includes(peer)||!!m.deleted||m.mine&&["pending","failed"].includes(m.state);
    $("messageCopy").hidden=!!m.deleted;$("messageTranslate").hidden=!translatable(m);
    $("messageReact").hidden=!!m.deleted||!canSend(peer)||m.mine&&["pending","failed"].includes(m.state);
    $("messageEdit").hidden=!m.mine||!!m.flirt||!!m.deleted||!!m.voice||!!m.voiceExpired;
    $("messageEdit").disabled=!eligible;
    $("messageDeleteBoth").hidden=!m.mine||!!m.deleted;
    $("messageDeleteBoth").disabled=!eligible;
    $("messageActionHint").hidden=!m.mine||!!m.deleted||eligible;
    if(!$("messageActionDialog").open&&!$("messageEditDialog").open&&!$("reactionDialog").open)$("messageActionDialog").showModal();
}
$("messageReply").onclick=()=>{
    const a=actionTarget,m=actionMessage(a);
    if(!m||m.deleted||prefs.blocks.includes(a.peer)||a.peer!==selected||m.mine&&["pending","failed"].includes(m.state))return;
    replyDrafts.delete(a.peer);replyDrafts.set(a.peer,a.id);
    while(replyDrafts.size>100)replyDrafts.delete(replyDrafts.keys().next().value);
    $("messageActionDialog").close();renderReplyDraft();$("messageInput").focus();
};
$("replyCancel").onclick=()=>{if(selected)replyDrafts.delete(selected);renderReplyDraft();$("messageInput").focus()};
$("messageCopy").onclick=async()=>{
    const m=actionMessage(actionTarget);if(!m||m.deleted)return;
    try{if(!navigator.clipboard?.writeText)throw Error();await navigator.clipboard.writeText(m.text);$("messageActionDialog").close();notify("Nachricht kopiert.")}
    catch{const input=node("textarea","");input.value=m.text;$("messageActionDialog").append(input);input.select();let ok=false;try{ok=document.execCommand("copy")}catch{}input.remove();if(ok){$("messageActionDialog").close();notify("Nachricht kopiert.")}else{$("messageActionDialog").close();notify("Kopieren nicht möglich. Bitte Text markieren.")}}
};
$("messageReact").onclick=()=>{const t=actionTarget;if(!t)return;$("messageActionDialog").close();openReaction(t.id,t.peer)};
$("messageDeleteLocal").onclick=()=>{
    const a=actionTarget,m=actionMessage(a);if(!m||!confirm("Diese Nachricht nur auf deinem Gerät löschen?"))return;
    const t=threads.get(a.peer);if(!m.mine&&!m.read)t.unread=Math.max(0,t.unread-1);
    forgetTranslation(m);t.messages=t.messages.filter(x=>x!==m);updateMessageThread(t);$("messageActionDialog").close();notify("Nachricht für dich gelöscht.");
};
$("messageDeleteBoth").onclick=()=>{
    if(!actionTarget||!confirm("Diese Nachricht bei dir und deinem Chatpartner löschen?"))return;
    if(requestMessageAction(actionTarget,"delete"))$("messageActionDialog").close();
};
$("messageEdit").onclick=()=>{
    const m=actionMessage(actionTarget);if(!remoteActionAllowed(actionTarget,m)||m.flirt||m.voice||m.voiceExpired)return;
    $("messageEditInput").value=m.text;$("messageActionDialog").close();$("messageEditDialog").showModal();$("messageEditInput").focus();
};
$("messageEditForm").onsubmit=e=>{
    e.preventDefault();const m=actionMessage(actionTarget),text=$("messageEditInput").value.trim();
    if(!m||!text)return;
    if(text===m.text){$("messageEditDialog").close();return}
    if(requestMessageAction(actionTarget,"edit",text))$("messageEditDialog").close();
};
function addReactionUI(b,m,peer){
    const row=node("div","reaction-row");
    if(!m.deleted&&m.myReaction&&reactionValues.includes(m.myReaction))row.append(node("span","reaction-chip own",m.myReaction));
    if(!m.deleted&&m.peerReaction&&reactionValues.includes(m.peerReaction))row.append(node("span","reaction-chip",m.peerReaction));
    if(row.childElementCount)b.append(row);
    let timer=0,x=0,y=0;const clear=()=>{clearTimeout(timer);timer=0};
    b.addEventListener("pointerdown",e=>{clear();if(e.button!==0||e.target.closest("button"))return;x=e.clientX;y=e.clientY;timer=setTimeout(()=>{clear();openMessageActions(m.id,peer)},500)});
    b.addEventListener("pointermove",e=>{if(Math.abs(e.clientX-x)>8||Math.abs(e.clientY-y)>8)clear()});
    for(const n of ["pointerup","pointercancel","pointerleave"])b.addEventListener(n,clear);
    b.addEventListener("contextmenu",e=>{if(e.target.closest("button"))return;e.preventDefault();clear();openMessageActions(m.id,peer)});
}

/* Private calls: mutual approval required; only WebRTC signaling goes through Render. */
/* Ephemeral, 16-kHz mono PCM over the already authenticated call socket. */
function makeRelayAudio(ac,stream,active,transmit,level){
 var source=null,proc=null,silent=null,next=0,nodes=[],closed=false,phase=0,sum=0,count=0,used=0,bytes=new Uint8Array(1280),view=new DataView(bytes.buffer);
 function resume(){try{var p=ac.resume&&ac.resume();if(p&&p.catch)p.catch(function(){})}catch(e){}}
 function stop(){closed=true;if(proc)proc.onaudioprocess=null;[source,proc,silent].forEach(function(n){if(n)try{n.disconnect()}catch(e){}});nodes.slice().forEach(function(n){try{n.stop(0)}catch(e){}try{n.disconnect()}catch(e){}});nodes=[];next=0}
 function play(data){if(closed||!active()||ac.state==="suspended"||typeof data!=="string"||data.length!==1708)return false;try{
 var raw=atob(data);if(raw.length!==1280)return false;var now=ac.currentTime;if(next>now+.20)return false;
 var buf=ac.createBuffer(1,640,16000),out=buf.getChannelData(0),power=0;
 for(var i=0;i<640;i++){var n=raw.charCodeAt(2*i)|(raw.charCodeAt(2*i+1)<<8);if(n>=32768)n-=65536;out[i]=n/32768;power+=out[i]*out[i]}
 var node=ac.createBufferSource();node.buffer=buf;node.connect(ac.destination);if(next<now+.01)next=now+.06;
 nodes.push(node);node.onended=function(){try{node.disconnect()}catch(e){}var i=nodes.indexOf(node);if(i>=0)nodes.splice(i,1)};node.start(next);next+=.04;
 if(level)level(Math.min(100,Math.round(Math.sqrt(power/640)*250)));return true
 }catch(e){return false}}
 var capture=false;
 if(stream&&stream.getAudioTracks().length)try{
 var track=stream.getAudioTracks()[0];source=ac.createMediaStreamSource(stream);proc=ac.createScriptProcessor(1024,1,1);silent=ac.createGain();silent.gain.value=0;
 proc.onaudioprocess=function(e){if(closed||!active()||!track.enabled){used=phase=sum=count=0;return}
 var input=e.inputBuffer.getChannelData(0),rate=e.inputBuffer.sampleRate||ac.sampleRate;
 for(var i=0;i<input.length;i++){sum+=input[i];count++;phase+=16000;if(phase<rate)continue;phase-=rate;var sample=Math.max(-1,Math.min(1,sum/count));sum=count=0;view.setInt16(used*2,Math.round(sample*(sample<0?32768:32767)),true);
 if(++used===640){used=0;var raw="";for(var j=0;j<bytes.length;j++)raw+=String.fromCharCode(bytes[j]);transmit(btoa(raw))}}
 };source.connect(proc);proc.connect(silent);silent.connect(ac.destination);capture=true
 }catch(e){if(proc)proc.onaudioprocess=null;[source,proc,silent].forEach(function(n){if(n)try{n.disconnect()}catch(e){}})}
 resume();return {play:play,stop:stop,resume:resume,capture:capture}
}

let callState=null;
let privateCallLayout="overlay";
try{if(localStorage.getItem("mini-private-call-layout")==="split")privateCallLayout="split"}catch{}
function syncPrivateCallLayout(){
    $("privateCallDialog").dataset.layout=privateCallLayout;
    $("callLayout").setAttribute("aria-pressed",String(privateCallLayout==="split"));
    $("callLayout").setAttribute("aria-label",privateCallLayout==="split"?"Vollbild mit kleiner Vorschau":"Geteilte Ansicht");
}
function syncPrivateMediaButtons(){
    const audio=callState?.stream?.getAudioTracks()[0],video=callState?.stream?.getVideoTracks()[0];
    for(const [id,track,onLabel,offLabel,kind] of [["callMute",audio,"Mikro aus","Mikro an","Mikrofon"],["callCamera",video,"Kamera aus","Kamera an","Kamera"]]){
        const b=$(id),off=!!track&&!track.enabled;
        b.disabled=!track;b.querySelector("span").textContent=off?offLabel:onLabel;
        b.setAttribute("aria-pressed",String(off));
        b.setAttribute("aria-label",kind+(off?" einschalten":" ausschalten"));
    }
}
function callDialog(status){
    $("privateCallDialog").dataset.phase=callState?.phase||"";
    syncPrivateCallLayout();
    syncPrivateMediaButtons();
    $("callTitle").textContent=callState?.peer?.name?"Videoanruf · "+callState.peer.name:"Privater Videoanruf";
    $("callStatus").textContent=status;
    $("callIncomingActions").hidden=callState?.phase!=="incoming";
    $("callVideos").hidden=callState?.phase!=="active";
    $("callMediaActions").hidden=callState?.phase!=="active";
    $("callEnd").hidden=callState?.phase==="incoming";
    if(!$("privateCallDialog").open)$("privateCallDialog").showModal();
}
function endCall(tell=true,message=""){
    const state=callState;if(!state)return;
    clearInterval(state.relayFrames);if(state.relayAudio)state.relayAudio.stop();if(state.relayAC)try{state.relayAC.close()}catch{}
    callState=null;clearTimeout(state.timer);clearTimeout(state.disconnectTimer);
    if(tell)send({type:"call-end",id:state.id});
    if(state.pc){state.pc.onconnectionstatechange=null;state.pc.oniceconnectionstatechange=null;state.pc.ontrack=null;state.pc.onicecandidate=null;state.pc.close()}
    state.stream?.getTracks().forEach(t=>t.stop());
    $("callLocal").srcObject=null;$("callRemote").srcObject=null;$("callPlay").hidden=true;
    if($("privateCallDialog").open)$("privateCallDialog").close();$("privateCallDialog").dataset.phase="";
    if(selected)renderHeader();if(message)notify(message);
}
function requestCall(){
    const peer=users.get(selected);if(!peer||callState||voiceDraft||peer.status==="busy")return;
    if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){notify("Private Videoanrufe werden von diesem Browser nicht unterstützt.");return}
    if(peer.tvRelay&&!confirm("TV-Kompatibilitätsanruf: Bild und Ton werden verschlüsselt über deinen Chatserver übertragen, nicht direkt zwischen den Geräten. Anrufen?"))return;
    const id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    callState={id,peer,relay:!!peer.tvRelay,phase:"outgoing",signals:[],ice:[],chain:Promise.resolve()};
    if(callState.relay)prepareRelayPhone(callState);
    if(!send({type:"call-request",id,to:peer.id})){endCall(false,"Keine Verbindung.");return}
    callState.timer=setTimeout(()=>endCall(true,"Keine Antwort auf den Anruf."),30000);
    callDialog("Warte auf Zustimmung. Kamera und Mikrofon bleiben bis dahin aus.");renderHeader();
}
function handleCallEvent(d){
    if(d.type==="call-incoming"){
        if(callState||voiceDraft||prefs.blocks.includes(d.from.id)||!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection){send({type:"call-response",id:d.id,accept:false});return}
        callState={id:d.id,peer:d.from,relay:!!d.relay,phase:"incoming",signals:[],ice:[],chain:Promise.resolve()};
        callState.timer=setTimeout(()=>endCall(true,"Keine Antwort auf den Anruf."),30000);
        playNotice();callDialog(d.relay?d.from.name+" · TV-Kompatibilitätsanruf. Bild und Ton über Chatserver (TLS, nicht Ende-zu-Ende).":d.from.name+" möchte dich per Video anrufen. Kamera und Mikrofon starten erst nach Annahme.");if(selected)renderHeader();return;
    }
    const st=callState;if(!st||st.id!==d.id)return;
    if(d.type==="call-ended"){endCall(false,d.message||"Anruf beendet.");return}
    if(d.type==="call-connected"&&["outgoing","accepting"].includes(st.phase)){
        st.phase="starting";st.relay=!!d.relay;clearTimeout(st.timer);st.timer=setTimeout(()=>endCall(true,"Verbindung konnte nicht hergestellt werden."),45000);
        callDialog("Kamera und Mikrofon werden geöffnet …");if(st.relay)startRelayPhone(st);else startPrivateMedia(st,d.caller);return;
    }
    if(d.type==="call-media"&&st.relay&&st.phase==="active"&&d.kind==="audio"&&st.relayAudio){if(st.relayAudio.play(d.pcm))st.relayRx++;return}
    if(d.type==="call-signal"&&["starting","active"].includes(st.phase)){
        if(!st.pc||!st.ready){if(st.signals.length<80)st.signals.push(d);else endCall(true,"Zu viele Verbindungsdaten.");return}
        queueCallSignal(st,d);
    }
}
function queueCallSignal(st,d){
    st.chain=st.chain.then(async()=>{
        if(callState!==st||!st.pc)return;
        const pc=st.pc;
        if(d.kind==="ice"){
            if(!pc.remoteDescription){if(st.ice.length<80)st.ice.push(d.candidate);return}
            await pc.addIceCandidate(d.candidate);return;
        }
        if(!["offer","answer"].includes(d.kind))return;
        await pc.setRemoteDescription({type:d.kind,sdp:d.sdp});
        for(const ice of st.ice.splice(0))await pc.addIceCandidate(ice);
        if(d.kind==="offer"){
            await pc.setLocalDescription(await pc.createAnswer());
            if(callState===st)send({type:"call-signal",id:st.id,kind:"answer",sdp:pc.localDescription.sdp});
        }
    }).catch(()=>{if(callState===st)endCall(true,"Videoverbindung fehlgeschlagen.")});
}
function prepareRelayPhone(st){try{const AC=window.AudioContext||window.webkitAudioContext;if(!st.relayAC&&AC)st.relayAC=new AC();if(st.relayAC?.resume)st.relayAC.resume().catch(()=>{})}catch{}}
async function startRelayPhone(st){
    try{
        prepareRelayPhone(st);if(!st.relayAC)throw Error("AudioContext");
        let stream;try{stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:320},height:{ideal:240},frameRate:{ideal:10}},audio:{echoCancellation:true,noiseSuppression:true}})}catch(e){stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true}})}
        if(callState!==st){stream.getTracks().forEach(t=>t.stop());return}
        st.stream=stream;st.relayRx=0;st.relayTx=0;st.phase="active";
        const active=()=>callState===st&&st.phase==="active"&&!document.hidden;
        st.relayAudio=makeRelayAudio(st.relayAC,stream,active,pcm=>{if(ws?.bufferedAmount<24000&&send({type:"call-media",id:st.id,kind:"audio",pcm}))st.relayTx++});
        if(!st.relayAudio.capture)throw Error("Audio capture");
        clearTimeout(st.timer);$( "callLocal").srcObject=stream;$( "callLocal").play().catch(()=>{});
        callDialog("TV-Kompatibilitätsmodus · Ton über Server");$("callPlay").hidden=false;
        const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");canvas.width=256;canvas.height=144;
        let ticks=0;
        st.relayFrames=setInterval(()=>{
            if(!active())return;
            if(++ticks%6===0)$("callStatus").textContent="TV-Modus · Ton gesendet: "+st.relayTx+" · empfangen: "+st.relayRx;
            const v=$("callLocal"),t=stream.getVideoTracks()[0];if(!t||!t.enabled||v.readyState<2||!ws||ws.bufferedAmount>=24000||!ctx)return;
            try{ctx.drawImage(v,0,0,256,144);let frame=canvas.toDataURL("image/jpeg",.45);if(frame.length>12000)frame=canvas.toDataURL("image/jpeg",.25);if(frame.length<=12000)send({type:"call-media",id:st.id,kind:"frame",frame})}catch{}
        },170);
    }catch{if(callState===st)endCall(true,"TV-Kompatibilitätsanruf: Mikrofon nicht verfügbar.")}
}
async function startPrivateMedia(st,caller){
    try{
        const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:480,max:640},height:{ideal:360,max:480},frameRate:{ideal:15,max:20},facingMode:"user"},audio:{echoCancellation:true,noiseSuppression:true}});
        if(callState!==st){stream.getTracks().forEach(t=>t.stop());return}
        st.stream=stream;$("callLocal").srcObject=stream;
        const pc=st.pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun1.l.google.com:19302"}]});
        pc.onicecandidate=e=>{if(e.candidate&&callState===st)send({type:"call-signal",id:st.id,kind:"ice",candidate:e.candidate.toJSON()})};
        pc.ontrack=e=>{if(callState!==st)return;const remote=$("callRemote");if(e.streams[0])remote.srcObject=e.streams[0];else{if(!remote.srcObject)remote.srcObject=new MediaStream();remote.srcObject.addTrack(e.track)}remote.play().then(()=>{if(callState===st)$("callPlay").hidden=true}).catch(()=>{if(callState===st)$("callPlay").hidden=false})};
        const checkConnection=()=>{if(callState!==st)return;
            if(pc.connectionState==="connected"||["connected","completed"].includes(pc.iceConnectionState)){clearTimeout(st.timer);clearTimeout(st.disconnectTimer);$("callStatus").textContent="Verbunden · Datensparmodus"}
            else if(pc.connectionState==="failed"||pc.iceConnectionState==="failed")endCall(true,"Direkte Verbindung nicht möglich.");
            else if(pc.connectionState==="disconnected"||pc.iceConnectionState==="disconnected"){clearTimeout(st.disconnectTimer);st.disconnectTimer=setTimeout(()=>{if(callState===st)endCall(true,"Videoverbindung getrennt.")},12000)}
        };
        pc.onconnectionstatechange=checkConnection;pc.oniceconnectionstatechange=checkConnection;
        for(const track of stream.getTracks()){
            const sender=pc.addTrack(track,stream);try{const p=sender.getParameters();if(p.encodings?.length){p.encodings[0].maxBitrate=track.kind==="video"?250000:24000;await sender.setParameters(p)}}catch{}
        }
        if(callState!==st)return;
        st.phase="active";callDialog("Direkte Videoverbindung wird aufgebaut …");$("callLocal").play().catch(()=>{});
        if(caller){await pc.setLocalDescription(await pc.createOffer());if(callState!==st)return;send({type:"call-signal",id:st.id,kind:"offer",sdp:pc.localDescription.sdp})}
        st.ready=true;for(const d of st.signals.splice(0))queueCallSignal(st,d);
    }catch{if(callState===st)endCall(true,"Kamera, Mikrofon oder Videoverbindung nicht verfügbar.")}
}
$("privateCallButton").onclick=requestCall;
$("callAccept").onclick=()=>{if(callState?.phase!=="incoming")return;unlockSound();if(callState.relay)prepareRelayPhone(callState);callState.phase="accepting";callDialog("Anruf angenommen …");if(!send({type:"call-response",id:callState.id,accept:true}))endCall(false,"Keine Verbindung.")};
$("callDecline").onclick=()=>{if(callState?.phase==="incoming")send({type:"call-response",id:callState.id,accept:false});endCall(false)};
$("callClose").onclick=$("callEnd").onclick=()=>endCall(true);
$("privateCallDialog").addEventListener("cancel",e=>{e.preventDefault();endCall(true)});
$("callPlay").onclick=()=>{if(callState?.relay){prepareRelayPhone(callState);callState.relayAudio?.resume();return}$("callRemote").play().then(()=>$("callPlay").hidden=true).catch(()=>{})};
$("callMute").onclick=()=>{const t=callState?.stream?.getAudioTracks()[0];if(t){t.enabled=!t.enabled;syncPrivateMediaButtons()}};
$("callLayout").onclick=()=>{if(callState?.phase!=="active")return;privateCallLayout=privateCallLayout==="split"?"overlay":"split";try{localStorage.setItem("mini-private-call-layout",privateCallLayout)}catch{}syncPrivateCallLayout()};
$("callCamera").onclick=()=>{const t=callState?.stream?.getVideoTracks()[0];if(t){t.enabled=!t.enabled;syncPrivateMediaButtons()}};
window.addEventListener("pagehide",()=>{cancelTranslation();localTranslations.clear();if($("translationDialog").open)$("translationDialog").close();if(gameState&&gameState.phase!=="finished")send({type:"game-end",id:gameState.id});resetGame();cancelVoice();stopVoicePlayback();endCall(true);++joinGeneration;desired=false;manualJoinPending=false;clearTimeout(retryTimer);finishJoinUI();const socket=ws;ws=null;try{socket?.close()}catch{}});
window.addEventListener("pageshow",e=>{if(e.persisted&&!desired){syncAgeConfirmation();if(canResumeJoin())resumeTextChat();else stopJoinAttempt()}});
resumeTextChat();

})();


