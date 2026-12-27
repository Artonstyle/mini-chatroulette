const THREE=await import("three").catch(e=>{document.getElementById("overlayText").textContent="Die 3D-Bibliothek konnte nicht geladen werden. Bitte Seite neu laden.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e});
const {GLTFLoader}=await import("https://cdn.jsdelivr.net/npm/three@0.160.1/examples/jsm/loaders/GLTFLoader.js");
const {MeshoptDecoder}=await import("https://cdn.jsdelivr.net/npm/three@0.160.1/examples/jsm/libs/meshopt_decoder.module.js");
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function getAsset(url){try{return await loader.loadAsync(url)}catch(e){document.getElementById("overlayTitle").textContent="3D-Modell nicht geladen";document.getElementById("overlayText").textContent="Bitte Seite erneut laden. Das Spiel benötigt seine 3D-Modelle.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e}}
const [humanAsset,carAsset]=await Promise.all([getAsset("/runner-human.glb"),getAsset("/runner-car.glb")]);
const [facadeImage,roadImage]=await Promise.all(["/runner-facades.webp","/runner-road.webp"].map(src=>new Promise((resolve,reject)=>{let i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error("Textur konnte nicht geladen werden: "+src));i.src=src}))).catch(e=>{document.getElementById("overlayText").textContent="Stadt-Texturen konnten nicht geladen werden.";document.getElementById("play").textContent="Laden fehlgeschlagen";throw e});
const LANE=1.12, FAR=75, laneScale=2.0, Z=1.4, POWER={magnet:{name:"Magnetfeld",duration:10,color:"#f5a8ff"},shield:{name:"Energieschild",duration:12,color:"#79f9d1"}};
const crystalY=(s,i)=>.90+Math.sin(s.elapsed*4+i.z)*.10;
const crystalContact=(s,x,y,z)=>Math.abs(x-s.x*laneScale)<.43&&Math.abs(z)<.30&&y>=s.jump*.95-.08&&y<=s.jump*.95+(s.slide>0?.72:1.75);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const choose=(arr,rng)=>arr[Math.min(arr.length-1,Math.floor(rng()*arr.length))];
function createRun(rng=Math.random){
  const s={rng, lane:1,x:0,jump:0,jumpVelocity:0,slide:0,distance:0,crystals:0,score:0,speed:14,items:[],spawnIn:0,rows:0,power:{magnet:0,shield:0},pickups:[],elapsed:0,dead:false,hitFlash:0};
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
    s.slide=Math.max(0,s.slide-dt);s.hitFlash=Math.max(0,s.hitFlash-dt);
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
      if(before>0&&item.z<=0){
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
scene.fog=new THREE.FogExp2(0x423e69,.011);
const camera=new THREE.PerspectiveCamera(57,1,.1,220);
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.55));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.06;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const sun=new THREE.DirectionalLight(0xffc7a6,2.1);sun.position.set(-5,9,4);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-7,right:7,top:8,bottom:-8,near:.5,far:28});sun.shadow.normalBias=.035;sun.shadow.bias=-.00015;scene.add(sun);
scene.add(new THREE.HemisphereLight(0xb7c9ff,0x273148,1.30));
const rim=new THREE.DirectionalLight(0x88e9ff,2.7);rim.position.set(6,4,2);scene.add(rim);
function tex(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());return t}
let seed=123456;function rnd(){seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296}
const sky=tex(1024,512,(c,w,h)=>{let g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#111a44');g.addColorStop(.38,'#505389');g.addColorStop(.57,'#ca86a2');g.addColorStop(.73,'#77759c');g.addColorStop(1,'#242644');c.fillStyle=g;c.fillRect(0,0,w,h);for(let i=0;i<180;i++){c.fillStyle='rgba(228,230,255,'+(.12+rnd()*.45)+')';c.fillRect(rnd()*w,rnd()*h*.45,1.2,1.2)}for(let i=0;i<38;i++){let x=rnd()*w,y=h*(.3+rnd()*.24);let cloud=c.createRadialGradient(x,y,0,x,y,40+rnd()*90);cloud.addColorStop(0,'#ffb8d022');cloud.addColorStop(1,'#ffb8d000');c.save();c.translate(x,y);c.scale(2.4,.28);c.translate(-x,-y);c.fillStyle=cloud;c.fillRect(x-160,y-160,320,320);c.restore()}});
sky.mapping=THREE.EquirectangularReflectionMapping;scene.background=sky;scene.environment=sky;
const mat=(color,roughness=.7,metalness=.1,emissive=0,emissiveIntensity=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness,emissive,emissiveIntensity});
const asphalt=new THREE.Texture(roadImage);asphalt.needsUpdate=true;asphalt.colorSpace=THREE.SRGBColorSpace;asphalt.wrapS=asphalt.wrapT=THREE.RepeatWrapping;asphalt.repeat.set(2,19);asphalt.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
const roadMat=mat(0xffffff,.30,.42);roadMat.map=asphalt;roadMat.envMapIntensity=.65;
const railMat=mat(0x303c50,.33,.7),darkMat=mat(0x29354a,.4,.7),white=mat(0xb9d8e6,.55,.2,0xa9d9ff,.25),cyan=mat(0x5cfaff,.27,.15,0x39e6ff,2.3),amber=mat(0xffc274,.3,.2,0xff963a,2.4);
const glass=mat(0x354a6b,.22,.45),silver=mat(0x7d8caa,.3,.66);
const boxGeo=new THREE.BoxGeometry(1,1,1);
function box(parent,m,x,y,z,sx,sy,sz){const o=new THREE.Mesh(boxGeo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);parent.add(o);return o}
function mesh(parent,g,m,x=0,y=0,z=0){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);parent.add(o);return o}
const trackWidth=7.6;
const road=box(scene,roadMat,0,-.12,-61,trackWidth,.24,146);road.receiveShadow=true;
for(const s of [-1,1]){box(scene,railMat,s*3.93,.18,-61,.45,.36,146);box(scene,cyan,s*3.76,.39,-61,.035,.035,146);box(scene,railMat,s*4.12,-.2,-61,.16,.18,146)}
// Moving roadway stripes and lit guardrails.
const roadChunks=[];const chunkLength=12,chunkCount=11;
for(let i=0;i<chunkCount;i++){let g=new THREE.Group();scene.add(g);for(const x of [-1.12,1.12]){box(g,white,x,.015,0,.065,.016,5.5)}
 for(const s of [-1,1]){box(g,railMat,s*4.05,.72,0,.075,.09,chunkLength);box(g,silver,s*4.05,.46,-4,.10,.9,.12);box(g,silver,s*4.05,.46,4,.10,.9,.12);box(g,amber,s*3.66,.018,3,.12,.02,1.7);box(g,cyan,s*3.66,.02,-3,.10,.02,1.7)}
 roadChunks.push(g)}
