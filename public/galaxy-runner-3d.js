const THREE=await import("https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.min.js").catch(e=>{document.getElementById("overlayText").textContent="Die 3D-Bibliothek konnte nicht geladen werden. Bitte Seite neu laden.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e});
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

const $=id=>document.getElementById(id),canvas=$("world");
let renderer; try { renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:"high-performance"}); } catch(e) { $("overlayTitle").textContent="3D nicht verfügbar"; $("overlayText").textContent="Dieser Browser unterstützt WebGL nicht. Bitte versuche Chrome, Safari oder Firefox."; $("play").textContent="WebGL fehlt"; throw e; }
let w=0,h=0,f=0,horizon=0,dpr=1,run=createRun(),mode="ready",last=performance.now(),raf=0,dirty=true,scoreHistory=[];
const SCORE_KEY="galaxy-runner-3d-local-v1",PILOT_KEY="galaxy-runner-3d-outfit-v1";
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
const scene=new THREE.Scene();
scene.fog=new THREE.FogExp2(0x514b79,.017);
const camera=new THREE.PerspectiveCamera(57,1,.1,220);
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.55));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.2;
const sun=new THREE.DirectionalLight(0xffc7a6,2.1);sun.position.set(-5,9,-7);scene.add(sun);
scene.add(new THREE.HemisphereLight(0xc5cfff,0x35405b,2.15));
const rim=new THREE.DirectionalLight(0x8beaff,2.4);rim.position.set(6,4,2);scene.add(rim);
function tex(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());return t}
let seed=123456;function rnd(){seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296}
const sky=tex(1024,512,(c,w,h)=>{let g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#111a44');g.addColorStop(.38,'#505389');g.addColorStop(.57,'#ca86a2');g.addColorStop(.73,'#77759c');g.addColorStop(1,'#242644');c.fillStyle=g;c.fillRect(0,0,w,h);for(let i=0;i<180;i++){c.fillStyle='rgba(228,230,255,'+(.12+rnd()*.45)+')';c.fillRect(rnd()*w,rnd()*h*.45,1.2,1.2)}for(let i=0;i<38;i++){let x=rnd()*w,y=h*(.3+rnd()*.24);let cloud=c.createRadialGradient(x,y,0,x,y,40+rnd()*90);cloud.addColorStop(0,'#ffb8d022');cloud.addColorStop(1,'#ffb8d000');c.save();c.translate(x,y);c.scale(2.4,.28);c.translate(-x,-y);c.fillStyle=cloud;c.fillRect(x-160,y-160,320,320);c.restore()}});
sky.mapping=THREE.EquirectangularReflectionMapping;scene.background=sky;
const mat=(color,roughness=.7,metalness=.1,emissive=0,emissiveIntensity=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness,emissive,emissiveIntensity});
const asphalt=tex(384,384,(c,w,h)=>{c.fillStyle='#414b5f';c.fillRect(0,0,w,h);for(let i=0;i<19000;i++){let n=64+Math.floor(rnd()*55);c.fillStyle='rgba('+n+','+(n+6)+','+(n+18)+','+(rnd()*.32)+')';c.fillRect(rnd()*w,rnd()*h,1+rnd()*2,1+rnd()*4)}for(let i=0;i<25;i++){c.fillStyle='#b7d9ff0d';c.fillRect(rnd()*w,0,2+rnd()*14,h)}c.fillStyle='#131b2b';c.fillRect(0,0,w,2);c.fillRect(0,0,2,h)});asphalt.wrapS=asphalt.wrapT=THREE.RepeatWrapping;asphalt.repeat.set(3,30);
const roadMat=mat(0xffffff,.5,.38);roadMat.map=asphalt;
const railMat=mat(0x303c50,.33,.7),darkMat=mat(0x29354a,.4,.7),white=mat(0xb9d8e6,.55,.2,0xa9d9ff,.25),cyan=mat(0x5cfaff,.27,.15,0x39e6ff,2.3),amber=mat(0xffc274,.3,.2,0xff963a,2.4);
const glass=mat(0x354a6b,.22,.45),silver=mat(0x7d8caa,.3,.66);
const boxGeo=new THREE.BoxGeometry(1,1,1);
function box(parent,m,x,y,z,sx,sy,sz){const o=new THREE.Mesh(boxGeo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);parent.add(o);return o}
function mesh(parent,g,m,x=0,y=0,z=0){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);parent.add(o);return o}
const laneScale=2.0,Z=1.4,trackWidth=7.6;
const road=box(scene,roadMat,0,-.12,-61,trackWidth,.24,146);
for(const s of [-1,1]){box(scene,railMat,s*3.93,.18,-61,.45,.36,146);box(scene,cyan,s*3.76,.39,-61,.035,.035,146);box(scene,railMat,s*4.12,-.2,-61,.16,.18,146)}
// Moving roadway stripes and lit guardrails.
const roadChunks=[];const chunkLength=12,chunkCount=11;
for(let i=0;i<chunkCount;i++){let g=new THREE.Group();scene.add(g);for(const x of [-1.12,1.12]){box(g,white,x,.015,0,.065,.016,5.5)}
 for(const s of [-1,1]){box(g,railMat,s*4.05,.72,0,.075,.09,chunkLength);box(g,silver,s*4.05,.46,-4,.10,.9,.12);box(g,silver,s*4.05,.46,4,.10,.9,.12);box(g,amber,s*3.66,.018,3,.12,.02,1.7);box(g,cyan,s*3.66,.02,-3,.10,.02,1.7)}
 roadChunks.push(g)}
