'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const regions = {
  '00':'useast','02':'apsoutheast','03':'euwest','04':'apnortheast','05':'apkorea','06':'apchina',
  '50':'useast.gateway','52':'apsoutheast.gateway','53':'euwest.gateway','54':'apnortheast.gateway','55':'apkorea.gateway','56':'apchina.gateway'
};
function endpoint(id) {
  if(typeof id!=='string'||!/^\d{2}[a-zA-Z0-9_-]{10,250}$/.test(id)) return null;
  const prefix=id.slice(0,2), region=regions[prefix];
  return region ? 'https://'+region+'.push.samsungosp.com'+(['06','56'].includes(prefix)?'.cn':'')+':8090/spp/pns/api/push' : null;
}
function makeConfig(id,key,password) {
  if(!endpoint(id)||typeof key!=='string'||!key.trim()||key.length>512||/[\r\n]/.test(key)||typeof password!=='string'||password.length<12||password.length>128) return null;
  const salt=crypto.randomBytes(16);
  return {id,key:key.trim(),salt,hash:crypto.scryptSync(password,salt,32)};
}
function createHandler({env=process.env,transport=global.fetch,WebSocketServer}={}) {
  const config=makeConfig(env.TV_REG_ID,env.TIZEN_APP_KEY,env.PUSH_PASSWORD);
  const nativeSessions=new Map();
  const sessions=new Map(), history=[], loginAttempts=[], sendAttempts=[], receipts=new Map();
  const fileMap={'/galaxy-tv.html':['galaxy-tv.html','text/html; charset=utf-8'],'/galaxy-tv.css':['galaxy-tv.css','text/css; charset=utf-8'],'/galaxy-tv.js':['galaxy-tv.js','application/javascript; charset=utf-8'],'/':['index.html','text/html; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/app.js':['app.js','application/javascript; charset=utf-8'],'/video.js':['video.js','application/javascript; charset=utf-8'],'/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],'/icon.png':['icon.png','image/png']};
  const ttl=12*60*60*1000;
  let call=null;
  function clearCall(){
    const c=call;call=null;if(!c)return;
    c.frame=null;
    for(const ws of [c.phoneWs,c.tvWs])if(ws){try{ws.close(1000,'Call ended');}catch{}}
  }
  function activeCall(){if(call&&(Date.now()>call.expires||Date.now()-call.phoneAt>15000||(call.status==='accepted'&&Date.now()-call.tvAt>15000)))clearCall();return call;}
  function sendSocket(ws,data){if(ws&&ws.readyState===1&&ws.bufferedAmount<80000){try{ws.send(JSON.stringify(data));}catch{}}}
  function validFrame(frame){return typeof frame==='string'&&frame.length<=80000&&/^\/9j\/[A-Za-z0-9+/=]+$/.test(frame);}
  function publish(c,frame){c.frame=frame;c.seq++;c.lastFrame=c.phoneAt=Date.now();sendSocket(c.tvWs,{type:'frame',frame,seq:c.seq});}
  const videoWss=WebSocketServer?new WebSocketServer({noServer:true,maxPayload:90000,perMessageDeflate:false}):null;
  if(videoWss)videoWss.on('connection',(ws,req)=>{
    let role=null,c=null;const authTimer=setTimeout(()=>ws.terminate(),4000);
    ws.on('error',()=>{});
    ws.on('close',()=>{clearTimeout(authTimer);if(c&&c[role+'Ws']===ws){c[role+'Ws']=null;if(role==='tv'){c.tvAudio=false;sendSocket(c.phoneWs,{type:'audio-state',enabled:false});}}});
    ws.on('message',(raw,binary)=>{
      if(binary)return ws.close(1008,'Text required');
      let b;try{b=JSON.parse(raw.toString());}catch{return ws.close(1008,'Invalid message');}
      if(!b||typeof b!=='object')return ws.close(1008,'Invalid message');
      const current=activeCall();
      if(!role){
        if(!current||current.status!=='accepted')return ws.close(1008,'Unavailable');
        if(b.role==='phone'&&req.headers.origin==='https://'+req.headers.host&&session(req)===current.owner&&b.id===current.id)role='phone';
        else if(b.role==='tv'&&typeof b.token==='string'&&b.token===current.token)role='tv';
        else return ws.close(1008,'Unauthorized');
        c=current;clearTimeout(authTimer);
        const previous=c[role+'Ws'];c[role+'Ws']=ws;if(previous&&previous!==ws)previous.close(1000,'Replaced');
        c[role+'At']=Date.now();
        if(role==='tv'){c.tvAudio=b.audio===true;sendSocket(c.phoneWs,{type:'audio-state',enabled:c.tvAudio});}
        sendSocket(ws,{type:'ready',audio:!!c.tvAudio});
        if(role==='tv'&&c.frame)sendSocket(ws,{type:'frame',frame:c.frame,seq:c.seq});return;
      }
      if(current!==c||c[role+'Ws']!==ws||c.status!=='accepted'||(role==='phone'&&session(req)!==c.owner))return ws.close(1008,'Unavailable');
      if(b.type==='ping'){c[role+'At']=Date.now();sendSocket(ws,{type:'pong'});return;}
      if(role==='phone'&&b.type==='frame'&&validFrame(b.frame)){if(Date.now()-c.lastFrame>=90)publish(c,b.frame);return;}
      if(role==='phone'&&b.type==='audio'){
        // 640 samples of 16 kHz signed 16-bit mono PCM, exactly 40 ms.
        if(typeof b.pcm!=='string'||b.pcm.length!==1708||!/^[A-Za-z0-9+/]{1707}=$/.test(b.pcm)||Buffer.from(b.pcm,'base64').length!==1280)return ws.close(1008,'Invalid audio');
        const now=Date.now();
        if(!c.audioWindow||now-c.audioWindow>=1000){c.audioWindow=now;c.audioCount=0;}
        if(++c.audioCount<=50&&c.tvAudio&&c.tvWs&&c.tvWs.bufferedAmount<30000){
          sendSocket(c.tvWs,{type:'audio',pcm:b.pcm});
        }
        return;
      }
      ws.close(1008,'Invalid message');
    });
  });

  const callCleanup=setInterval(activeCall,3000);callCleanup.unref?.();
  function callInfo(c){return c?{id:c.id,status:c.status,expires:c.expires}:{status:'ended'};}

  function security(res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' wss://galaxy-chatroulette.de wss://www.galaxy-chatroulette.de wss://mini-chatroulette.onrender.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  }
  function json(res,status,body) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));}
  function session(req) {
    const m=(req.headers.cookie||'').match(/(?:^|;\s*)arton_tv_session=([a-f0-9]{64})(?:;|$)/);
    if(!m) return null;
    const token=m[1], until=sessions.get(token);
    if(!until||until<Date.now()){sessions.delete(token);return null;}
    return token;
  }
  function cookie(res,token,maxAge) {
    res.setHeader('Set-Cookie','arton_tv_session='+token+'; HttpOnly; SameSite=Strict; Path=/tv-push/; Max-Age='+maxAge+'; Secure');
  }
  function login(res) {
    const now=Date.now();
    for(const [t,e] of sessions){if(e<now)sessions.delete(t);}
    while(sessions.size>=50)sessions.delete(sessions.keys().next().value);
    const token=crypto.randomBytes(32).toString('hex');sessions.set(token,now+ttl);cookie(res,token,ttl/1000);
  }
  function limit(list,n,period){const now=Date.now();while(list.length&&list[0]<=now-period)list.shift();if(list.length>=n)return true;list.push(now);return false;}
  async function body(req,max=4096) {
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error('format');
    let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>max)throw Error('size');chunks.push(chunk);}
    const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!b||typeof b!=='object'||Array.isArray(b))throw Error('format');return b;
  }
  function allowedPost(req) {
    if(req.headers['x-arton-request']!=='1')return false;
    const origin=req.headers.origin;
    if(origin) {const expected='https://'+req.headers.host; if(origin!==expected)return false;}
    return true;
  }
  const handler=async(req,res)=>{
    security(res);
    try {
      if(req.method==='GET' && (req.originalUrl||'').split('?')[0].toLowerCase()==='/tv-push'){res.writeHead(308,{Location:'/tv-push/'});return res.end();}
      const url=new URL(req.url,'http://localhost'), route=url.pathname;
      if(req.method==='GET'&&route==='/health')return json(res,200,{ok:true});
      if(req.method==='GET'&&fileMap[route]){
        if(route==='/galaxy-tv.html')res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' wss://galaxy-chatroulette.de wss://www.galaxy-chatroulette.de wss://mini-chatroulette.onrender.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        const [file,type]=fileMap[route];res.writeHead(200,{'Content-Type':type});res.end(fs.readFileSync(path.join(__dirname,'public',file)));return;
      }
      if(req.method==='GET'&&route==='/api/state'){
        const authenticated=Boolean(session(req));
        return json(res,200,{configured:!!config,canSetup:false,authenticated,lan:false,publicMode:true,...(authenticated?{history}: {})});
      }
      if(route==='/api/video/tv'){
        res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
        if(req.method!=='POST')return json(res,405,{ok:false});
        let b;try{b=await body(req);}catch{return json(res,400,{ok:false});}
        const c=activeCall();
        if(!c||typeof b.token!=='string'||b.token!==c.token)return json(res,404,{status:'ended'});
        if(!['accept','poll','end'].includes(b.action))return json(res,400,{ok:false});
        c.tvAt=Date.now();
        if(b.action==='end'){clearCall();return json(res,200,{status:'ended'});}
        if(b.action==='accept')c.status='accepted';
        return json(res,200,{...callInfo(c),...(c.status==='accepted'&&!b.stream?{frame:c.frame,seq:c.seq}: {})});
      }
      if(route==='/api/ack'){
        res.setHeader('Access-Control-Allow-Origin','*');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
        if(req.method!=='POST')return json(res,405,{ok:false});
        let ack;try{ack=await body(req);}catch{return json(res,400,{ok:false});}
        if(typeof ack.token!=='string'||! /^[a-f0-9]{64}$/.test(ack.token))return json(res,404,{ok:false});
        const entry=receipts.get(ack.token);
        if(!entry||!history.includes(entry))return json(res,404,{ok:false});
        if(!entry.readAt)entry.readAt=new Date().toISOString();
        return json(res,200,{ok:true});
      }
      // Private installed-TV transport; never opens the public community origin policy.
      if(route==='/api/native-tv/login'||route==='/api/native-tv/logout'){
        if(!tvDeviceOrigin(req))return json(res,403,{error:'Origin abgelehnt.'});
        res.setHeader('Access-Control-Allow-Origin',req.headers.origin==='file://'?'file://':'null');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type, X-Arton-Request');
        if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
        if(req.method!=='POST'||req.headers['x-arton-request']!=='1')return json(res,403,{error:'Anfrage abgelehnt.'});
        let b;try{b=await body(req);}catch{return json(res,400,{error:'Ungültige Anfrage.'});}
        if(route.endsWith('/logout')){
          const entry=typeof b.token==='string'?nativeSessions.get(b.token):null;
          if(entry&&(entry.deviceLogin||nativeOrigin(req)))revokeNative(entry);
          return json(res,200,{ok:true});
        }
        if(!config)return json(res,409,{error:'TV-Zugang nicht eingerichtet.'});
        const deviceLogin=typeof b.deviceKey==='string';
        if(deviceLogin){
          // Private per-install credential: only its SHA-256 digest is stored here.
          const expected=Buffer.from('789ba69b9d87eb8c7a0d7c44c0f8d4596963283ea5ddcc8f450c594257dbef79','hex');
          if(!/^[a-f0-9]{64}$/.test(b.deviceKey)||!crypto.timingSafeEqual(expected,crypto.createHash('sha256').update(b.deviceKey).digest()))return json(res,401,{error:'TV-Zugang ungültig.'});
        }else{
          if(!nativeOrigin(req))return json(res,403,{error:'Origin abgelehnt.'});
          if(limit(loginAttempts,10,60000))return json(res,429,{error:'Bitte eine Minute warten.'});
          if(typeof b.password!=='string'||b.password.length>128||!crypto.timingSafeEqual(config.hash,crypto.scryptSync(b.password,config.salt,32)))return json(res,401,{error:'Passwort falsch.'});
        }
        for(const entry of nativeSessions.values())if(entry.expires<=Date.now()||(deviceLogin&&entry.deviceLogin))revokeNative(entry);
        if(nativeSessions.size>=30)return json(res,429,{error:'Zu viele TV-Sitzungen.'});
        const token=crypto.randomBytes(32).toString('hex');
        const entry={token,expires:Date.now()+ttl,ws:null,deviceLogin};
        nativeSessions.set(token,entry);
        entry.timer=setTimeout(()=>revokeNative(entry),ttl);entry.timer.unref?.();
        return json(res,200,{ok:true,token});
      }
      if(req.method!=='POST'||!route.startsWith('/api/'))return json(res,404,{error:'Nicht gefunden.'});
      if(!allowedPost(req))return json(res,403,{error:'Anfrage abgelehnt.'});
      let b;try{b=await body(req,route==='/api/video/frame'?90000:4096);}catch{return json(res,400,{error:'Ungueltige Anfrage.'});}
      if(route==='/api/setup')return json(res,403,{error:'Einrichtung nur in Render.'});
      if(route==='/api/login'){
        if(!config)return json(res,409,{error:'Bitte zuerst den Server einrichten.'});
        if(limit(loginAttempts,10,60000))return json(res,429,{error:'Zu viele Anmeldungen. Warte eine Minute.'});
        if(typeof b.password!=='string'||b.password.length>128||!crypto.timingSafeEqual(config.hash,crypto.scryptSync(b.password,config.salt,32)))return json(res,401,{error:'Passwort falsch.'});
        login(res);return json(res,200,{ok:true});
      }
      if(!session(req))return json(res,401,{error:'Bitte anmelden.'});
      if(route==='/api/logout'){if(call&&call.owner===session(req))clearCall();sessions.delete(session(req));cookie(res,'',0);return json(res,200,{ok:true});}
      if(route==='/api/video/start'){
        if(activeCall())return json(res,409,{error:'Ein Videoanruf läuft bereits.'});
        if(limit(sendAttempts,10,60000))return json(res,429,{error:'Bitte kurz warten.'});
        const t=Date.now(),c={id:crypto.randomUUID(),token:crypto.randomBytes(32).toString('hex'),owner:session(req),status:'ringing',phoneAt:t,tvAt:t,expires:t+180000,frame:null,seq:0,lastFrame:0};
        call=c;
        try{
          const resp=await transport(endpoint(config.id),{method:'POST',redirect:'error',headers:{appID:'ArtonPsh01',appSecret:config.key,'Content-Type':'application/json'},body:JSON.stringify({regID:config.id,requestID:crypto.randomUUID(),message:'action=LAUNCH',appData:JSON.stringify({type:'arton-video-v1',token:c.token})}),signal:AbortSignal.timeout(10000)});
          if(!resp.ok||Number((await resp.json()).results?.[0]?.statusCode)!==1000)throw Error('Samsung');
          if(call!==c)return json(res,409,{error:'Anruf beendet.'});c.phoneAt=Date.now();
          return json(res,200,callInfo(c));
        }catch(e){if(call===c)clearCall();return json(res,502,{error:'TV-Startanfrage fehlgeschlagen.'});}
      }
      if(route.startsWith('/api/video/')){
        const c=activeCall();
        if(!c||c.owner!==session(req)||b.id!==c.id)return json(res,200,{status:'ended'});
        if(route==='/api/video/end'){clearCall();return json(res,200,{status:'ended'});}
        if(route==='/api/video/state'){c.phoneAt=Date.now();return json(res,200,callInfo(c));}
        if(route==='/api/video/frame'){
          if(c.status!=='accepted')return json(res,409,{error:'TV noch nicht angenommen.'});
          if(!validFrame(b.frame))return json(res,400,{error:'Ungültiges JPEG.'});
          if(Date.now()-c.lastFrame>=190)publish(c,b.frame);
          return json(res,200,callInfo(c));
        }
      }
      if(route==='/api/send'){
        const message=typeof b.message==='string'?b.message.trim():'';
        if(!message||Buffer.byteLength(message,'utf8')>127||/[\r\n&=]/.test(message))return json(res,400,{error:'1 bis 127 UTF-8-Bytes, ohne Zeilenumbruch, & oder =.'});
        const mode=b.mode===undefined?'alert':b.mode;
        if(mode!=='alert'&&mode!=='launch')return json(res,400,{error:'Unbekannter Versandmodus.'});
        if(limit(sendAttempts,10,60000))return json(res,429,{error:'Zu viele Nachrichten. Warte eine Minute.'});
        let code=null,accepted=false,detail='Keine eindeutige Serverantwort. Nicht automatisch erneut senden.';
        const id=crypto.randomUUID(),token=mode==='launch'?crypto.randomBytes(32).toString('hex'):null;
        const entry={message,mode,time:new Date().toISOString(),accepted:false,code:null,detail,readAt:null};
        history.unshift(entry);history.splice(20);
        for(const [key,value] of receipts)if(!history.includes(value))receipts.delete(key);
        if(token)receipts.set(token,entry);
        try {
          const resp=await transport(endpoint(config.id),{method:'POST',redirect:'error',headers:{appID:'ArtonPsh01',appSecret:config.key,'Content-Type':'application/json'},body:JSON.stringify({regID:config.id,requestID:crypto.randomUUID(),...(mode==='launch'?{message:'action=LAUNCH',appData:JSON.stringify({type:'arton-important-v1',id,text:message,ackToken:token})}:{message:'action=ALERT&alertMessage='+message})}),signal:AbortSignal.timeout(25000)});
          if(!resp.ok){detail='Samsung HTTP '+resp.status;}
          else{
            const data=await resp.json(),item=data.results?.[0];
            if(item && Number.isInteger(Number(item.statusCode))){code=Number(item.statusCode);accepted=code===1000;detail=accepted?(mode==='launch'?'Startanfrage von Samsung angenommen. Bitte prüfen, ob sich die TV-App öffnet.':'Von Samsung angenommen. Empfang am TV pruefen.'):'Samsung Status '+code;}
          }
        }catch{/* No credentials or raw response logs. */}
        Object.assign(entry,{accepted,code,detail});
        return json(res,accepted?200:502,{accepted,code,detail,history});
      }
      return json(res,404,{error:'Nicht gefunden.'});
    }catch{if(!res.headersSent)json(res,500,{error:'Interner Fehler.'});else res.end();}
  };
  function nativeOrigin(req){return !req.headers.origin||req.headers.origin==='null';}
  // Tizen WGT applications on some WebKit versions send the literal file:// origin.
  function tvDeviceOrigin(req){return nativeOrigin(req)||req.headers.origin==='file://';}
  function revokeNative(entry){
    nativeSessions.delete(entry.token);clearTimeout(entry.timer);
    if(entry.ws)try{entry.ws.close(1008,'TV session ended');}catch{}
  }
  handler.nativeTVAuth=req=>{
    if(!tvDeviceOrigin(req))return null;
    const match=/^galaxy-tv\.([a-f0-9]{64})$/.exec(req.headers['sec-websocket-protocol']||'');
    const entry=match&&nativeSessions.get(match[1]);
    return entry&&entry.expires>Date.now()&&(entry.deviceLogin||nativeOrigin(req))?entry:null;
  };
  handler.bindNativeTVSession=(entry,ws)=>{
    if(entry.ws)try{entry.ws.close(1008,'TV reconnected');}catch{}
    entry.ws=ws;
    ws.once('close',()=>{if(entry.ws===ws)entry.ws=null;});
  };
  handler.handleVideoUpgrade=(req,socket,head)=>{
    if(!videoWss||!activeCall()||videoWss.clients.size>=6){socket.destroy();return;}
    videoWss.handleUpgrade(req,socket,head,ws=>videoWss.emit('connection',ws,req));
  };
  return handler;
}
module.exports={createHandler,endpoint};