const facadeMats=[];
for(let n=0;n<4;n++){const t=tex(512,512,(c,w,h)=>{c.drawImage(facadeImage,(n%2)*facadeImage.width/2,Math.floor(n/2)*facadeImage.height/2,facadeImage.width/2,facadeImage.height/2,0,0,w,h)});t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(1,2.5);
 const m=mat(0xffffff,.41,.30);m.map=t;m.emissiveMap=t;m.emissive=new THREE.Color(0xacc4ff);m.emissiveIntensity=.30;m.envMapIntensity=.65;facadeMats.push(m)}
const haloMap=tex(128,128,(c,w,h)=>{let g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,"#ffffff");g.addColorStop(.13,"#ffffffaa");g.addColorStop(.35,"#ffffff35");g.addColorStop(1,"#ffffff00");c.fillStyle=g;c.fillRect(0,0,w,h)});
function halo(parent,color,x,y,z,size,opacity=.55){const m=new THREE.SpriteMaterial({map:haloMap,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false});const a=new THREE.Sprite(m);a.position.set(x,y,z);a.scale.set(size,size,1);parent.add(a);return a}
const pink=mat(0xef88ff,.3,.2,0xe044ff,3);
const neonMats=[cyan,amber,pink];
const buildingSegments=[];
function tower(g,x,z,w,d,h,n){let m=facadeMats[n%4],y=h/2-3;box(g,m,x,y,z,w,h,d);box(g,darkMat,x,h-3,z,w*1.04,.22,d*1.04);if(n%3===0){box(g,m,x,h-1,z,w*.74,4,d*.78);box(g,neonMats[n%3],x,h+1.05,z,w*.76,.06,d*.8)};for(const sy of [h*.22-3,h*.61-3]){box(g,railMat,x,sy,z,w*1.045,.24,d*1.045);if(n%2===0)box(g,neonMats[n%3],x,sy+.15,z,w*1.055,.035,d*1.055)}if(n%3===0){box(g,glass,x,h-2,z,w*.55,2,d*.6);box(g,cyan,x,h-.9,z,w*.58,.07,d*.62)}else if(n%3===1){box(g,amber,x-w*.45,h*.55-3,z-d*.51,.06,h*.65,.05)}
 if(n%2===0){box(g,glass,x+w*.42,y,z-d*.52,w*.12,h,.12);box(g,cyan,x+w*.47,y,z-d*.6,.035,h*.8,.035)}
 if(n%4===0){box(g,railMat,x,h-3.1,z,.1,3,.1);box(g,amber,x,h-1.6,z,.17,.22,.17)}
}
for(let i=0;i<9;i++){let g=new THREE.Group();scene.add(g);for(let side of [-1,1]){let n=i*2+(side===1?1:0);let x=side*(8.7+rnd()*3.8),h=9+rnd()*23; tower(g,x,0,3.8+rnd()*2,6.5,h,n);tower(g,side*(15+rnd()*5),-5,6+rnd()*3,9,18+rnd()*25,n+2);
 box(g,railMat,side*5.0,-.45,0,1.55,.8,14);
 // Lamps and side signage.
 box(g,darkMat,side*4.8,1.8,-3,.1,3.6,.1);box(g,amber,side*4.55,3.55,-3,.62,.08,.23);halo(g,0xffbb73,side*4.55,3.55,-3,1.55,.52);
 if(n%2===0){box(g,darkMat,side*5.5,3.3,2,.26,3.4,1.6);box(g,neonMats[n%3],side*5.34,3.3,2,.05,2.9,.13);halo(g,n%3===0?0x45daff:n%3===1?0xffba70:0xdd6dff,side*5.25,3.3,2,2.5,.4)}
 if(n%3===0){box(g,glass,side*6.4,1.5,0,2.4,2.6,5.6);box(g,railMat,side*6.4,2.85,0,2.6,.18,5.7);box(g,amber,side*5.12,2.78,0,.03,.05,5.5)}
 }buildingSegments.push(g)}