const facadeMats=[];
for(let n=0;n<6;n++){const t=tex(128,256,(c,w,h)=>{c.fillStyle=['#303c55','#303348','#424b62','#21364a','#4c4658','#38445c'][n];c.fillRect(0,0,w,h);const windows=['#8bbde6','#e9c79b','#74b4d8','#a7b3ec','#ecccb0'];for(let y=5;y<h;y+=17){c.fillStyle='#161f32';c.fillRect(0,y-3,w,2);for(let x=5;x<w-5;x+=18){c.fillStyle='#111b2b';c.fillRect(x,y,13,12);let lit=rnd();c.fillStyle=lit>.34?windows[Math.floor(rnd()*windows.length)]:'#3c465e';c.globalAlpha=lit>.34?.55+rnd()*.4:.5;c.fillRect(x+1,y+1,11,9);c.globalAlpha=1;c.fillStyle='#162537';c.fillRect(x+6,y,1,12)}}c.fillStyle='#98a0bd55';c.fillRect(0,0,3,h);c.fillRect(w-3,0,3,h)});let m=mat(0xffffff,.42,.4);m.map=t;m.emissiveMap=t;m.emissive=new THREE.Color(0x9baed9);m.emissiveIntensity=.20;facadeMats.push(m)}
const buildingSegments=[];
function tower(g,x,z,w,d,h,n){let m=facadeMats[n%6],y=h/2-3;box(g,m,x,y,z,w,h,d);box(g,darkMat,x,h-3,z,w*1.04,.22,d*1.04);if(n%3===0){box(g,glass,x,h-2,z,w*.55,2,d*.6);box(g,cyan,x,h-.9,z,w*.58,.07,d*.62)}else if(n%3===1){box(g,amber,x-w*.45,h*.55-3,z-d*.51,.06,h*.65,.05)}
 if(n%2===0){box(g,glass,x+w*.42,y,z-d*.52,w*.12,h,.12);box(g,cyan,x+w*.47,y,z-d*.6,.035,h*.8,.035)}
 if(n%4===0){box(g,railMat,x,h-3.1,z,.1,3,.1);box(g,amber,x,h-1.6,z,.17,.22,.17)}
}
for(let i=0;i<9;i++){let g=new THREE.Group();scene.add(g);for(let side of [-1,1]){let n=i*2+(side===1?1:0);let x=side*(8.1+rnd()*1.7),h=10+rnd()*18; tower(g,x,0,3.8+rnd()*2,6.5,h,n);tower(g,side*(15+rnd()*5),-5,6+rnd()*3,9,18+rnd()*25,n+2);
 box(g,railMat,side*5.0,-.45,0,1.55,.8,14);
 // Lamps and side signage.
 box(g,darkMat,side*4.8,1.8,-3,.1,3.6,.1);box(g,amber,side*4.55,3.55,-3,.62,.08,.23);
 if(n%2===0){box(g,darkMat,side*5.5,2.6,2,.26,2,1.4);box(g,cyan,side*5.34,2.6,2,.03,1.55,.1)}
 }buildingSegments.push(g)}
