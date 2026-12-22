const vm = require('node:vm');
const fs = require('node:fs');
const {EventEmitter}=require('node:events');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
function system(){
  let wss;
  class FakeWSS extends EventEmitter { constructor(){super(); this.clients=new Set();wss=this;} }
  const express=()=>({use(){},post(){},get(){}}); express.json=()=>{};express.static=()=>{};
  const ctx=vm.createContext({require(name){if(name==='express')return express;if(name==='ws')return {Server:FakeWSS,OPEN:1};if(name==='http')return {createServer:()=>({listen(){}})};return require(name)},console:{log(){},warn(){},error(){}},process:{env:{}},setTimeout,clearTimeout,setInterval,clearInterval,Buffer});
  vm.runInContext(fs.readFileSync('server.js','utf8'),ctx);
  let i=0;
  function user(){const u=new EventEmitter();u.readyState=1;u.messages=[];u.send=x=>u.messages.push(JSON.parse(x));u.close=()=>{u.readyState=3;wss.clients.delete(u);u.emit('close')};wss.clients.add(u);wss.emit('connection',u,{headers:{},socket:{remoteAddress:'10.0.0.'+(++i)}});u.msg=async(x)=>{for(const fn of u.listeners('message'))await fn(JSON.stringify(x));};u.last=t=>u.messages.filter(x=>x.type===t).at(-1);u.start=(gender)=>u.msg({type:'start',gender,search:gender==='male'?'female':'male',country:'all',historyV1:true});return u}
  return {user,ctx};
}
(async()=>{
  {
    const {user}=system();const a=user(),b=user(),c=user();
    await a.start('male');await b.start('female');
    const old=a.last('matched').matchId;
    await a.msg({type:'next'});await c.start('female');await a.start('male');
    assert.notEqual(a.last('matched').matchId,old);
    const entry=a.last('history').entries[0];assert(entry.available);
    await c.msg({type:'reconnect-request',id:entry.id});assert(!b.last('reconnect-invite'));
    await a.msg({type:'reconnect-request',id:entry.id});const invite=b.last('reconnect-invite');assert(invite);
    await c.msg({type:'reconnect-response',id:invite.id,accept:true});assert.equal(a.last('matched').partner.gender,'female');assert.equal(b.last('matched').matchId,old);
    await b.msg({type:'reconnect-response',id:invite.id,accept:true});
    const newId=a.last('matched').matchId;assert.equal(newId,b.last('matched').matchId);assert.notEqual(newId,old);assert(c.last('partner-left'));
    await a.msg({type:'offer',matchId:old,offer:'stale'});assert(!b.last('offer'));
    await a.msg({type:'offer',matchId:newId,offer:'fresh'});assert.equal(b.last('offer').offer,'fresh');
    await a.msg({type:'block'});
    await a.msg({type:'history-get'});assert(!a.last('history').entries.some(x=>x.id===entry.id));
    await b.msg({type:'history-get'});assert.equal(b.last('history').entries.length,0);
  }
  {
    const {user}=system();const a=user(),b=user();await a.start('male');await b.start('female');await a.msg({type:'next'});await a.start('male');
    const entry=a.last('history').entries[0];
    await a.msg({type:'reconnect-request',id:entry.id});const invite=b.last('reconnect-invite');
    await b.msg({type:'reconnect-response',id:invite.id,accept:false});assert.match(a.last('reconnect-result').message,/abgelehnt/);
    await a.msg({type:'reconnect-request',id:entry.id});assert.match(a.last('reconnect-result').message,/nicht verfügbar/);
  }
  {
    const {user}=system();const a=user(),b=user();await a.start('male');await b.start('female');await a.msg({type:'next'});await a.start('male');const entry=a.last('history').entries[0];
    await a.msg({type:'reconnect-request',id:entry.id});const invite=b.last('reconnect-invite');
    await b.msg({type:'stop'});assert.match(a.last('reconnect-result').message,/beendet/);
    await b.msg({type:'reconnect-response',id:invite.id,accept:true});assert.equal(a.messages.filter(x=>x.type==='matched').length,1);
    b.close();await a.msg({type:'history-get'});assert.equal(a.last('history').entries[0].available,false);
  }
  {
    const {user,ctx}=system();const a=user();await a.start('male');
    for(let i=0;i<12;i++){const b=user();await b.start('female');await a.msg({type:'next'});await a.start('male');}
    assert.equal(a.last('history').entries.length,10);
    vm.runInContext('for (const ws of historySessions.values()) for (const e of ws.recentPartners) e.at -= HISTORY_TTL + 1;',ctx);
    await a.msg({type:'history-get'});assert.equal(a.last('history').entries.length,0);
  }
  console.log('PASS: consent, forged IDs, rematch, stale signaling, block, decline, stop, offline, limit, expiry');
})().catch(err=>{console.error(err);process.exitCode=1;});