// Distant stationary skyline.
for(let i=0;i<16;i++){const s=i%2?1:-1;const h=22+rnd()*47;tower(scene,s*(16+rnd()*38),-100-rnd()*54,5+rnd()*8,7+rnd()*8,h,i)}
const planetMaterial=new THREE.ShaderMaterial({vertexShader:`varying vec3 vN; varying vec3 vP; void main(){vN=normalize(normalMatrix*normal);vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec3 vN;varying vec3 vP;void main(){vec3 n=normalize(vN);float lit=max(0.,dot(n,normalize(vec3(-.72,.45,.58))));float band=.5+.5*sin(vP.y*2.6+sin(vP.x*.42)*.8+sin(vP.z*.7)*.4);vec3 c=mix(vec3(.15,.16,.34),vec3(.62,.42,.67),band*.45+.22);c*=.25+lit*1.35;float rim=pow(1.-max(0.,n.z),3.);c+=vec3(.32,.23,.5)*rim*.8;gl_FragColor=vec4(c,1.);}`});
const planet=mesh(scene,new THREE.SphereGeometry(9.8,40,28),planetMaterial,3,28,-145);
const ring=mesh(scene,new THREE.TorusGeometry(14.1,.10,6,70),new THREE.MeshBasicMaterial({color:0xbba7e7,transparent:true,opacity:.57}),3,28,-145);ring.rotation.x=1.0;ring.rotation.z=.4;
const contact=tex(128,128,(c,w,h)=>{let g=c.createRadialGradient(64,64,5,64,64,62);g.addColorStop(0,'#000000c0');g.addColorStop(.55,'#00000070');g.addColorStop(1,'#00000000');c.fillStyle=g;c.fillRect(0,0,w,h)});
const shadowMat=new THREE.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false,opacity:.8});
const shadow=mesh(scene,new THREE.PlaneGeometry(1.7,2.0),shadowMat,0,.025,0);shadow.rotation.x=-Math.PI/2;
const player=new THREE.Group();scene.add(player);
const humanRoot=new THREE.Group();player.add(humanRoot);const human=humanAsset.scene;human.rotation.y=Math.PI;humanRoot.add(human);
human.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;o.material.envMapIntensity=.32;o.material.roughness=.77;o.material.metalness=.05;o.frustumCulled=false}});
const mixer=new THREE.AnimationMixer(human);const runClip=humanAsset.animations.find(a=>/run/i.test(a.name));const walkClip=humanAsset.animations.find(a=>/walk/i.test(a.name));const runAction=mixer.clipAction(runClip);runAction.play();mixer.update(.1);
// A fitted original techwear suit, painted in bind-pose coordinates so seams and lights follow the animated skin.
const suitAccent={value:new THREE.Color(0x55eaff)};
const humanMat=[];human.traverse(o=>{if(o.isMesh){o.material=o.material.clone();const m=o.material;humanMat.push(m);m.roughness=.66;m.metalness=.12;
 m.onBeforeCompile=shader=>{shader.uniforms.suitAccent=suitAccent;
 shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vSuitPos;').replace('#include <begin_vertex>','#include <begin_vertex>\nvSuitPos=position*.89+vec3(0.,.89,0.);');
 shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vSuitPos; uniform vec3 suitAccent;').replace('#include <map_fragment>',`#include <map_fragment>
 float sy=vSuitPos.y, sx=abs(vSuitPos.x), sz=vSuitPos.z;
 float torso=step(.92,sy)*step(sy,1.44), arm=step(.25,sx)*step(.70,sy)*step(sy,1.43);
 float lower=step(sy,.96)*step(sx,.255), shoe=step(sy,.115)*step(sx,.28);
 float clothing=max(max(torso,arm),lower);
 float fabric=clamp(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))*1.65,.10,.95);
 float panel=step(.112,sx)*step(sy,1.40)*step(1.02,sy)*torso;
 float sidePanel=step(.178,sx)*lower;
 vec3 tech=mix(vec3(.026,.043,.073),vec3(.075,.134,.184),max(panel,sidePanel));
 tech*=.72+fabric*.85;
 float back=step(sz,-.025), stripe=(1.-smoothstep(.007,.015,abs(sx-(.105+(sy-1.12)*.15))))*step(1.04,sy)*step(sy,1.34)*back*torso;
 float shoulder=(1.-smoothstep(.007,.014,abs(sy-(1.37-.27*max(0.,sx-.14)))))*step(.13,sx)*step(sx,.34)*torso;
 float legStripe=(1.-smoothstep(.006,.015,abs(sx-.19)))*step(.17,sy)*step(sy,.84)*lower;
 float cuff=(1.-smoothstep(.009,.02,abs(sx-.47)))*arm;
 float sole=step(sy,.045)*shoe;
 float diamond=(1.-smoothstep(.006,.013,abs(abs(sx)+abs(sy-1.285)-.046)))*back*torso;
 float piping=max(max(stripe,shoulder),max(legStripe*.38,max(cuff,sole)));piping=max(piping,diamond);
 diffuseColor.rgb=mix(diffuseColor.rgb,tech,clothing);
 diffuseColor.rgb=mix(diffuseColor.rgb,suitAccent*.65,piping*.92);
 `).replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>\ntotalEmissiveRadiance+=suitAccent*piping*.65;`);
 };m.customProgramCacheKey=()=>"galaxy-techwear-v1";}});
