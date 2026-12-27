(function(root){
"use strict";
const STEP=1/60;
function seededRandom(seed){let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)|0;return (n>>>0)/4294967296}}
const LANE=1.12, FAR=75, laneScale=2.0, Z=1.4, POWER={magnet:{name:"Magnetfeld",duration:10,color:"#f5a8ff"},shield:{name:"Energieschild",duration:12,color:"#79f9d1"}};
const crystalY=(s,i)=>.90+Math.sin(s.elapsed*4+i.z)*.10;
const crystalContact=(s,x,y,z)=>Math.abs(x-s.x*laneScale)<.43&&Math.abs(z)<.30&&y>=s.jump*.95-.08&&y<=s.jump*.95+(s.slide>0?.72:1.75);
const runPose=phase=>{const step=Math.floor(phase*8)%8;const slot=step%4,index=[0,2,1,3][slot],flip=slot!==0;return {index,mirror:flip!==(step>=4)}};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const choose=(arr,rng)=>arr[Math.min(arr.length-1,Math.floor(rng()*arr.length))];
function createRun(rng=Math.random){
  const s={rng, lane:1,x:0,jump:0,jumpVelocity:0,slide:0,distance:0,crystals:0,score:0,speed:14,items:[],spawnIn:0,rows:0,power:{magnet:0,shield:0},pickups:[],stride:0,elapsed:0,dead:false,hitFlash:0};
  function spawn(z){const safe=Math.floor(rng()*3),others=[0,1,2].filter(l=>l!==safe),count=s.rows>7&&rng()<.34?2:1,blocked=count===2?others:[choose(others,rng)];
    for(const lane of blocked)s.items.push({kind:choose(["block","jump","slide"],rng),lane,z});
    // Every obstacle row leaves at least one unobstructed route; crystals guide that route.
    for(let i=0;i<4;i++)s.items.push({kind:"crystal",lane:safe,z:z+3.1+i*3.1});
    if(s.rows>2&&s.rows%5===0)s.items.push({kind:choose(["magnet","shield"],rng),lane:safe,z:z-3.1});
    s.rows++;
  }
  spawn(24);spawn(48);s.spawnIn=25;
  s.action=function(a){
    if(s.dead)return;
    if(a==="left")s.lane=Math.max(0,s.lane-1);
    else if(a==="right")s.lane=Math.min(2,s.lane+1);
    else if(a==="jump"&&s.jump===0){s.slide=0;s.jumpVelocity=7.6;s.jump=.001}
    else if(a==="slide"){if(s.jump>0)s.jumpVelocity=-10;else s.slide=.83}
  };
  s.step=function(dt){
    if(s.dead||!Number.isFinite(dt)||dt<=0)return;
    dt=Math.min(.05,dt);s.elapsed+=dt;s.speed=Math.min(28,14+s.distance*.006);
    const move=s.speed*dt;s.distance+=move;s.spawnIn-=move;
    if(s.spawnIn<=0){spawn(FAR);s.spawnIn+=Math.max(20,s.speed*1.22)}
    s.x+=( (s.lane-1)*LANE-s.x)*Math.min(1,dt*14);
    if(s.jump>0){s.jump+=s.jumpVelocity*dt;s.jumpVelocity-=20*dt;if(s.jump<=0){s.jump=0;s.jumpVelocity=0}}
    s.slide=Math.max(0,s.slide-dt);if(s.jump===0&&s.slide===0)s.stride+=dt*(1.55+(s.speed-14)*.052);s.hitFlash=Math.max(0,s.hitFlash-dt);
    for(const k in s.power)s.power[k]=Math.max(0,s.power[k]-dt);
    s.pickups=s.pickups.filter(p=>s.elapsed-p.time<.46);
    function collect(item,x,y,z){item.used=true;s.crystals++;s.pickups.push({x,y,z,time:s.elapsed});}
    for(const item of s.items){
      const before=item.z;item.z-=move;
      if(item.used)continue;
      if(item.kind==="crystal"){
        const x=(item.lane-1)*LANE*laneScale,y=crystalY(s,item),z=-item.z*Z;
        if(!item.attract&&s.power.magnet>0&&item.z<5.5&&item.z>-.25){item.attract={x,y,z};}
        if(item.attract){
          const p=item.attract,tx=s.x*laneScale,ty=s.jump*.95+(s.slide>0?.45:1.0),tz=-.10;
          const distance=Math.hypot(tx-p.x,ty-p.y,tz-p.z),amount=Math.min(1,dt*22/Math.max(.0001,distance));
          p.x+=(tx-p.x)*amount;p.y+=(ty-p.y)*amount;p.z+=(tz-p.z)*amount;
          if(crystalContact(s,p.x,p.y,p.z))collect(item,p.x,p.y,p.z);
        }else if(before*Z>=.30&&item.z*Z<=.30&&crystalContact(s,x,y,-.29))collect(item,x,y,-.29);
        else if(item.z*Z<.30&&item.z*Z>-.30&&crystalContact(s,x,y,z))collect(item,x,y,z);
        continue;
      }
      const contactZ=item.kind==="block"?.95:0;
      if(before>contactZ&&item.z<=contactZ){
        const same=Math.abs(s.x-(item.lane-1)*LANE)<.55;
        if(POWER[item.kind]){if(same){s.power[item.kind]=POWER[item.kind].duration;item.used=true}continue}
        if(!same)continue;
        if(item.kind==="jump"&&s.jump>.58)continue;
        if(item.kind==="slide"&&s.slide>0&&s.jump<.28)continue;
        if(s.power.shield>0){s.power.shield=0;s.hitFlash=.4;item.used=true;continue}
        s.dead=true;break;
      }
    }
    s.items=s.items.filter(i=>(i.attract||i.z>-6)&&!i.used);s.score=Math.floor(s.distance*3)+s.crystals*25;
  };
  return s;
}

const engine={LANE,FAR,laneScale,Z,POWER,crystalY,crystalContact,runPose,clamp,choose,createRun,seededRandom,STEP};
if(typeof module==="object"&&module.exports)module.exports=engine;else root.GalaxyRunnerEngine=engine;
})(globalThis);
