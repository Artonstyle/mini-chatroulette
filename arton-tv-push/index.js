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
function createHandler({env=process.env,transport=global.fetch}={}) {
  const config=makeConfig(env.TV_REG_ID,env.TIZEN_APP_KEY,env.PUSH_PASSWORD);
  const sessions=new Map(), history=[], loginAttempts=[], sendAttempts=[], receipts=new Map();
  const fileMap={'/':['index.html','text/html; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/app.js':['app.js','application/javascript; charset=utf-8'],'/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],'/icon.png':['icon.png','image/png']};
  const ttl=12*60*60*1000;
  function security(res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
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
  async function body(req) {
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error('format');
    let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>4096)throw Error('size');chunks.push(chunk);}
    const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!b||typeof b!=='object'||Array.isArray(b))throw Error('format');return b;
  }
  function allowedPost(req) {
    if(req.headers['x-arton-request']!=='1')return false;
    const origin=req.headers.origin;
    if(origin) {const expected='https://'+req.headers.host; if(origin!==expected)return false;}
    return true;
  }
  return async(req,res)=>{
    security(res);
    try {
      if(req.method==='GET' && (req.originalUrl||'').split('?')[0].toLowerCase()==='/tv-push'){res.writeHead(308,{Location:'/tv-push/'});return res.end();}
      const url=new URL(req.url,'http://localhost'), route=url.pathname;
      if(req.method==='GET'&&route==='/health')return json(res,200,{ok:true});
      if(req.method==='GET'&&fileMap[route]){
        const [file,type]=fileMap[route];res.writeHead(200,{'Content-Type':type});res.end(fs.readFileSync(path.join(__dirname,'public',file)));return;
      }
      if(req.method==='GET'&&route==='/api/state'){
        const authenticated=Boolean(session(req));
        return json(res,200,{configured:!!config,canSetup:false,authenticated,lan:false,publicMode:true,...(authenticated?{history}: {})});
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
      if(req.method!=='POST'||!route.startsWith('/api/'))return json(res,404,{error:'Nicht gefunden.'});
      if(!allowedPost(req))return json(res,403,{error:'Anfrage abgelehnt.'});
      let b;try{b=await body(req);}catch{return json(res,400,{error:'Ungueltige Anfrage.'});}
      if(route==='/api/setup')return json(res,403,{error:'Einrichtung nur in Render.'});
      if(route==='/api/login'){
        if(!config)return json(res,409,{error:'Bitte zuerst den Server einrichten.'});
        if(limit(loginAttempts,10,60000))return json(res,429,{error:'Zu viele Anmeldungen. Warte eine Minute.'});
        if(typeof b.password!=='string'||b.password.length>128||!crypto.timingSafeEqual(config.hash,crypto.scryptSync(b.password,config.salt,32)))return json(res,401,{error:'Passwort falsch.'});
        login(res);return json(res,200,{ok:true});
      }
      if(!session(req))return json(res,401,{error:'Bitte anmelden.'});
      if(route==='/api/logout'){sessions.delete(session(req));cookie(res,'',0);return json(res,200,{ok:true});}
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
}
module.exports={createHandler,endpoint};
