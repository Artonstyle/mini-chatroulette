"use strict";
const crypto = require("crypto");
const createPushPilot = require("./push-pilot");
const { WebSocketServer, WebSocket } = require("ws");
const { createRecentReportTargets }=require("./recent-report-targets");

// Community messages are relayed directly; no server-side conversation storage.
module.exports = function createCommunity({ addressOf, isBanned, onReport, verifyShopFrame=()=>null, hashAddress=()=>null, guestBan=()=>null, contactProof={issue:()=>'',verify:()=>null}, warnings=async()=>[],warningAck=async()=>{}, caseChatList=async()=>[],caseChatReply=async()=>{},caseChatSeen=async()=>{}, onCountChange = () => {} }) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 136 * 1024, perMessageDeflate: false });
    const pushPilot = createPushPilot();
    const users = new Map(), names = new Map(), calls=new Map(), games=new Map();
    const offlineReports=createRecentReportTargets();
    const reactions=new Set(["❤️","😂","👍","😮","😢","🔥",""]);
    const gifts=new Map([["heart","Ein Herz für dich ❤️"],["rose","Eine Rose für dich 🌹"],["star","Ein Stern für dich ⭐"]]);
    const MAX_USERS = 500;
    const MAX_QUEUE = 128 * 1024;
    const VOICE_MAX = 96 * 1024;
    const voiceMimes = new Set(["audio/webm","audio/ogg","audio/mp4"]);
    function validVoice(v){
        if(!v||!voiceMimes.has(v.mime)||!Number.isInteger(v.seconds)||v.seconds<1||v.seconds>15||typeof v.data!=="string"||v.data.length<16||v.data.length>VOICE_MAX*4/3||v.data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.data))return null;
        const bytes=Buffer.from(v.data,"base64");if(bytes.length<12||bytes.length>VOICE_MAX||bytes.toString("base64")!==v.data)return null;
        const magic=v.mime==="audio/webm"?bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])):v.mime==="audio/ogg"?bytes.toString("ascii",0,4)==="OggS":bytes.toString("ascii",4,8)==="ftyp";
        return magic?{mime:v.mime,seconds:v.seconds,data:v.data}:null;
    }
    const safeText = (v, max) => typeof v === "string" ? Array.from(v.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>]/gu, "").replace(/\s+/gu, " ").trim()).slice(0, max).join("") : "";
    const key = name => name.normalize("NFKC").toLowerCase();
    const send = (ws, payload) => {
        if (ws?.readyState !== WebSocket.OPEN) return false;
        if (ws.bufferedAmount > MAX_QUEUE) { ws.close(1013, "Langsame Verbindung"); return false; }
        try { ws.send(JSON.stringify(payload)); return true; } catch { return false; }
    };
    const publicUser = u => ({ id:u.id, name:u.name, gender:u.gender, city:u.city, status:u.status, guest:true,...(u.ws.galaxyRelayTV?{tvRelay:true}:{}),photoVersion:u.photoVersion||"",shopFrame:u.shopFrame||"" });
    const detailUser = u => ({...publicUser(u),age:u.age||"",interests:u.interests||"",bio:u.bio||"",intent:u.intent||"",languages:u.languages||""});
    const snapshot=u=>({name:u.name,gender:u.gender,city:u.city,age:u.age||"",interests:u.interests||"",bio:u.bio||"",kind:"Textchat-Gast"});
    function rejectSuspended(ws,id){const b=guestBan(id);if(!b)return false;send(ws,{type:"moderation-suspended",until:b.expires_at,reason:b.reason||""});ws.close(1008,"Gesperrt");return true;}
    async function deliverWarnings(id){const u=users.get(id);if(!u)return;try{const rows=await warnings(id);if(users.get(id)===u)for(const w of rows)send(u.ws,{type:"moderation-warning",id:w.id,message:w.message});}catch{}}
    const validCaseId=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
    async function refreshCaseChat(id){
        const u=users.get(id);if(!u)return;
        if(u.caseChatLoading){u.caseChatAgain=true;return;}
        u.caseChatLoading=true;
        try{do{u.caseChatAgain=false;const items=await caseChatList(id);if(users.get(id)!==u)return;send(u.ws,{type:"admin-chat-list",items});}while(u.caseChatAgain);}
        catch{if(users.get(id)===u)send(u.ws,{type:"admin-chat-error",message:"Admin-Chat vorübergehend nicht erreichbar."});}
        finally{u.caseChatLoading=false;}
    }
    function updateDetails(u,d){
        if(Object.hasOwn(d,"age"))u.age=typeof d.age==="string"&&/^[0-9]{2,3}$/.test(d.age)&&Number(d.age)>=18&&Number(d.age)<=120?String(Number(d.age)):"";
        if(Object.hasOwn(d,"interests"))u.interests=safeText(d.interests,80);
        if(Object.hasOwn(d,"bio"))u.bio=safeText(d.bio,160);
        if(Object.hasOwn(d,"intent"))u.intent=["chat","friends","flirt","games"].includes(d.intent)?d.intent:"";
        if(Object.hasOwn(d,"languages"))u.languages=safeText(d.languages,40);
    }
    // Only small JPEG thumbnails are held in memory while the guest is online.
    function validPhoto(v){
        if(typeof v!=="string"||v.length>12000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v))return false;
        const b=Buffer.from(v.slice(23),"base64");
        if(b.length<20||b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)return false;
        let sizeOK=false;
        for(let i=2;i+3<b.length;){
            if(b[i++]!==255)return false;
            while(b[i]===255)i++;
            const marker=b[i++];
            if(marker===218)return sizeOK;
            if(marker===217||i+1>=b.length)return false;
            const len=b.readUInt16BE(i);
            if(len<2||i+len>b.length)return false;
            if([192,193,194].includes(marker)){
                if(len<8)return false;
                const h=b.readUInt16BE(i+3),w=b.readUInt16BE(i+5);
                if(!w||!h||w>256||h>256)return false;
                sizeOK=true;
            }
            i+=len;
        }
        return false;
    }
    const blocked = (a,b) => a.blocks.has(b.id) || b.blocks.has(a.id);
    function broadcastVisible(type, user) {
        for (const other of users.values()) {
            if (other === user) continue;
            const count = users.size;
            if (!blocked(user,other)) send(other.ws,{type,user:publicUser(user),id:user.id,count});
            else send(other.ws,{type:"count",count});
        }
    }
    function finishCall(call,reason="Anruf beendet."){
        if(!call||calls.get(call.a.id)!==call)return;
        clearTimeout(call.timer);calls.delete(call.a.id);calls.delete(call.b.id);
        for(const u of [call.a,call.b])send(u.ws,{type:"call-ended",id:call.id,message:reason});
    }
    function callError(self,id,message){send(self.ws,{type:"call-ended",id,message})}
    function handleCall(self,d){
        const id=typeof d.id==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(d.id)?d.id:null;
        if(!id)return;
        let call=calls.get(self.id);
        if(d.type==="call-request"){
            const target=targetFor(self,d.to),now=Date.now();
            if(call||!target||calls.has(target.id)||target.status==="busy"){callError(self,id,"Nutzer ist gerade nicht erreichbar oder beschäftigt.");return}
            if(now-(self.ws.lastCallAt||0)<10000){callError(self,id,"Bitte warte 10 Sekunden vor dem nächsten Anruf.");return}
            const relay=Boolean(self.ws.galaxyRelayTV||target.ws.galaxyRelayTV);
            if(relay&&(self.ws.galaxyRelayTV&&target.ws.galaxyRelayTV||!self.ws.galaxyRelayTV&&!self.relaySupport||!target.ws.galaxyRelayTV&&!target.relaySupport)){callError(self,id,"Bitte die Chatseite am Handy aktualisieren.");return}
            self.ws.lastCallAt=now;call={id,relay,a:self,b:target,offerer:target.ws.galaxyLegacyOffer&&!self.ws.galaxyLegacyOffer?target:self,active:false,timer:null};
            calls.set(self.id,call);calls.set(target.id,call);
            call.timer=setTimeout(()=>finishCall(call,"Keine Antwort auf den Anruf."),25000);call.timer.unref?.();
            if(!send(target.ws,{type:"call-incoming",id,from:publicUser(self),relay:call.relay})){finishCall(call,"Nutzer nicht erreichbar.");return}
            send(self.ws,{type:"call-ringing",id});return;
        }
        if(!call||call.id!==id)return;
        const other=call.a===self?call.b:call.a;
        if(d.type==="call-end"){finishCall(call);return}
        if(blocked(self,other)||users.get(other.id)!==other){finishCall(call,"Nutzer nicht erreichbar.");return}
        if(d.type==="call-response"&&call.b===self&&!call.active){
            if(d.accept!==true){finishCall(call,"Anruf abgelehnt.");return}
            call.active=true;clearTimeout(call.timer);
            send(call.a.ws,{type:"call-connected",id,caller:call.offerer===call.a,peer:publicUser(call.b),relay:call.relay});
            send(call.b.ws,{type:"call-connected",id,caller:call.offerer===call.b,peer:publicUser(call.a),relay:call.relay});return;
        }
        if(d.type==="call-signal"&&call.active&&!call.relay){
            if((d.kind==="offer"&&call.offerer===self||d.kind==="answer"&&call.offerer!==self)&&typeof d.sdp==="string"&&d.sdp.length<=12000){
                send(other.ws,{type:"call-signal",id,kind:d.kind,sdp:d.sdp});return;
            }
            if(d.kind==="ice"&&d.candidate&&typeof d.candidate.candidate==="string"&&d.candidate.candidate.length<=2000){
                const c=d.candidate;
                send(other.ws,{type:"call-signal",id,kind:"ice",candidate:{candidate:c.candidate,sdpMid:typeof c.sdpMid==="string"?c.sdpMid.slice(0,100):null,sdpMLineIndex:Number.isInteger(c.sdpMLineIndex)?c.sdpMLineIndex:null,usernameFragment:typeof c.usernameFragment==="string"?c.usernameFragment.slice(0,100):null}});
            }
        }
    }

    function relayMedia(self,d){
        const c=calls.get(self.id);if(!c||!c.relay||!c.active||c.id!==d.id)return;
        const other=c.a===self?c.b:c.a;
        if(blocked(self,other)||users.get(other.id)!==other||isBanned(self.ws.address))return;
        const now=Date.now(),w=self.ws;
        // A separate token bucket keeps audio from exhausting the text-chat limit.
        const media=w.relayRate||(w.relayRate={time:now,a:36,v:9,all:48});
        const elapsed=Math.max(0,now-media.time)/1000;media.time=now;
        media.a=Math.min(36,media.a+elapsed*30);media.v=Math.min(9,media.v+elapsed*7);media.all=Math.min(48,media.all+elapsed*42);if(media.all<1)return;media.all--;
        let payload;
        if(d.kind==="audio"&&media.a>=1&&typeof d.pcm==="string"&&d.pcm.length===1708&&/^[A-Za-z0-9+/]{1707}=$/.test(d.pcm)){media.a--;payload={type:"call-media",id:c.id,kind:"audio",pcm:d.pcm}}
        else if(d.kind==="frame"&&!w.galaxyRelayTV&&other.ws.galaxyRelayTV&&media.v>=1&&validPhoto(d.frame)){media.v--;payload={type:"call-media",id:c.id,kind:"frame",frame:d.frame}};
        if(payload&&other.ws.readyState===WebSocket.OPEN&&other.ws.bufferedAmount<24000)try{other.ws.send(JSON.stringify(payload))}catch{}
    }

    // One temporary board per participant, no database, no stakes or rewards.
    const winLines=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
    function gameResult(board){
        for(const [a,b,c] of winLines)if(board[a]&&board[a]===board[b]&&board[b]===board[c])return board[a];
        return board.every(Boolean)?"draw":"";
    }
    const gameKinds=new Set(["ttt","four","rps"]);
    const rpsChoices=new Set(["rock","paper","scissors"]);
    function fourResult(board){
        for(let r=0;r<6;r++)for(let c=0;c<7;c++){
            const mark=board[r*7+c];if(!mark)continue;
            for(const [dr,dc] of [[0,1],[1,0],[1,1],[1,-1]]){
                const rr=r+dr*3,cc=c+dc*3;if(rr<0||rr>=6||cc<0||cc>=7)continue;
                if([1,2,3].every(i=>board[(r+i*dr)*7+c+i*dc]===mark))return mark;
            }
        }
        return board.every(Boolean)?"draw":"";
    }
    function rpsResult(x,o){if(x===o)return "draw";return ({rock:"scissors",scissors:"paper",paper:"rock"})[x]===o?"X":"O";}
    function clearGame(g){
        if(!g||games.get(g.a.id)!==g)return false;
        clearTimeout(g.timer);games.delete(g.a.id);games.delete(g.b.id);return true;
    }
    function endGame(g,message="Spiel beendet."){
        if(!clearGame(g))return;
        for(const u of [g.a,g.b])send(u.ws,{type:"game-ended",id:g.id,message});
    }
    function gameTimeout(g,ms,message){clearTimeout(g.timer);g.timer=setTimeout(()=>endGame(g,message),ms);g.timer.unref?.();}
    function pushGame(g){
        for(const [u,peer,mark] of [[g.a,g.b,"X"],[g.b,g.a,"O"]]){
            const choice=g.kind==="rps"?{choice:g.choices[mark]||"",opponentReady:!!g.choices[mark==="X"?"O":"X"],...(g.phase==="finished"?{opponentChoice:g.choices[mark==="X"?"O":"X"]}: {})}:{};
            if(!send(u.ws,{type:"game-state",id:g.id,kind:g.kind,peer:publicUser(peer),mark,phase:g.phase,board:g.board,turn:g.turn,result:g.result,...choice})){
                endGame(g,"Spielpartner nicht erreichbar.");return false;
            }
        }
        return true;
    }
    function handleGame(self,d){
        const err=message=>send(self.ws,{type:"game-error",message});
        const g=games.get(self.id);
        if(d.type==="game-invite"){
            const other=targetFor(self,d.to),now=Date.now(),kind=d.kind===undefined?"ttt":d.kind;
            if(!gameKinds.has(kind)){err("Dieses Spiel ist nicht verfügbar.");return;}
            if(g||!other||games.has(other.id)){err("Spielpartner ist gerade nicht verfügbar.");return;}
            if(kind!=="ttt"&&(!self.gameVersion||!other.gameVersion)){err("Dein Spielpartner muss die App zuerst aktualisieren.");return;}
            if(now-(self.ws.lastGameInvite||0)<6000){err("Bitte warte kurz vor der nächsten Einladung.");return;}
            self.ws.lastGameInvite=now;
            const game={id:crypto.randomUUID(),a:self,b:other,phase:"invite",kind,board:Array(kind==="four"?42:kind==="rps"?0:9).fill(""),turn:kind==="rps"?"":"X",choices:{X:"",O:""},result:"",timer:null};
            games.set(self.id,game);games.set(other.id,game);gameTimeout(game,45000,"Spieleinladung abgelaufen.");pushGame(game);return;
        }
        if(!g||d.id!==g.id)return;
        if(!targetFor(self,self===g.a?g.b.id:g.a.id)){endGame(g,"Spiel beendet.");return;}
        if(d.type==="game-end"){endGame(g,g.phase==="invite"?"Einladung beendet.":"Spiel beendet.");return;}
        if(d.type==="game-response"){
            if(g.phase!=="invite"||self!==g.b)return;
            if(d.accept!==true){endGame(g,"Spieleinladung abgelehnt.");return;}
            g.phase="active";gameTimeout(g,180000,"Spiel wegen Inaktivität beendet.");pushGame(g);return;
        }
        if(d.type==="game-move"){
            const mark=self===g.a?"X":"O";
            if(g.phase!=="active")return;
            if(g.kind==="rps"){
                if(!rpsChoices.has(d.choice)||g.choices[mark])return;
                g.choices[mark]=d.choice;
                if(g.choices.X&&g.choices.O){
                    g.result=rpsResult(g.choices.X,g.choices.O);g.phase="finished";pushGame(g);clearGame(g);return;
                }
                gameTimeout(g,180000,"Spiel wegen Inaktivität beendet.");pushGame(g);return;
            }
            if(g.turn!==mark||!Number.isInteger(d.cell))return;
            if(g.kind==="four"){
                if(d.cell<0||d.cell>6||g.board[d.cell])return;
                let row=5;while(row>=0&&g.board[row*7+d.cell])row--;if(row<0)return;
                g.board[row*7+d.cell]=mark;g.result=fourResult(g.board);
            }else{
                if(d.cell<0||d.cell>8||g.board[d.cell])return;
                g.board[d.cell]=mark;g.result=gameResult(g.board);
            }
            if(g.result){g.phase="finished";g.turn="";pushGame(g);clearGame(g);return;}
            g.turn=mark==="X"?"O":"X";gameTimeout(g,180000,"Spiel wegen Inaktivität beendet.");pushGame(g);
        }
    }

    function unlink(ws) {
        const u=ws.communityUser;
        if (!u || users.get(u.id)!==u) return;
        finishCall(calls.get(u.id),"Verbindung getrennt.");
        endGame(games.get(u.id),"Spielpartner hat die Verbindung getrennt.");
        for(const a of u.messageActions?.values()||[])clearTimeout(a.timer);
        u.messageActions?.clear();
        try{offlineReports.set(u.id,hashAddress(ws.address),{targetName:u.name,targetProfile:snapshot(u)});}catch(_){}
        users.delete(u.id);
        onCountChange();
        if (names.get(key(u.name))===u.id) names.delete(key(u.name));
        broadcastVisible("leave",u);
    }
    function chooseName(raw,id) {
        let base=safeText(raw,24);
        if (!base || /^(admin(?:istrator)?|system|moderator|support|ich|partner)(?:\d*)$/iu.test(key(base)) || /galaxy\s*[-_. ]*\s*(admin|verwaltung|support)/iu.test(base)) base="Gast"+crypto.randomInt(1000,10000);
        let name=base,n=1;
        while(names.has(key(name))&&names.get(key(name))!==id){
            const suffix=String(n++);
            name=Array.from(base).slice(0,24-suffix.length).join("")+suffix;
        }
        return name;
    }
    function targetFor(self,id) {
        if(typeof id!=="string"||id===self.id) return null;
        const target=users.get(id);
        return target && !blocked(self,target) ? target : null;
    }
    // Only transient acknowledgement metadata, never chat history.
    function handleMessageAction(self,d){
        const valid=v=>typeof v==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(v);
        if(!valid(d.id)||!valid(d.opId))return;
        if(d.type==="message-action-ack"){
            const sender=targetFor(self,d.to),a=sender?.messageActions?.get(d.opId);
            if(!a||a.target!==self||a.id!==d.id)return;
            clearTimeout(a.timer);sender.messageActions.delete(d.opId);
            send(sender.ws,{type:"message-action-result",id:a.id,opId:d.opId,ok:d.ok===true});return;
        }
        const result=(ok)=>send(self.ws,{type:"message-action-result",id:d.id,opId:d.opId,ok});
        const target=targetFor(self,d.to),kind=d.kind;
        const text=typeof d.text==="string"?d.text.trim().slice(0,2000):"";
        if(!target||!["edit","delete"].includes(kind)||(kind==="edit"&&!text)){result(false);return}
        if(!self.messageActions)self.messageActions=new Map();
        const actions=self.messageActions;
        if(actions.has(d.opId))return;
        if(actions.size>=8){result(false);return}
        const a={id:d.id,target,timer:null};
        actions.set(d.opId,a);
        a.timer=setTimeout(()=>{actions.delete(d.opId);result(false)},8000);a.timer.unref?.();
        if(!send(target.ws,{type:"message-action",id:d.id,opId:d.opId,kind,from:self.id,...(kind==="edit"?{text}:{})})){
            clearTimeout(a.timer);actions.delete(d.opId);result(false);
        }
    }
    function allowed(ws, type) {
        const now=Date.now();
        if(now-ws.rate.at>=60000)ws.rate={at:now,all:0,msg:0,report:0,voice:0};
        ws.rate.all++;
        if(type==="message")ws.rate.msg++;
        if(type==="report")ws.rate.report++;
        return ws.rate.all<=180&&ws.rate.msg<=45&&ws.rate.report<=5;
    }
    wss.on("connection",(ws,req)=>{
        ws.address=addressOf(req);
        ws.isAlive=true;
        ws.rate={at:Date.now(),all:0,msg:0,report:0,voice:0};
        if(isBanned(ws.address)){send(ws,{type:"error",message:"Dieser Zugang ist gesperrt."});ws.close(1008);return;}
        const timeout=setTimeout(()=>{if(!ws.communityUser)ws.close(1008,"Anmeldung erforderlich");},10000);
        timeout.unref?.();
        ws.on("pong",()=>ws.isAlive=true);
        ws.on("error",()=>ws.terminate());
        ws.on("close",()=>{clearTimeout(timeout);unlink(ws);});
        ws.on("message",async raw=>{
            let d;try{d=JSON.parse(raw.toString());}catch{return;}
            // Preserve the smaller limit for every non-voice request.
            if(raw.length>16384&&!(d?.type==="message"&&d.voice)){ws.close(1009,"Nachricht zu groß");return;}
            if(!d||typeof d.type!=="string")return;
            if(d.type==="call-media"&&ws.communityUser){const c=calls.get(ws.communityUser.id);if(c&&c.active&&c.relay&&c.id===d.id){relayMedia(ws.communityUser,d);return}}
            if(!allowed(ws,d.type)){
                if(ws.rate.all>200){ws.terminate();return;}
                if(d.type==="report"){send(ws,{type:"report-error",requestId:typeof d.requestId==="string"?d.requestId.slice(0,64):"",message:"Zu viele Meldungen. Bitte kurz warten."});return;}
                const now=Date.now();
                if(!ws.lastRateWarning||now-ws.lastRateWarning>=5000){ws.lastRateWarning=now;send(ws,{type:"error",message:"Zu viele Anfragen. Bitte kurz warten."});}
                return;
            }
            if(isBanned(ws.address)){ws.close(1008);return;}
            if(d.type==="join"&&!ws.communityUser){
                if(!["m","f"].includes(d.gender)){send(ws,{type:"gender-required",message:"Bitte wähle Mann oder Frau, um den Textchat zu betreten."});ws.close(1008,"Geschlecht erforderlich");return;}
                if(typeof d.secret!=="string"||!/^[a-f0-9]{64}$/.test(d.secret)){ws.close(1008,"Ungültige Identität");return;}
                const id=crypto.createHash("sha256").update("community-v1:"+d.secret).digest("hex").slice(0,40);
                if(rejectSuspended(ws,id))return;
                const old=users.get(id);
                if(users.size>=MAX_USERS&&!old){send(ws,{type:"error",message:"Textchat ist gerade voll. Bitte später erneut versuchen."});ws.close(1013);return;}
                if(old){send(old.ws,{type:"replaced"});old.ws.close(1000,"Neue Sitzung");unlink(old.ws);}
                const u={id,ws,relaySupport:d.relayVersion===2,gameVersion:d.gameVersion===2?2:0,name:chooseName(d.name,id),gender:d.gender,city:safeText(d.city,40),status:["online","away","busy"].includes(d.status)?d.status:"online",blocks:new Set(Array.isArray(d.blocks)?d.blocks.filter(x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x)).slice(0,200):[])};
                updateDetails(u,d);
                ws.communityUser=u;users.set(id,u);offlineReports.delete(id);names.set(key(u.name),id);
                onCountChange();
                clearTimeout(timeout);
                send(ws,{type:"welcome",pushKey:pushPilot.key,self:detailUser(u),users:[...users.values()].filter(x=>x!==u&&!blocked(u,x)).map(publicUser),count:users.size});
                broadcastVisible("upsert",u);
                void deliverWarnings(id);
                void refreshCaseChat(id);
                return;
            }
            const self=ws.communityUser;
            if(!self||users.get(self.id)!==self)return;
            if(rejectSuspended(ws,self.id))return;
            if(d.type==='moderation-warning-ack'&&typeof d.id==='string'&&/^[a-f0-9-]{36}$/i.test(d.id)){void warningAck(self.id,d.id).catch(()=>{});return;}
            if(d.type==="admin-chat-list"){if(Date.now()-(self.lastCaseFetch||0)>10000){self.lastCaseFetch=Date.now();void refreshCaseChat(self.id);}return;}
            if(d.type==="admin-chat-reply"){
                const requestId=validCaseId(d.requestId)?d.requestId:"";
                const error=message=>send(ws,{type:"admin-chat-result",requestId,caseId:d.caseId,ok:false,message});
                if(!requestId||!validCaseId(d.caseId)||typeof d.message!=="string"||!d.message.trim()||d.message.length>1000){error("Ungültige Admin-Nachricht.");return;}
                if(self.caseChatSending||Date.now()-(self.lastCaseReply||0)<1000){error("Bitte kurz warten.");return;}
                self.caseChatSending=true;self.lastCaseReply=Date.now();
                try{await caseChatReply(self.id,d.caseId,d.message.trim());send(ws,{type:"admin-chat-result",requestId,caseId:d.caseId,ok:true});void refreshCaseChat(self.id);}
                catch{error("Nachricht nicht bestätigt. Fall eventuell geschlossen, abgelaufen oder voll.");}
                finally{self.caseChatSending=false;}return;
            }
            if(d.type==="admin-chat-seen"){
                if(validCaseId(d.caseId)&&typeof d.seenAt==="string"&&d.seenAt.length<50&&Number.isFinite(Date.parse(d.seenAt))&&Date.parse(d.seenAt)<=Date.now()+60000){
                    try{await caseChatSeen(self.id,d.caseId,d.seenAt);}catch{}
                }return;
            }
            if(d.type==="push-test"){
                const error=pushPilot.schedule(self.id,d.endpoint,ok=>send(ws,{type:"push-test-result",ok}));
                send(ws,error?{type:"push-test-error",message:error}:{type:"push-test-queued"});return;
            }
            if(d.type==="push-test-cancel"){pushPilot.cancel(self.id);return;}
            if(["game-invite","game-response","game-move","game-end"].includes(d.type)){handleGame(self,d);return;}
            if(d.type==="message-action"||d.type==="message-action-ack"){handleMessageAction(self,d);return;}
            if(["call-request","call-response","call-signal","call-end"].includes(d.type)){handleCall(self,d);return;}
            if(d.type==="shop-frame"){
                const frame=verifyShopFrame(self.id,d.proof);
                if(frame!==null&&frame!==self.shopFrame){self.shopFrame=frame;send(ws,{type:"profile",self:detailUser(self)});broadcastVisible("upsert",self);}
                return;
            }
            if(d.type==="profile"){
                if(!["m","f"].includes(d.gender)){send(ws,{type:"error",message:"Bitte wähle Mann oder Frau."});return;}
                names.delete(key(self.name));
                self.name=chooseName(d.name,self.id);names.set(key(self.name),self.id);
                self.gender=d.gender;self.city=safeText(d.city,40);
                self.status=["online","away","busy"].includes(d.status)?d.status:"online";
                updateDetails(self,d);
                send(ws,{type:"profile",self:detailUser(self)});
                broadcastVisible("upsert",self);return;
            }
            if(d.type==="photo-set"){
                if(d.photo!==""&&!validPhoto(d.photo)){send(ws,{type:"photo-error",message:"Profilfoto ungültig oder zu groß."});return;}
                if(d.photo&&Date.now()-(ws.lastPhotoAt||0)<5000){send(ws,{type:"photo-error",message:"Bitte warte 5 Sekunden, bevor du ein neues Foto speicherst."});return;}
                if((self.photo||"")===d.photo){send(ws,{type:"photo-saved",version:self.photoVersion||""});return;}
                ws.lastPhotoAt=Date.now();self.photo=d.photo;self.photoVersion=d.photo?crypto.randomUUID():"";
                send(ws,{type:"photo-saved",version:self.photoVersion});broadcastVisible("upsert",self);return;
            }
            if(d.type==="block"&&typeof d.to==="string"&&/^[a-f0-9]{40}$/.test(d.to)&&d.to!==self.id){
                if(self.blocks.size>=200&&!self.blocks.has(d.to)){send(ws,{type:"error",message:"Blockierliste voll."});return;}
                self.blocks.add(d.to);
                const game=games.get(self.id);if(game&&(game.a.id===d.to||game.b.id===d.to))endGame(game);
                const call=calls.get(self.id);if(call&&(call.a.id===d.to||call.b.id===d.to))finishCall(call,"Anruf beendet.");
                send(ws,{type:"leave",id:d.to});const other=users.get(d.to);
                if(other)send(other.ws,{type:"leave",id:self.id});
                send(ws,{type:"blocked",id:d.to});return;
            }
            if(d.type==="unblock"&&typeof d.to==="string"&&/^[a-f0-9]{40}$/.test(d.to)&&d.to!==self.id){
                const wasBlocked=self.blocks.delete(d.to);
                send(ws,{type:"unblocked",id:d.to});
                const other=users.get(d.to);
                if(wasBlocked&&other&&!blocked(self,other)){
                    send(ws,{type:"upsert",user:publicUser(other),id:other.id,count:users.size});
                    send(other.ws,{type:"upsert",user:publicUser(self),id:self.id,count:users.size});
                }
                return;
            }
            if(d.type==="blocked-list"){
                // Only return names for the caller's own blocked IDs; do not reveal profiles of users who also block the caller.
                const own=[...self.blocks].map(id=>{const other=users.get(id);return {id,name:other&&!other.blocks.has(self.id)?other.name:""};});
                send(ws,{type:"blocked-list",users:own});return;
            }
            if(d.type==="report"){
                const requestId=typeof d.requestId==="string"?d.requestId.slice(0,64):"";
                if(typeof d.to!=="string"||!(/^[a-f0-9]{40}$/.test(d.to))||d.to===self.id){send(ws,{type:"report-error",requestId,message:"Ungültiger Meldeempfänger."});return;}
                const live=users.get(d.to),old=offlineReports.get(d.to),proof=contactProof.verify(d.reportProof,self.id,d.to);
                const targetVerified=!!(live||old||proof);
                const reasons=["Belästigung","Hassrede","Spam / Fake","Minderjährige Gefahr","Unangemessenes Profilfoto","Sonstiges"];
                const reason=reasons.includes(d.reason)?d.reason:"Sonstiges";
                try{
                    const hash=live?hashAddress(live.ws.address):old?.hash||null;
                    await onReport(self,{id:d.to,hash,offline:!live,verified:targetVerified,profile:live?snapshot(live):old?.targetProfile||proof||null,name:live?.name||old?.targetName||proof?.name||d.targetName,nameSource:live||old?.targetName||proof?"server":"reported"},reason,d);
                    send(ws,{type:"reported",requestId,targetVerified});void refreshCaseChat(self.id);
                }catch{send(ws,{type:"report-error",requestId,message:"Meldung konnte nicht gespeichert werden. Bitte erneut versuchen."});}
                return;
            }
            const target=targetFor(self,d.to);
            if(!target){if(d.type==="message")send(ws,{type:"failed",id:d.id,message:"Nutzer ist offline oder nicht erreichbar."});if(["profile-get","flirt","reaction"].includes(d.type))send(ws,{type:"error",message:"Nutzer ist offline oder nicht erreichbar."});return;}
            if(d.type==="report-contact"){
                send(ws,{type:"report-contact",to:target.id,reportProof:contactProof.issue(self.id,target.id,snapshot(target))});
            } else if(d.type==="photo-get"){
                if(target.photo&&d.version===target.photoVersion)send(ws,{type:"photo",id:target.id,version:target.photoVersion,photo:target.photo});
            } else if(d.type==="profile-get"){
                send(ws,{type:"profile-detail",user:detailUser(target),reportProof:contactProof.issue(self.id,target.id,snapshot(target))});
                const now=Date.now();if(!self.visitTimes)self.visitTimes=new Map();
                if(now-(self.visitTimes.get(target.id)||0)>=30000){self.visitTimes.delete(target.id);self.visitTimes.set(target.id,now);if(self.visitTimes.size>100)self.visitTimes.delete(self.visitTimes.keys().next().value);send(target.ws,{type:"profile-visit",from:publicUser(self),at:now,reportProof:contactProof.issue(target.id,self.id,snapshot(self))});}
            } else if(d.type==="reaction"){
                if(!reactions.has(d.reaction)||typeof d.id!=="string"||!/^[a-zA-Z0-9-]{16,64}$/.test(d.id))return;
                if(send(target.ws,{type:"reaction",id:d.id,from:self.id,reaction:d.reaction}))send(ws,{type:"reaction-sent",id:d.id,to:target.id,reaction:d.reaction});
            } else if(d.type==="flirt"){
                if(!["heart","wink"].includes(d.kind))return;
                const now=Date.now();
                if(now-(ws.lastFlirtAt||0)<10000){send(ws,{type:"error",message:"Bitte warte 10 Sekunden vor dem nächsten Flirt."});return;}
                const event={id:crypto.randomUUID(),kind:d.kind,at:now};
                if(send(target.ws,{type:"flirt",...event,from:publicUser(self),reportProof:contactProof.issue(target.id,self.id,snapshot(self))})){
                    ws.lastFlirtAt=now;
                    send(ws,{type:"flirt-sent",...event,to:target.id,reportProof:contactProof.issue(self.id,target.id,snapshot(target))});
                }else send(ws,{type:"error",message:"Nutzer ist nicht erreichbar."});
            } else if(d.type==="message"){
                const gift=d.gift===undefined?null:d.gift;
                const voice=d.voice===undefined?null:validVoice(d.voice);
                if(d.voice!==undefined&&(!voice||gift!==null)){send(ws,{type:"failed",id:d.id,message:"Sprachnachricht ungültig oder zu groß."});return;}
                if(voice){const now=Date.now();if(now-(ws.lastVoiceAt||0)<5000||ws.rate.voice>=10){send(ws,{type:"failed",id:d.id,message:"Bitte warte einen Moment bis zur nächsten Sprachnachricht."});return;}if(target.ws.bufferedAmount>16384){send(ws,{type:"failed",id:d.id,message:"Verbindung gerade zu langsam. Bitte erneut versuchen."});return;}}
                if(gift!==null&&!gifts.has(gift)){send(ws,{type:"failed",id:d.id,message:"Unbekanntes Geschenk."});return;}
                const text=voice?"🎙️ Sprachnachricht":gift?gifts.get(gift):typeof d.text==="string"?d.text.trim().slice(0,2000):"";
                if(!text||typeof d.id!=="string"||!/^[a-zA-Z0-9-]{16,64}$/.test(d.id)){send(ws,{type:"failed",id:d.id,message:"Ungültige Nachricht."});return;}
                if(gift&&Date.now()-(ws.lastGiftAt||0)<10000){send(ws,{type:"failed",id:d.id,message:"Bitte warte 10 Sekunden bis zum nächsten Geschenk."});return;}
                const message={type:"message",reportProof:contactProof.issue(target.id,self.id,snapshot(self)),id:d.id,from:publicUser(self),text,at:Date.now(),...(gift?{gift}:{}),...(voice?{voice}:{})};
                // Relay only a validated opaque reply reference, never a copy of the quoted message.
                if(typeof d.replyTo==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(d.replyTo)&&d.replyTo!==d.id)message.replyTo=d.replyTo;
                if(send(target.ws,message)){if(gift)ws.lastGiftAt=message.at;if(voice){ws.lastVoiceAt=message.at;ws.rate.voice=(ws.rate.voice||0)+1;}send(ws,{type:"sent",reportProof:contactProof.issue(self.id,target.id,snapshot(target)),id:d.id,to:target.id,at:message.at});}
                else send(ws,{type:"failed",id:d.id,message:"Nutzer ist nicht erreichbar."});
            } else if(d.type==="typing"){
                send(target.ws,{type:"typing",from:self.id});
            } else if(d.type==="read"&&typeof d.id==="string"&&/^[a-zA-Z0-9-]{16,64}$/.test(d.id)){
                send(target.ws,{type:"read",from:self.id,id:d.id});
            }
        });
    });
    const heartbeat=setInterval(()=>{
        for(const ws of wss.clients){
            if(!ws.isAlive){ws.terminate();continue;}
            ws.isAlive=false;ws.ping();
        }
    },25000);
    heartbeat.unref?.();
    wss.on("close",()=>{clearInterval(heartbeat);pushPilot.close();for(const g of new Set(games.values()))clearGame(g)});
    return {
        wss,count:()=>users.size,
        moderationUser(id){const u=users.get(id);if(!u||u.ws.readyState!==1)return null;return {...snapshot(u),status:u.status,online:true,photo:u.photo||''};},
        suspendGuest(id){const u=users.get(id);if(u)rejectSuspended(u.ws,id);},deliverWarnings,refreshCaseChat,
        ban(address){for(const ws of wss.clients)if(ws.address===address)ws.close(1008,"Gesperrt");}
    };
};


