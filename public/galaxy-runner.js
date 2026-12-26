"use strict";
(function(){
const LANE=1.12, FAR=75, POWER={magnet:{name:"Magnetfeld",duration:10,color:"#f5a8ff"},shield:{name:"Energieschild",duration:12,color:"#79f9d1"},jet:{name:"Ionen-Antrieb",duration:7,color:"#ffd576"}};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const choose=(arr,rng)=>arr[Math.min(arr.length-1,Math.floor(rng()*arr.length))];
function createRun(rng=Math.random){
  const s={rng, lane:1,x:0,jump:0,jumpVelocity:0,slide:0,distance:0,crystals:0,score:0,speed:14,items:[],spawnIn:0,rows:0,power:{magnet:0,shield:0,jet:0},elapsed:0,dead:false,hitFlash:0};
  function spawn(z){const safe=Math.floor(rng()*3),others=[0,1,2].filter(l=>l!==safe),count=s.rows>7&&rng()<.34?2:1,blocked=count===2?others:[choose(others,rng)];
    for(const lane of blocked)s.items.push({kind:choose(["block","jump","slide"],rng),lane,z});
    // Every obstacle row leaves at least one unobstructed route; crystals guide that route.
    for(let i=0;i<4;i++)s.items.push({kind:"crystal",lane:safe,z:z+3.1+i*3.1});
    if(s.rows>2&&s.rows%5===0)s.items.push({kind:choose(["magnet","shield","jet"],rng),lane:safe,z:z-3.1});
    s.rows++;
  }
  spawn(38);spawn(62);s.spawnIn=25;
  s.action=function(a){
    if(s.dead)return;
    if(a==="left")s.lane=Math.max(0,s.lane-1);
    else if(a==="right")s.lane=Math.min(2,s.lane+1);
    else if(a==="jump"&&s.jump===0&&!s.power.jet){s.slide=0;s.jumpVelocity=7.6;s.jump=.001}
    else if(a==="slide"&&!s.power.jet){if(s.jump>0)s.jumpVelocity=-10;else s.slide=.83}
  };
  s.step=function(dt){
    if(s.dead||!Number.isFinite(dt)||dt<=0)return;
    dt=Math.min(.05,dt);s.elapsed+=dt;s.speed=Math.min(28,14+s.distance*.006);
    const move=s.speed*dt;s.distance+=move;s.spawnIn-=move;
    if(s.spawnIn<=0){spawn(FAR);s.spawnIn+=Math.max(20,s.speed*1.22)}
    s.x+=( (s.lane-1)*LANE-s.x)*Math.min(1,dt*14);
    if(s.jump>0){s.jump+=s.jumpVelocity*dt;s.jumpVelocity-=20*dt;if(s.jump<=0){s.jump=0;s.jumpVelocity=0}}
    s.slide=Math.max(0,s.slide-dt);s.hitFlash=Math.max(0,s.hitFlash-dt);
    for(const k in s.power)s.power[k]=Math.max(0,s.power[k]-dt);
    for(const item of s.items){
      const before=item.z;item.z-=move;
      if(item.used)continue;
      if(item.kind==="crystal"&&s.power.magnet>0&&item.z<9&&item.z>-2){item.used=true;s.crystals++;continue}
      if(before>0&&item.z<=0){
        const same=Math.abs(s.x-(item.lane-1)*LANE)<.55, flying=s.power.jet>0;
        if(item.kind==="crystal"){if(same||flying){s.crystals++;item.used=true}continue}
        if(POWER[item.kind]){if(same||flying){s.power[item.kind]=POWER[item.kind].duration;item.used=true}continue}
        if(!same||flying)continue;
        if(item.kind==="jump"&&s.jump>.58)continue;
        if(item.kind==="slide"&&s.slide>0&&s.jump<.28)continue;
        if(s.power.shield>0){s.power.shield=0;s.hitFlash=.4;item.used=true;continue}
        s.dead=true;break;
      }
    }
    s.items=s.items.filter(i=>i.z>-6&&!i.used);s.score=Math.floor(s.distance*3)+s.crystals*25;
  };
  return s;
}
function normalizeScores(raw){return Array.isArray(raw)?raw.filter(x=>x&&Number.isSafeInteger(x.score)&&x.score>=0&&Number.isSafeInteger(x.crystals)&&x.crystals>=0).map(x=>({score:x.score,crystals:x.crystals})).sort((a,b)=>b.score-a.score).slice(0,8):[]}
if(typeof module!=="undefined"&&module.exports){module.exports={createRun,normalizeScores,LANE,POWER};return}
const $=id=>document.getElementById(id),canvas=$("world"),ctx=canvas.getContext("2d",{alpha:false});
if(!ctx){$("overlayTitle").textContent="Grafik nicht verfügbar";$("overlayText").textContent="Dieser Browser unterstützt das Spielfeld leider nicht.";$("play").disabled=true;return}
let w=0,h=0,f=0,horizon=0,dpr=1,run=createRun(),mode="ready",last=performance.now(),raf=0,dirty=true,scoreHistory=[];
const SCORE_KEY="galaxy-runner-local-v1",PILOT_KEY="galaxy-runner-pilot-v1";
const pilots={
 nova:{suit:["#a1f7ff","#3796b6","#246080","#a2faff"],dark:["#526caa","#293d70","#1b2c54","#6285bc"]},
 ion:{suit:["#ffe1a0","#e9983f","#9a4c24","#ffd88c"],dark:["#ffbf6a","#663b2b","#332132","#c98c55"]},
 nebula:{suit:["#edc9ff","#a774e4","#663da5","#e2a5ff"],dark:["#af92ff","#473477","#251d50","#bba4ff"]}
};
let pilot="nova";try{const id=localStorage.getItem(PILOT_KEY);if(Object.hasOwn(pilots,id))pilot=id}catch{}
function pickPilot(id){if(!Object.hasOwn(pilots,id))return;pilot=id;document.querySelectorAll("[data-pilot]").forEach(b=>{const active=b.dataset.pilot===id;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active))});try{localStorage.setItem(PILOT_KEY,id)}catch{}dirty=true}
document.querySelectorAll("[data-pilot]").forEach(b=>b.onclick=()=>pickPilot(b.dataset.pilot));pickPilot(pilot);
try{scoreHistory=normalizeScores(JSON.parse(localStorage.getItem(SCORE_KEY)||"[]"))}catch{}
const fmt=n=>n.toLocaleString("de-DE");
function setHud(){ $("score").textContent=fmt(run.score);$("crystals").textContent=fmt(run.crystals);$("best").textContent=fmt(Math.max(scoreHistory[0]?.score||0,run.score));const active=Object.entries(run.power).filter(([k,v])=>v>0);$("power").hidden=!active.length;if(active.length){$("powerName").textContent=active.map(([k])=>POWER[k].name).join(" · ");let [k,t]=active[0];$("powerFill").style.width=100*t/POWER[k].duration+"%";}}
function saveScore(){if(!run.score)return;scoreHistory=normalizeScores([...scoreHistory,{score:run.score,crystals:run.crystals}]);try{localStorage.setItem(SCORE_KEY,JSON.stringify(scoreHistory))}catch{}}
function openOverlay(next,title,copy,button){mode=next;$("overlay").hidden=false;$("overlayTitle").textContent=title;$("overlayText").textContent=copy;$("play").textContent=button;$("result").hidden=next!=="over";$("scores").hidden=true;$("leaderboard").hidden=false;$("how").hidden=false;$("play").hidden=false;$("pilotPicker").hidden=next==="paused";$("pause").disabled=true;if(next==="over"){$("endScore").textContent=fmt(run.score);$("endCrystals").textContent=fmt(run.crystals)}dirty=true;}
function begin(){if(mode!=="paused")run=createRun();mode="playing";$("overlay").hidden=true;$("pause").disabled=false;last=performance.now();setHud();dirty=true;}
function pause(){if(mode==="playing")openOverlay("paused","Pause","Bereit für die nächste Runde?","Weiterspielen")}
function end(){saveScore();setHud();openOverlay("over","Lauf beendet","Schaffst du einen neuen Rekord?","Noch einmal")}
$("play").onclick=begin;$("pause").onclick=pause;
$("leaderboard").onclick=()=>{$("scores").hidden=false;$("leaderboard").hidden=true;$("play").hidden=true;$("how").hidden=true;$("pilotPicker").hidden=true;const items=scoreHistory.map((x,i)=>{const li=document.createElement("li"),label=document.createElement("span"),score=document.createElement("strong");label.textContent=(i+1)+". · "+x.crystals+" Kristalle";score.textContent=fmt(x.score);li.append(label,score);return li});if(!items.length){const li=document.createElement("li");li.textContent="Noch keine Läufe abgeschlossen.";items.push(li)}$("scoreList").replaceChildren(...items)};
$("closeScores").onclick=()=>{$("scores").hidden=true;$("leaderboard").hidden=false;$("play").hidden=false;$("how").hidden=false;$("pilotPicker").hidden=mode==="paused"};
function action(a){if(mode==="playing"){run.action(a);dirty=true}}
document.querySelectorAll("[data-action]").forEach(b=>b.addEventListener("pointerdown",e=>{e.preventDefault();action(b.dataset.action)}));
document.querySelectorAll("[data-action]").forEach(b=>b.addEventListener("click",e=>{if(e.detail===0)action(b.dataset.action)}));
const keys={ArrowLeft:"left",a:"left",ArrowRight:"right",d:"right",ArrowUp:"jump",w:"jump"," ":"jump",ArrowDown:"slide",s:"slide"};
document.addEventListener("keydown",e=>{if(e.key==="Escape"||e.key.toLowerCase()==="p"){if(mode==="playing"){e.preventDefault();pause()}return}if(mode==="playing"&&keys[e.key]){e.preventDefault();if(!e.repeat)action(keys[e.key])}});
let touch=null;canvas.addEventListener("pointerdown",e=>{if(mode!=="playing")return;touch={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture?.(e.pointerId)});canvas.addEventListener("pointerup",e=>{if(!touch||touch.id!==e.pointerId)return;const dx=e.clientX-touch.x,dy=e.clientY-touch.y;touch=null;if(Math.max(Math.abs(dx),Math.abs(dy))<18)return;action(Math.abs(dx)>Math.abs(dy)?dx<0?"left":"right":dy<0?"jump":"slide")});canvas.addEventListener("pointercancel",()=>touch=null);
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause()});
if(window.parent!==window){$("back").onclick=e=>{e.preventDefault();pause();window.parent.postMessage({type:"galaxy-runner-close"},location.origin)}}
const resize=()=>{const r=canvas.getBoundingClientRect();w=Math.max(1,r.width);h=Math.max(1,r.height);dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);f=Math.min(h*.91,w*1.52);horizon=h*.30;dirty=true;};
if(window.ResizeObserver)new ResizeObserver(resize).observe(canvas);else window.addEventListener("resize",resize);resize();
function project(x,y,z){const factor=f/Math.max(.5,z+6.6);return [w*.5+x*factor,horizon+(3.05-y)*factor,factor]}
function poly(points,fill,stroke,width=1){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke()}}
function worldPoly(points,fill,stroke,width){poly(points.map(p=>project(...p)),fill,stroke,width)}
function stroke(points,color,width=1){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()}
function box(x,y,z,sx,sy,sz,palette){const a=x-sx/2,b=x+sx/2,c=z-sz/2,d=z+sz/2;if(d< -5.8)return;worldPoly([[a,y+sy,c],[b,y+sy,c],[b,y+sy,d],[a,y+sy,d]],palette[0],palette[3],.65);
 let side=x<0?b:a;worldPoly([[side,y,c],[side,y+sy,c],[side,y+sy,d],[side,y,d]],palette[2],palette[3],.65);
 worldPoly([[a,y,c],[b,y,c],[b,y+sy,c],[a,y+sy,c]],palette[1],palette[3],.65)}
