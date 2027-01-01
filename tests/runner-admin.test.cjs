const {test}=require("node:test");
const assert=require("node:assert/strict");
const attach=require("../runner-admin");
const player="a".repeat(64), requestId="12345678-1234-4234-8234-123456789abc";
const valid={action:"adjust",player,mode:"add",amount:10,expectedBalance:0,requestId,reason:"Test award"};
test("adjustment validation rejects forged, negative, fractional or excessive amounts",()=>{
 assert.equal(attach.parse(valid).data.amount,10);
 for(const bad of [{player:"x"},{amount:-1},{amount:1.5},{amount:1000001},{expectedBalance:-1},{reason:" "},{mode:"claim"},{requestId:"bad"},{amount:0}])assert.equal(attach.parse({...valid,...bad}),null);
 assert.ok(attach.parse({...valid,mode:"set",amount:0}));
 assert.equal(attach.parse({action:"claim",player}),null);
});
test("list and history filters are bounded",()=>{
 assert.deepEqual(attach.parse({action:"list",q:"ABCDE",offset:50}),{action:"list",data:{q:"abcde",offset:50}});
 assert.equal(attach.parse({action:"list",q:"%"}),null);
 assert.equal(attach.parse({action:"list",offset:100001}),null);
 assert.ok(attach.parse({action:"history",player}));
});
test("route has administrator middleware and same-origin guard; only normalized data forwarded",async()=>{
 let handler,forwarded=0;
 const guard=()=>{};
 attach({post(path,auth,callback){assert.equal(path,"/admin/runner-wallet");assert.equal(auth,guard);handler=callback}},{requireAdmin:guard,url:"https://wallet.test",apikey:"public",token:"server-secret",fetcher:async(url,opts)=>{forwarded++;assert.equal(opts.headers["x-galaxy-stats-token"],"server-secret");assert.deepEqual(JSON.parse(opts.body),attach.parse(valid));return {ok:true,json:async()=>({ok:true,balance:10})}}});
 const response=()=>({code:200,body:null,set(){},status(code){this.code=code;return this},json(body){this.body=body;return this}});
 const req=(origin,body=valid)=>({headers:{origin,host:"galaxy.test"},get:()=>undefined,body});
 let r=response();await handler(req("https://evil.test"),r);assert.equal(r.code,403);assert.equal(forwarded,0);
 r=response();await handler(req("https://galaxy.test",{...valid,amount:-10}),r);assert.equal(r.code,400);assert.equal(forwarded,0);
 r=response();await handler(req("https://galaxy.test",{...valid,token:"ignore"}),r);assert.equal(r.body.balance,10);assert.equal(forwarded,1);
});