// Distant stationary skyline.
for(let i=0;i<16;i++){const s=i%2?1:-1;const h=22+rnd()*47;tower(scene,s*(16+rnd()*38),-100-rnd()*54,5+rnd()*8,7+rnd()*8,h,i)}
const planet=mesh(scene,new THREE.SphereGeometry(12,40,28),mat(0x9877ac,.9,0,0x514068,.25),38,34,-151);
const ring=mesh(scene,new THREE.TorusGeometry(17,.22,6,70),mat(0xc2b1f5,.55,0,0xa694ff,.9),38,34,-151);ring.rotation.x=1.0;ring.rotation.z=.4;
const contact=tex(128,128,(c,w,h)=>{let g=c.createRadialGradient(64,64,5,64,64,62);g.addColorStop(0,'#000000c0');g.addColorStop(.55,'#00000070');g.addColorStop(1,'#00000000');c.fillStyle=g;c.fillRect(0,0,w,h)});
const shadowMat=new THREE.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false,opacity:.8});
const shadow=mesh(scene,new THREE.PlaneGeometry(1.7,2.0),shadowMat,0,.025,0);shadow.rotation.x=-Math.PI/2;
const skin=mat(0xc89070,.8,0),hair=mat(0x221b1d,.92,0),jacket=mat(0x25313c,.84,.05),pants=mat(0x29323d,.83,.03),trim=mat(0x45dfea,.53,.2,0x2ad9e9,.7),sole=mat(0x99a6ae,.8,0),shoe=mat(0x17232b,.66,.03),seam=mat(0x374957,.85,0);
const player=new THREE.Group();scene.add(player);
const pelvis=new THREE.Group();player.add(pelvis);pelvis.position.y=1.02;
const upper=new THREE.Group();pelvis.add(upper);
function ell(parent,m,x,y,z,sx,sy,sz,seg=20){let o=mesh(parent,new THREE.SphereGeometry(1,seg,14),m,x,y,z);o.scale.set(sx,sy,sz);return o}
function loft(parent,m,x,y,z,points,deep=1){let g=new THREE.LatheGeometry(points.map(p=>new THREE.Vector2(p[0],p[1])),24);let o=mesh(parent,g,m,x,y,z);o.scale.z=deep;return o}
function group(parent,x,y,z){let g=new THREE.Group();g.position.set(x,y,z);parent.add(g);return g}
ell(pelvis,pants,0,-.025,0,.255,.185,.16);
loft(upper,jacket,0,0,0,[[.20,0],[.26,.08],[.25,.25],[.30,.45],[.255,.57],[.11,.63]],.69);
ell(upper,seam,0,.53,.11,.235,.13,.115); // folded hood across shoulders
ell(upper,jacket,0,.52,.155,.20,.095,.075);
loft(upper,seam,0,.035,0,[[.251,0],[.26,.035],[.253,.06]],.70);
for(const s of [-1,1]){const edge=box(upper,trim,s*.19,.28,.16,.025,.27,.023);edge.rotation.z=s*.28;box(upper,seam,s*.20,.09,.13,.09,.12,.025)}
const neck=ell(upper,skin,0,.665,0,.088,.10,.084);
const head=group(upper,0,.795,-.006);ell(head,skin,0,0,0,.13,.178,.128);ell(head,skin,0,-.075,-.018,.107,.105,.12);
ell(head,hair,0,.065,.034,.139,.126,.136);
for(let i=0;i<9;i++){let a=(i/8-.5)*Math.PI;const lock=ell(head,hair,Math.sin(a)*.11,.105+Math.cos(a)*.04,.045,.045,.095,.065,12);lock.rotation.z=-a*.4}
for(const s of [-1,1])ell(head,skin,s*.128,-.024,0,.026,.05,.034,12);
ell(head,skin,0,-.025,-.127,.036,.044,.045,12);
for(const s of [-1,1]){ell(head,hair,s*.05,.004,-.114,.024,.009,.014,12)}
const arms=[],legs=[];
for(const s of [-1,1]){
 const arm=group(upper,s*.29,.49,0);arm.rotation.z=s*.14;ell(arm,jacket,0,-.11,0,.108,.20,.112);loft(arm,jacket,0,-.29,0,[[.076,0],[.088,.08],[.098,.22],[.07,.27]],1);
 const elbow=group(arm,0,-.28,0);loft(elbow,jacket,0,-.20,0,[[.065,0],[.078,.06],[.081,.17],[.072,.22]],.94);loft(elbow,trim,0,-.215,0,[[.067,0],[.068,.022]],1);
 ell(elbow,skin,0,-.26,0,.059,.089,.045);ell(elbow,skin,-s*.035,-.245,-.03,.026,.054,.024,12);
 arms.push({arm,elbow,s});
 const leg=group(pelvis,s*.134,-.08,0);loft(leg,pants,0,-.42,0,[[.088,0],[.11,.12],[.134,.31],[.133,.41],[.105,.45]],.88);
 ell(leg,seam,s*.083,-.18,.025,.05,.105,.1);const knee=group(leg,0,-.42,0);
 loft(knee,pants,0,-.40,0,[[.061,0],[.074,.12],[.092,.27],[.095,.38],[.085,.42]],.94);
 const foot=group(knee,0,-.37,0);ell(foot,shoe,0,-.055,-.065,.085,.075,.17);ell(foot,sole,0,-.105,-.069,.088,.027,.175);box(foot,trim,0,-.086,.072,.10,.022,.021);
 legs.push({leg,knee,foot,s})
}
player.scale.setScalar(1.12);
const shield=mesh(player,new THREE.SphereGeometry(1.15,24,16),new THREE.MeshBasicMaterial({color:0x65ffe3,transparent:true,opacity:.18,wireframe:true}),0,1,0);shield.visible=false;
const jet=mesh(player,new THREE.ConeGeometry(.15,.80,12),new THREE.MeshBasicMaterial({color:0xffb85d,transparent:true,opacity:.8}),0,.28,.35);jet.rotation.z=Math.PI;jet.visible=false;
const magnet=mesh(player,new THREE.TorusGeometry(.8,.018,6,32),new THREE.MeshBasicMaterial({color:0xda70ff}),0,.6,0);magnet.rotation.x=Math.PI/2;magnet.visible=false;
const crystalMat=mat(0x96fff6,.15,.25,0x22f3e5,1.7),crystalInner=mat(0xe4ffff,.15,.25,0x73faff,2.0);
const crystalGeo=new THREE.OctahedronGeometry(.23);const obstacleMats={magnet:mat(0xef8dff,.25,.35,0xc45dff,1.7),shield:mat(0x91ffc9,.25,.35,0x5bffc1,1.7),jet:amber};
const itemPool=new Map(),unused={};
const cargo=mat(0x667789,.45,.6),cargoPanel=mat(0x303c4e,.46,.4),black=mat(0x111921,.7,.15);
function createItem(kind){let g=new THREE.Group();g.userData.kind=kind;scene.add(g);
 if(kind==='crystal'||POWER[kind]){let m=kind==='crystal'?crystalMat:obstacleMats[kind];mesh(g,crystalGeo,m);let inner=mesh(g,new THREE.OctahedronGeometry(.11),crystalInner);g.scale.y=1.55;if(kind!=='crystal'){g.scale.x=1.55;g.scale.z=1.55;g.scale.y=2.1}return g}
 if(kind==='block'){box(g,cargo,0,.95,0,1.65,1.72,1.85);box(g,cargoPanel,0,.94,1.0,1.44,1.36,.1);box(g,black,0,.25,1.02,1.56,.22,.12);box(g,glass,0,1.63,1.04,.90,.25,.04);for(const s of [-1,1]){box(g,railMat,s*.83,.95,0,.13,1.68,1.91);box(g,amber,s*.54,.5,1.08,.40,.09,.06);box(g,amber,s*.65,1.55,1.05,.10,.21,.05);box(g,black,s*.79,.24,.63,.24,.31,.52);box(g,black,s*.79,.24,-.63,.24,.31,.52)}box(g,silver,0,1.84,0,1.61,.14,1.9)}
 if(kind==='jump'){box(g,cargo,0,.34,0,1.9,.65,.56);box(g,cargoPanel,0,.36,.33,1.66,.40,.08);for(const s of [-1,1])box(g,amber,s*.58,.49,.39,.45,.09,.035)}
 if(kind==='slide'){for(const s of [-1,1]){box(g,railMat,s*.84,1.04,0,.16,2.08,.42);box(g,cyan,s*.75,1.40,.23,.045,1.3,.04)}box(g,cargo,0,1.55,0,1.91,.37,.45);box(g,cyan,0,1.43,.25,1.68,.06,.05)}
 return g}