const flyingCars=[];
const carTemplate=carAsset.scene;let carBounds=new THREE.Box3().setFromObject(carTemplate),carSize=carBounds.getSize(new THREE.Vector3()),carCenter=carBounds.getCenter(new THREE.Vector3());
function carModel(parent,width=1.75){const root=new THREE.Group(),obj=carTemplate.clone(true);const f=width/carSize.x;obj.position.set(-carCenter.x*f,-carBounds.min.y*f,-carCenter.z*f);obj.scale.setScalar(f);root.add(obj);parent.add(root);return root}
for(let i=0;i<5;i++){const g=new THREE.Group();scene.add(g);let car=carModel(g,2.4);car.rotation.y=(i%2?1:-1)*.25;halo(g,0x44eaff,0,.12,0,2.8,.33);flyingCars.push(g)}
const bridges=[];
for(let i=0;i<3;i++){let g=new THREE.Group();scene.add(g);box(g,railMat,0,7.8,0,20,.55,2.8);box(g,glass,0,8.35,0,19.5,.6,2.3);box(g,cyan,0,7.48,1.43,19.6,.045,.045);box(g,amber,0,8.7,-1.25,19.6,.055,.06);bridges.push(g)}
const shield=mesh(player,new THREE.SphereGeometry(1.15,24,16),new THREE.MeshPhysicalMaterial({color:0x43f8e6,transparent:true,opacity:.11,roughness:.18,metalness:.15,emissive:0x20d2df,emissiveIntensity:.3,depthWrite:false,side:THREE.DoubleSide}),0,1,0);shield.visible=false;
const magnet=mesh(player,new THREE.TorusGeometry(.8,.018,6,32),new THREE.MeshBasicMaterial({color:0xda70ff}),0,.6,0);magnet.rotation.x=Math.PI/2;magnet.visible=false;
const crystalMat=mat(0x2cc9c8,.22,.52,0x08d6db,.95),crystalInner=mat(0xb8ffff,.2,.3,0x33ffff,1.0);
const crystalGeo=new THREE.OctahedronGeometry(.23);const obstacleMats={magnet:mat(0xef8dff,.25,.35,0xc45dff,1.7),shield:mat(0x91ffc9,.25,.35,0x5bffc1,1.7)};
const itemPool=new Map(),unused={};
const cargo=mat(0x667789,.45,.6),cargoPanel=mat(0x303c4e,.46,.4),black=mat(0x111921,.7,.15);
function createItem(kind){let g=new THREE.Group();g.userData.kind=kind;scene.add(g);
 if(kind==='crystal'||POWER[kind]){let m=kind==='crystal'?crystalMat:obstacleMats[kind];mesh(g,crystalGeo,m);let inner=mesh(g,new THREE.OctahedronGeometry(.11),crystalInner);let edge=new THREE.LineSegments(new THREE.EdgesGeometry(crystalGeo),new THREE.LineBasicMaterial({color:0xaaffff,transparent:true,opacity:.78}));g.add(edge);halo(g,kind==="crystal"?0x36ebdf:POWER[kind].color,0,0,0,.85,.58);g.scale.y=1.55;if(kind!=='crystal'){g.scale.x=1.55;g.scale.z=1.55;g.scale.y=2.1}return g}
 if(kind==='block'){let car=carModel(g,1.70);car.position.y=.12;car.rotation.y=Math.PI;halo(g,0x35d9ff,0,.23,.55,1.8,.32);box(g,amber,-.53,.60,.92,.28,.05,.04);box(g,amber,.53,.60,.92,.28,.05,.04)}
 if(kind==='jump'){box(g,cargo,0,.34,0,1.9,.65,.56);box(g,cargoPanel,0,.36,.33,1.66,.40,.08);for(const s of [-1,1])box(g,amber,s*.58,.49,.39,.45,.09,.035)}
 if(kind==='slide'){for(const s of [-1,1]){box(g,railMat,s*.84,1.04,0,.16,2.08,.42);box(g,cyan,s*.75,1.40,.23,.045,1.3,.04)}box(g,cargo,0,1.55,0,1.91,.37,.45);box(g,cyan,0,1.43,.25,1.68,.06,.05)}
 return g}
