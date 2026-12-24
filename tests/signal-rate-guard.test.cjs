const test=require("node:test");
const assert=require("node:assert/strict");
const {createRateGuard}=require("../signal-rate-guard");
test("ICE bursts fit; sustained abuse closes connection",()=>{
 let t=0;const guard=createRateGuard(()=>t);
 for(let i=0;i<120;i++)assert.equal(guard("candidate"),"allow");
 assert.equal(guard("candidate"),"warn");
 for(let i=0;i<18;i++)assert.equal(guard("candidate"),"ignore");
 assert.equal(guard("candidate"),"close");
});
test("start and report have independent refill limits",()=>{
 let t=0;const guard=createRateGuard(()=>t);
 for(let i=0;i<6;i++)assert.equal(guard("start"),"allow");
 assert.equal(guard("start"),"warn");
 for(let i=0;i<5;i++)assert.equal(guard("report"),"allow");
 assert.equal(guard("report"),"ignore");
 t=12000;assert.equal(guard("report"),"allow");assert.equal(guard("start"),"allow");
});
test("normal signaling and stop remain possible after start limit",()=>{
 const g=createRateGuard(()=>0);
 for(let i=0;i<6;i++)g("start");
 assert.equal(g("start"),"warn");
 assert.equal(g("stop"),"allow");
 assert.equal(g("answer"),"allow");
});
