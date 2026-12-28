const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {createHandler}=require('./index');
for(const configured of [false,true])test('Mounted TV push: '+(configured?'configured':'locked'),async()=>{
  const id='03'+'a'.repeat(80),key='mock-key',password='mock-password-12345';
  const env=configured?{TV_REG_ID:id,TIZEN_APP_KEY:key,PUSH_PASSWORD:password}:{};
  let calls=0;const payloads=[];
  const handler=createHandler({env,transport:async(url,options)=>{
    calls++;payloads.push(JSON.parse(options.body));assert.equal(url,'https://euwest.push.samsungosp.com:8090/spp/pns/api/push');
    assert.equal(options.headers.appSecret,key);
    assert.equal(JSON.parse(options.body).regID,id);
    return {ok:true,json:async()=>({results:[{statusCode:1000}]})};
  }});
  const server=http.createServer((req,res)=>{
    if(/^\/tv-push(?:\/|\?|$)/.test(req.url)){
      req.originalUrl=req.url;req.url=req.url.slice('/tv-push'.length)||'/';handler(req,res);
    }else res.end('Existing app');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const root='http://127.0.0.1:'+server.address().port,base=root+'/tv-push',origin=root.replace('http:','https:');
  const post=(route,b,cookie='',o=origin)=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Arton-Request':'1',Origin:o,Cookie:cookie},body:JSON.stringify(b)});
  try{
    assert.equal(await (await fetch(root)).text(),'Existing app');
    assert.equal((await fetch(base,{redirect:'manual'})).headers.get('location'),'/tv-push/');
    const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(page.headers.get('x-robots-tag'),/noindex/);assert.match(await page.text(),/\.\/app\.js/);
    for(const f of ['app.js','style.css','manifest.webmanifest','icon.png'])assert.equal((await fetch(base+'/'+f)).status,200);
    const state=await (await fetch(base+'/api/state')).json();assert.equal(state.configured,configured);assert.equal(state.canSetup,false);assert.equal(state.authenticated,false);
    assert.equal((await post('setup',{id,key,password})).status,403);
    assert.equal((await post('send',{message:'Test'})).status,401);
    assert.equal((await post('login',{password},'','https://foreign.invalid')).status,403);
    const login=await post('login',{password});
    if(!configured){assert.equal(login.status,409);assert.equal(calls,0);return;}
    assert.equal(login.status,200);
    const set=login.headers.get('set-cookie');assert.match(set,/Path=\/tv-push\/; Max-Age=43200; Secure/);
    const cookie=set.split(';')[0];
    const sent=await post('send',{message:'Test'},cookie);assert.equal(sent.status,200);
    const result=await sent.json();assert.equal(result.code,1000);assert.equal(calls,1);assert.ok(!JSON.stringify(result).includes(key));
    assert.equal(payloads[0].message,'action=ALERT&alertMessage=Test');assert.equal(payloads[0].appData,undefined);
    assert.equal((await post('send',{message:'Test',mode:'invalid'},cookie)).status,400);assert.equal(calls,1);
    const launch=await post('send',{message:'Wichtige Testnachricht',mode:'launch'},cookie);assert.equal(launch.status,200);assert.equal(payloads[1].message,'action=LAUNCH');const urgent=JSON.parse(payloads[1].appData);assert.equal(urgent.type,'arton-important-v1');assert.equal(urgent.text,'Wichtige Testnachricht');assert.match(urgent.id,/^[a-f0-9-]{36}$/);
    assert.match(urgent.ackToken,/^[a-f0-9]{64}$/);
    const launchResult=await launch.json();assert.equal(launchResult.history[0].readAt,null);assert.ok(!JSON.stringify(launchResult).includes(urgent.ackToken));
    const ack=token=>fetch(base+'/api/ack',{method:'POST',headers:{'Content-Type':'application/json',Origin:'null'},body:JSON.stringify({token})});
    assert.equal((await ack('0'.repeat(64))).status,404);
    const confirmed=await ack(urgent.ackToken);assert.equal(confirmed.status,200);assert.equal(confirmed.headers.get('access-control-allow-origin'),'*');
    const read=await (await fetch(base+'/api/state',{headers:{Cookie:cookie}})).json();assert.ok(read.history[0].readAt);const first=read.history[0].readAt;
    assert.equal((await ack(urgent.ackToken)).status,200);
    assert.equal((await (await fetch(base+'/api/state',{headers:{Cookie:cookie}})).json()).history[0].readAt,first);
assert.equal(launchResult.history[0].mode,'launch');
    const callResponse=await post('video/start',{},cookie);assert.equal(callResponse.status,200);const call=await callResponse.json();assert.equal(call.status,'ringing');const video=JSON.parse(payloads[payloads.length-1].appData);assert.equal(video.type,'arton-video-v1');assert.ok(!JSON.stringify(call).includes(video.token));
    const tv=(action,token=video.token)=>fetch(base+'/api/video/tv',{method:'POST',headers:{'Content-Type':'application/json',Origin:'null'},body:JSON.stringify({token,action})});
    assert.equal((await tv('poll','0'.repeat(64))).status,404);
    assert.equal((await post('video/frame',{id:call.id,frame:'/9j/AAAA'},cookie)).status,409);
    assert.equal((await tv('accept')).status,200);
    assert.equal((await post('video/frame',{id:call.id,frame:'/9j/AAAA'},cookie)).status,200);
    const live=await (await tv('poll')).json();assert.equal(live.frame,'/9j/AAAA');assert.equal(live.seq,1);
    assert.equal((await tv('end')).status,200);
    assert.equal((await (await post('video/state',{id:call.id},cookie)).json()).status,'ended');
    assert.equal((await post('logout',{},cookie)).status,200);
    assert.equal((await post('send',{message:'Test'},cookie)).status,401);
  }finally{await new Promise(r=>server.close(r));}
});