const used=new Set();
function updateItems(){used.clear();for(const o of run.items){if(!o.attract&&(o.z<-5||o.z>88))continue;let g=itemPool.get(o);if(!g){let a=unused[o.kind];g=a?.pop()||createItem(o.kind);itemPool.set(o,g)}used.add(o);g.visible=true;g.position.set((o.lane-1)*LANE*laneScale,0,-o.z*Z);if(o.kind==='crystal'||POWER[o.kind]){g.position.y=crystalY(run,o);if(o.attract)g.position.set(o.attract.x,o.attract.y,o.attract.z);g.rotation.y=run.elapsed*2.7+o.z*.1}}
 for(const [o,g] of itemPool)if(!used.has(o)){g.visible=false;(unused[o.kind]??=[]).push(g);itemPool.delete(o)}}
const pickupFx=Array.from({length:16},()=>{let g=new THREE.Group();scene.add(g);let flare=halo(g,0x68fff0,0,0,0,.65,.6);flare.material.depthTest=false;let r=mesh(g,new THREE.TorusGeometry(.23,.015,6,24),new THREE.MeshBasicMaterial({color:0x9fffff,transparent:true,depthWrite:false,depthTest:false}),0,0,0);r.renderOrder=10;g.visible=false;return {g,flare,r}});
function showPickups(){pickupFx.forEach(({g,flare,r},i)=>{const p=run.pickups[i];g.visible=!!p;if(!p)return;let a=(run.elapsed-p.time)/.46;g.position.set(p.x,p.y,p.z);g.scale.setScalar(.6+a*1.35);flare.material.opacity=(1-a)*.64;r.material.opacity=(1-a)*.85;r.quaternion.copy(camera.quaternion)})}
function cycle(i,len,count,d){return 6-((i*len+d)%(len*count)+len*count)%(len*count)}
let lastPilot=null;
function updateScene(){
 const d=run.distance*Z;
 roadChunks.forEach((g,i)=>{g.position.z=cycle(i,chunkLength,chunkCount,-d)});
 buildingSegments.forEach((g,i)=>{g.position.z=cycle(i,14,9,-d)});
 asphalt.offset.y=d/146*19;bridges.forEach((g,i)=>{g.position.z=cycle(i,46,3,-d)-17});flyingCars.forEach((g,i)=>{g.position.set((i%2?1:-1)*(6.6+i%3),5.5+i%3*2,cycle(i,29,5,-d-run.elapsed*8)-9)})
 const sliding=run.slide>0,jumping=run.jump>0;
 const x=run.x*laneScale,t=run.elapsed*12;
 player.position.set(x,run.jump*.95,0);
 const moveDelta=mode==="playing"?Math.max(0,run.elapsed-(updateScene.prevElapsed||0)):0;updateScene.prevElapsed=run.elapsed;
 runAction.timeScale=Math.min(1.7,1.08+run.speed*.012);runAction.paused=sliding||jumping||mode!=="playing";
 if(jumping){runAction.time=runClip.duration*.27;}
 if(sliding){runAction.time=runClip.duration*.6;}
 mixer.update(moveDelta);
 if(sliding){humanRoot.rotation.x=-1.24;humanRoot.position.set(0,.37,.36)}else{humanRoot.rotation.x=jumping?.13:0;humanRoot.position.set(0,0,0)}
 humanRoot.rotation.z=(run.lane-1-run.x/LANE)*-.14;
 shadow.position.x=x;shadow.material.opacity=jumping?.35:.8;
 shield.visible=run.power.shield>0;magnet.visible=run.power.magnet>0;magnet.rotation.z=run.elapsed*2;
 if(lastPilot!==pilot){lastPilot=pilot;suitAccent.value.set(pilot==='ion'?0xffb75e:pilot==='nebula'?0xda91ff:0x55eaff)}
 updateItems();showPickups();
 const portrait=camera.aspect<.85;camera.position.set(x*.92,portrait?3.02:3.2,portrait?5.4:5.8);camera.lookAt(x*.80,1.35,-8);
 renderer.render(scene,camera);
}
function resize3D(){let r=canvas.getBoundingClientRect();camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.fov=camera.aspect>1.3?55:61;camera.updateProjectionMatrix();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);dirty=true}
window.addEventListener('resize',resize3D);if(window.ResizeObserver)new ResizeObserver(resize3D).observe(canvas);
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();pause();$( 'overlayText').textContent='Grafikverbindung verloren. Bitte Seite neu laden.'; $('play').disabled=true});
resize3D();$('play').disabled=false;$('play').textContent='Spiel starten';setHud();
let hudLast=0;function frame(now){let dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;if(mode==='playing'){run.step(dt);if(run.dead)end();if(now-hudLast>90){setHud();hudLast=now}dirty=true}if(dirty){updateScene();dirty=false}requestAnimationFrame(frame)}requestAnimationFrame(frame);