const stars=Array.from({length:85},(_,i)=>({x:(Math.sin(i*37.42)*.5+.5),y:(Math.cos(i*21.31)*.5+.5),r:.4+(i%5)*.24}));
function sky(){let grad=ctx.createLinearGradient(0,0,0,h);grad.addColorStop(0,"#050719");grad.addColorStop(.32,"#151540");grad.addColorStop(.68,"#101a37");grad.addColorStop(1,"#040b1a");ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
 const glow=ctx.createRadialGradient(w*.52,horizon,0,w*.52,horizon,Math.max(w,h)*.45);glow.addColorStop(0,"#7550bd55");glow.addColorStop(1,"#7550bd00");ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
 for(let i=0;i<stars.length;i++){const a=stars[i];ctx.globalAlpha=.35+(i%4)*.16;ctx.fillStyle=i%6===0?"#9dfbff":"#c7c7ff";ctx.beginPath();ctx.arc(a.x*w,a.y*horizon*.95,a.r,0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1;
 const r=Math.min(w,h)*.098,px=w*.78,py=horizon*.48;const planet=ctx.createRadialGradient(px-r*.4,py-r*.3,r*.08,px,py,r);planet.addColorStop(0,"#bca6f5");planet.addColorStop(.57,"#64578b");planet.addColorStop(1,"#141933");ctx.fillStyle=planet;ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);ctx.fill();ctx.save();ctx.translate(px,py);ctx.rotate(-.27);ctx.strokeStyle="#b18af18c";ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(0,0,r*1.65,r*.31,0,0,Math.PI*2);ctx.stroke();ctx.restore();
 // Distant orbital skyline, distinct from real city buildings.
 for(let i=0;i<22;i++){let x=i*w/21,hh=horizon*(.08+((i*13)%11)/50);ctx.fillStyle=i%2?"#0b102b":"#101631";ctx.fillRect(x-w*.018,horizon-hh,w*.045,hh);if(i%3===0){ctx.fillStyle="#32c5dc66";ctx.fillRect(x,horizon-hh*.8,1,hh*.55)}}
}
function track(){
 const near=-5,far=FAR;worldPoly([[-2.04,0,near],[2.04,0,near],[2.04,0,far],[-2.04,0,far]],"#111c37");
 // moving floor panels and rail highlights, from far to near.
 const phase=run.distance%4;
 for(let z=72-phase;z>-5;z-=4){const a=Math.max(-5,z-3.7);for(let lane=0;lane<3;lane++){let x=(lane-1)*LANE;worldPoly([[x-.51,0,a],[x+.51,0,a],[x+.51,0,z],[x-.51,0,z]],lane===1?"#142a43":"#142139","#273557",.6)}}
 for(const x of [-1.76,-.56,.56,1.76]){const color=Math.abs(x)>1?"#57eff9":"#64daf48c";stroke([project(x,.02,near),project(x,.02,far)],color,Math.abs(x)>1?1.8:1)}
 for(let i=0;i<14;i++){const z=70-i*5-(run.distance%5);if(z<-4.8)continue;for(const side of [-1,1]){const x=side*2.35;box(x,0,z,.20,.75,.19,["#3b5f87","#142b46","#243b65","#62ced8"]);box(x,.74,z,.25,.07,.27,["#84f6ff","#8ff8ff","#348cae",null])}}
 // towers beside the track create parallax and depth.
 for(let i=0;i<9;i++){let z=69-i*8-(run.distance%8);if(z<-5)continue;for(const side of [-1,1]){let height=1.65+((i*7+(side+1)*3)%9)*.39;let x=side*(3.25+(i%3)*.51);box(x,0,z,.83,height,1.25,["#24375c","#101a35","#1b2849","#334d74"]);box(x,height-.07,z,.87,.065,1.27,["#78ecfc","#625be0","#44d8e5",null]);if(i%2===0)box(x,height*.45,z-.64,.65,.045,.02,["#ad84ff","#9c8bff","#9474ec",null])}}
}
function itemDraw(item){
 const x=(item.lane-1)*LANE,z=item.z;
 if(z< -4.7||z>FAR+15)return;
 if(item.kind==="crystal"||POWER[item.kind]){const isCrystal=item.kind==="crystal",color=isCrystal?"#58ffe1":POWER[item.kind].color;
 let y=.52+Math.sin(run.elapsed*4+item.z)*.08,sz=isCrystal?.23:.36,p=project(x,y,z),scale=p[2],r=Math.max(1,sz*scale);
 ctx.save();ctx.shadowColor=color;ctx.shadowBlur=Math.min(12,r);
 poly([[p[0],p[1]-r*1.45],[p[0]+r*.74,p[1]],[p[0],p[1]+r*1.15],[p[0]-r*.74,p[1]]],color,"#edffff",Math.min(1.1,r*.18));ctx.restore();
 poly([[p[0],p[1]-r*1.45],[p[0],p[1]+r*1.15],[p[0]-r*.74,p[1]]],"#071b3d55");
 if(!isCrystal&&r>8){ctx.font="bold "+Math.min(14,r)+"px system-ui";ctx.fillStyle="#091322";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(item.kind==="magnet"?"M":item.kind==="shield"?"S":"J",p[0],p[1])}return}
 if(item.kind==="block"){box(x,0,z,.89,1.57,.82,["#b75be4","#56336d","#38264e","#ec97f4"]);box(x,.93,z-.43,.72,.10,.03,["#f0a8ff","#ff9fef","#d567db",null]);box(x,.78,z-.44,.72,.08,.04,["#ffacfc","#ffb5fd","#c867d9",null])}
 if(item.kind==="jump"){box(x,0,z,.95,.58,.5,["#ffd17f","#985b28","#70452b","#ffb565"]);box(x,.42,z-.27,.81,.085,.02,["#fff3b1","#ffe7a7","#ffe7a7",null])}
 if(item.kind==="slide"){for(const x2 of [x-.42,x+.42])box(x2,0,z,.10,1.55,.33,["#9a77ff","#372a66","#514689","#8176fd"]);box(x,.85,z,.98,.46,.39,["#9d90ff","#5a48a6","#413678","#b1a7ff"]);box(x,1.02,z-.21,.83,.09,.025,["#d7c7ff","#d7c7ff","#8d84ff",null])}
}
function runner(){const x=run.x,z=.0,flying=run.power.jet>0,y=flying?1.65+Math.sin(run.elapsed*7)*.09:run.jump,s=run.slide>0&&!flying;let p=project(x,0,z);ctx.fillStyle="#0007";ctx.beginPath();ctx.ellipse(p[0],p[1],p[2]*.34,p[2]*.12,0,0,Math.PI*2);ctx.fill();
 const {suit,dark}=pilots[pilot];const phase=mode==="playing"?Math.sin(run.elapsed*(12+run.speed*.2))*.17:0;
 if(s){box(x,y+.10,z,.49,.32,.82,suit);box(x,y+.34,z-.23,.48,.34,.40,dark);box(x,y+.46,z-.44,.31,.095,.03,["#acfcff","#5eefff","#6ac1ff",null])}
 else{for(const side of [-1,1]){box(x+side*.115,y+.02,z+side*phase,.17,.46,.24,dark);box(x+side*.115,y+.015,z+side*phase-.09,.21,.11,.34,suit);box(x+side*.33,y+.47,z-side*phase,.14,.40,.19,dark)}
 box(x,y+.43,z,.47,.54,.32,suit);box(x,y+.52,z-.19,.28,.23,.12,dark);box(x,y+.71,z-.27,.24,.055,.025,["#e4faff","#a3faff","#61d8ec",null]);box(x,y+1,z,.45,.39,.39,dark);box(x,y+1.12,z-.215,.36,.125,.025,["#aef6ff","#67e8ff","#5a9edc",null]);}
 if(flying){for(const side of [-1,1]){const a=project(x+side*.20,y+.48,z-.18),b=project(x+side*.20,y-.64,z-.18);stroke([a,b],"#ffd46b99",Math.max(3,a[2]*.12));stroke([a,b],"#fef4bd",Math.max(1,a[2]*.045))}}
 if(run.power.shield>0){const a=project(x,y+.75,z);ctx.beginPath();ctx.ellipse(a[0],a[1],a[2]*.53,a[2]*.84,0,0,Math.PI*2);ctx.strokeStyle="#79ffdc99";ctx.lineWidth=2;ctx.stroke()}
 if(run.power.magnet>0){const a=project(x,y+.5,z);ctx.beginPath();ctx.ellipse(a[0],a[1],a[2]*.62,a[2]*.30,0,0,Math.PI*2);ctx.strokeStyle="#f5a8ff88";ctx.lineWidth=1.5;ctx.stroke()}
}
function draw(){sky();track();const sorted=run.items.slice().sort((a,b)=>b.z-a.z);for(const item of sorted)if(item.z>=0)itemDraw(item);runner();for(const item of sorted)if(item.z<0)itemDraw(item);if(run.hitFlash>0){ctx.fillStyle="#84f7ff25";ctx.fillRect(0,0,w,h)}}
let hudLast=0;function frame(now){const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;if(mode==="playing"){run.step(dt);if(run.dead)end();if(now-hudLast>90){setHud();hudLast=now}dirty=true}if(dirty){draw();dirty=false}raf=requestAnimationFrame(frame)}setHud();raf=requestAnimationFrame(frame);
})();