const used=new Set();
function updateItems(){used.clear();for(const o of run.items){if(o.z<-5||o.z>88)continue;let g=itemPool.get(o);if(!g){let a=unused[o.kind];g=a?.pop()||createItem(o.kind);itemPool.set(o,g)}used.add(o);g.visible=true;g.position.set((o.lane-1)*LANE*laneScale,0,-o.z*Z);if(o.kind==='crystal'||POWER[o.kind]){g.position.y=.90+Math.sin(run.elapsed*4+o.z)*.10;g.rotation.y=run.elapsed*2.7+o.z*.1}}
 for(const [o,g] of itemPool)if(!used.has(o)){g.visible=false;(unused[o.kind]??=[]).push(g);itemPool.delete(o)}}
function cycle(i,len,count,d){return 6-((i*len+d)%(len*count)+len*count)%(len*count)}
let lastPilot=null;
function updateScene(){
 const d=run.distance*Z;
 roadChunks.forEach((g,i)=>{g.position.z=cycle(i,chunkLength,chunkCount,-d)});
 buildingSegments.forEach((g,i)=>{g.position.z=cycle(i,14,9,-d)});
 asphalt.offset.y=d/146*30;
 const flying=run.power.jet>0,sliding=run.slide>0&&!flying, jumping=run.jump>0;
 const x=run.x*laneScale,t=run.elapsed*(9+run.speed*.50),swing=Math.sin(t);
 player.position.set(x,flying?1.6+Math.sin(t*.5)*.1:run.jump*.95,0);
 pelvis.position.y=sliding?.49:1.04+(mode==='playing'&&!jumping&&!flying?Math.abs(swing)*.055:0);
 upper.rotation.x=sliding?-.85:jumping?-.16:-.12;upper.rotation.z=(run.lane-1-run.x/LANE)*-.14;
 pelvis.rotation.y=sliding?.06:swing*.07;
 for(let a of arms){a.arm.rotation.x=sliding?-.6:jumping?-1.0:Math.sin(t+a.s*Math.PI/2)*.73-.16;a.elbow.rotation.x=sliding?-.75:-1.05; }
 for(let a of legs){let wave=Math.sin(t+a.s*Math.PI/2);a.leg.rotation.x=sliding?-1.23:jumping?-.75:wave*.70;a.knee.rotation.x=sliding?.55:jumping?1.15:Math.max(0,-wave)*1.32+.09;a.foot.rotation.x=sliding?.4:-a.knee.rotation.x*.28;}
 if(mode==='ready'){for(let a of arms){a.arm.rotation.x=-.15;a.elbow.rotation.x=-.35}for(let a of legs){a.leg.rotation.x=0;a.knee.rotation.x=.05}}
 shadow.position.x=x;shadow.material.opacity=jumping?.35:.8;
 shield.visible=run.power.shield>0;jet.visible=flying;magnet.visible=run.power.magnet>0;magnet.rotation.z=run.elapsed*2;
 if(lastPilot!==pilot){lastPilot=pilot;trim.color.set(pilot==='ion'?0xffa950:pilot==='nebula'?0xca9aff:0x45dfea);trim.emissive.copy(trim.color);jacket.color.set(pilot==='ion'?0x39402f:pilot==='nebula'?0x342c47:0x25313c)}
 updateItems();
 const portrait=camera.aspect<.85;camera.position.set(x*.23,portrait?3.5:3.3,portrait?6.0:5.4);camera.lookAt(x*.16,1.34,-10);
 renderer.render(scene,camera);
}
function resize3D(){let r=canvas.getBoundingClientRect();camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.fov=camera.aspect>1.3?55:57;camera.updateProjectionMatrix();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);dirty=true}
window.addEventListener('resize',resize3D);if(window.ResizeObserver)new ResizeObserver(resize3D).observe(canvas);
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();pause();$( 'overlayText').textContent='Grafikverbindung verloren. Bitte Seite neu laden.'; $('play').disabled=true});
resize3D();$('play').disabled=false;$('play').textContent='Spiel starten';setHud();
let hudLast=0;function frame(now){let dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;if(mode==='playing'){run.step(dt);if(run.dead)end();if(now-hudLast>90){setHud();hudLast=now}dirty=true}if(dirty){updateScene();dirty=false}requestAnimationFrame(frame)}requestAnimationFrame(frame);
