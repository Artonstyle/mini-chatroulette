const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("fs"),path=require("path");
const G=require("../public/runner-engine.js");
test("TV rendering uses deterministic engine state without mutating it",async()=>{
 globalThis.GalaxyRunnerEngine=G;globalThis.devicePixelRatio=1;
 const dimensions={stride:[1247,1261],atlas:[1254,1254]};
 globalThis.Image=class{set src(s){const dim=dimensions[s.includes("stride")?"stride":s.includes("atlas")?"atlas":""]||[1536,1024];this.width=dim[0];this.height=dim[1];queueMicrotask(()=>this.onload())}};
 const createGradient=()=>({addColorStop(){}});let drawCalls=0;
 const c=new Proxy({drawImage(){drawCalls++},createLinearGradient:createGradient,createRadialGradient:createGradient},{get:(t,k)=>t[k]??(()=>{})});
 const canvas={width:0,height:0,getContext:()=>c,getBoundingClientRect:()=>({width:390,height:844})};
 const file=fs.readFileSync(path.join(__dirname,"../public/runner-tv-renderer.js"),"utf8");
 const m=await import("data:text/javascript;base64,"+Buffer.from(file).toString("base64"));
 const r=await m.makeRenderer(canvas);r.resize();
 const run=G.createRun(G.seededRandom(42));run.step(G.STEP);const snapshot=JSON.stringify(run);
 for(const world of m.worlds)for(const char of m.characters){assert.equal(r.paint(run,world.id,char.id),world.name);r.preview(canvas,char.id,7)}
 assert.equal(JSON.stringify(run),snapshot);assert.ok(drawCalls>=36);assert.equal(canvas.width,390);
});
