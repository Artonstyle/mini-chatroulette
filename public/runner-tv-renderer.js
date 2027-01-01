// Graphics port from Galaxy Runner TV 2.1. Game state comes exclusively from runner-engine.js.
export const worlds=[
{id:"orbit",name:"Orbit Highway",img:"space",color:"#77ebff",url:"/runner-tv-assets/space-background.webp"},
{id:"mars",name:"Mars Frontier",img:"mars",color:"#ffb174",url:"/runner-tv-assets/mars.webp"},
{id:"ice",name:"Ice Nebula",img:"ice",color:"#82f6de",url:"/runner-tv-assets/ice.webp"}];
export const characters=[
{id:"classic",name:"Original Runner",color:"#d4e5f5"},
{id:"cyan",name:"Nova",img:"nova",color:"#65d8ff"},
{id:"red",name:"Rex",img:"rex",color:"#ffad72"},
{id:"purple",name:"Shadow",img:"shadow",color:"#c8a9ff"}];
export const CHAR_FRAMES={"nova":[[106,0,133,348,0.5,2.13],[476,0,117,344,0.5,2.13],[817,0,138,341,0.5,2.13],[1174,0,122,341,0.5,2.13],[101,355,169,252,0.5,1.62],[370,441,295,256,0.5,1.32],[815,352,132,345,0.5,2.13],[1169,352,124,345,0.5,2.13]],"rex":[[98,4,161,342,0.5,2.13],[451,4,162,338,0.5,2.13],[806,4,150,337,0.5,2.13],[1154,4,166,332,0.5,2.13],[81,359,197,267,0.5,1.62],[352,441,342,235,0.5,1.32],[799,352,164,346,0.5,2.13],[1152,353,163,345,0.5,2.13]],"shadow":[[67,5,152,372,0.5,2.13],[360,6,150,363,0.5,2.13],[646,6,181,339,0.5,2.13],[947,5,143,366,0.5,2.13],[39,390,222,261,0.5,1.62],[297,497,270,248,0.5,1.32],[649,385,142,373,0.5,2.13],[937,385,139,372,0.5,2.13]]};
export const TURN_ATLAS={"classic":{"key":"turn-a","frames":[[142,2,122,306],[452,1,114,307],[763,2,70,306],[1044,2,102,305],[1338,2,123,305]]},"cyan":{"key":"turn-a","frames":[[142,322,122,313],[453,322,115,313],[767,323,65,311],[1045,323,108,311],[1337,323,123,311]]},"red":{"key":"turn-b","frames":[[97,12,176,370],[419,10,166,373],[742,9,105,373],[1026,8,162,374],[1325,9,182,372]]},"purple":{"key":"turn-b","frames":[[107,405,155,386],[426,404,150,388],[744,404,97,388],[1038,404,136,388],[1340,404,155,386]]}};
const assets={space:worlds[0].url,mars:worlds[1].url,ice:worlds[2].url,stride:"/runner-avatar-stride.webp?v=2",atlas:"/runner-avatar-atlas.webp?v=1",nova:"/runner-tv-assets/nova.webp",rex:"/runner-tv-assets/rex.webp",shadow:"/runner-tv-assets/shadow.webp","turn-a":"/runner-tv-assets/turn-a.webp","turn-b":"/runner-tv-assets/turn-b.webp"};
function load(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error("Grafik konnte nicht geladen werden: "+src));img.src=src;});}
export async function makeRenderer(canvas){
 const G=globalThis.GalaxyRunnerEngine,c=canvas.getContext("2d",{alpha:false});
 if(!c)throw Error("Canvas nicht verfügbar");
 const images=Object.fromEntries(await Promise.all(Object.entries(assets).map(async([k,v])=>[k,await load(v)])));
 let W=1280,H=720,viewX=0,horizon=318,F=600,D=7.6,CH=4,run=G.createRun(),selected=worlds[0],character=characters[0];
 function theme(){return selected;}
 function outfit(){return character;}
function p(x,y,z){var f=F/Math.max(1.0,D+z);return {x:W/2+(x-viewX)*f,y:horizon+(CH-y)*f,s:f}}
function poly(points,fill){c.beginPath();c.moveTo(points[0].x,points[0].y);for(var i=1;i<points.length;i++)c.lineTo(points[i].x,points[i].y);c.closePath();c.fillStyle=fill;c.fill()}
function quad(x1,x2,z1,z2,color){poly([p(x1,0,z1),p(x2,0,z1),p(x2,0,z2),p(x1,0,z2)],color)}
function stroke(points,color,width){c.beginPath();c.moveTo(points[0].x,points[0].y);for(var i=1;i<points.length;i++)c.lineTo(points[i].x,points[i].y);c.strokeStyle=color;c.lineWidth=width;c.stroke()}
function ellipse(x,y,rx,ry,color){c.save();c.translate(x,y);c.scale(1,ry/Math.max(1,rx));c.beginPath();c.arc(0,0,Math.max(1,rx),0,Math.PI*2);c.fillStyle=color;c.fill();c.restore()}
function road(){
 var near=-2.5,far=145,z,j,q,phase=(run.distance*G.Z)%12,themeColor=theme().color;
 // Floating deck: dark beveled outer hull and slim raised guard rails.
 poly([p(-4.42,-.19,near),p(-4.42,-.19,far),p(4.42,-.19,far),p(4.42,-.19,near)],"#081322");
 quad(-4.32,4.32,near,far,"#151f33");
 quad(-4.13,4.13,near,far,"#2e405b");
 quad(-3.65,3.65,near,far,"#18283c");
 var a=p(-3.65,0,near),b=p(3.65,0,near),d=p(3.65,0,far),e=p(-3.65,0,far);
 c.save();c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.lineTo(d.x,d.y);c.lineTo(e.x,e.y);c.closePath();c.clip();
 var metal=c.createLinearGradient(0,horizon,0,H);
 metal.addColorStop(0,"#293a53");metal.addColorStop(.24,"#354861");metal.addColorStop(.53,"#25364d");metal.addColorStop(1,"#122134");
 c.fillStyle=metal;c.fillRect(0,horizon,W,H-horizon);
 var reflection=c.createLinearGradient(a.x,0,b.x,0);reflection.addColorStop(0,"rgba(24,184,255,.11)");reflection.addColorStop(.20,"rgba(0,0,0,.0)");reflection.addColorStop(.50,"rgba(175,213,255,.075)");reflection.addColorStop(.80,"rgba(0,0,0,.0)");reflection.addColorStop(1,"rgba(24,184,255,.11)");
 c.fillStyle=reflection;c.fillRect(0,horizon,W,H-horizon);c.restore();
 // Traversing deck plates, beveled joins, inset lane surfaces; smooth and not asphalt.
 var seam=(run.distance*G.Z)%8;
 for(z=144-seam;z>near;z-=8){
  q=Math.max(near,z-.12);if(z<=q)continue;
  quad(-3.65,3.65,q,z,"#101a2b");
  if(z+.055<far)quad(-3.56,3.56,z,z+.055,"rgba(136,181,212,.23)");
  if(z>near+.5){quad(-3.46,-3.22,z-.38,z-.20,"#58758c");quad(3.22,3.46,z-.38,z-.20,"#58758c")}
 }
 // Three lanes, clean bright lane delimiters and cyan energy rails.
 quad(-1.16,-1.08,near,far,"rgba(8,20,37,.62)");quad(1.08,1.16,near,far,"rgba(8,20,37,.62)");
 quad(-3.84,-3.68,near,far,"#09182b");quad(3.68,3.84,near,far,"#09182b");
 quad(-3.77,-3.72,near,far,themeColor);quad(3.72,3.77,near,far,themeColor);
 quad(-4.19,-4.08,near,far,"#6b879f");quad(4.08,4.19,near,far,"#6b879f");
 quad(-4.32,-4.21,near,far,"#111c31");quad(4.21,4.32,near,far,"#111c31");
 for(z=144-phase;z>near;z-=12){
  q=Math.max(near,z-4.1);if(q>=z)continue;
  quad(-1.145,-1.095,q,z,"#b7d8ed");quad(1.095,1.145,q,z,"#b7d8ed");
  quad(-4.05,-3.88,q,z,themeColor);quad(3.88,4.05,q,z,themeColor);
  if(z>near+2){quad(-3.59,-3.40,z-1.6,z-.5,"rgba(50,191,255,.10)");quad(3.40,3.59,z-1.6,z-.5,"rgba(50,191,255,.10)")}
 }
}
function lamp(side,z){
 var x=side*4.12,a=p(x,0,z),b=p(x,.44,z),d=p(x,.50,z),s=a.s;
 poly([{x:a.x-s*.12,y:a.y},{x:a.x+s*.12,y:a.y},{x:b.x+s*.12,y:b.y},{x:b.x-s*.12,y:b.y}],"#14253b");
 c.fillStyle="#3f5b73";c.fillRect(b.x-s*.13,b.y,s*.26,s*.10);
 c.fillStyle=theme().color;c.fillRect(d.x-s*.15,d.y,s*.30,Math.max(1,s*.065));
}
function gate(z,id){
 var glow=id%3===1?"#caa4ff":theme().color,s=p(0,0,z).s;
 var points=[p(-4.18,0,z),p(-4.18,2.55,z),p(-3.20,3.85,z),p(-1.65,4.27,z),p(1.65,4.27,z),p(3.20,3.85,z),p(4.18,2.55,z),p(4.18,0,z)];
 var back=[p(-4.18,0,z+1.6),p(-4.18,2.55,z+1.6),p(-3.20,3.85,z+1.6),p(-1.65,4.27,z+1.6),p(1.65,4.27,z+1.6),p(3.20,3.85,z+1.6),p(4.18,2.55,z+1.6),p(4.18,0,z+1.6)];
 stroke(back,"#11192b",Math.max(2,s*.47));stroke(points,"#101b2c",Math.max(2,s*.48));stroke(points,"#40556e",Math.max(1,s*.29));stroke(points,glow,Math.max(1,s*.065));
 var top=p(0,4.27,z);c.fillStyle="#1a2c43";c.fillRect(top.x-s*.38,top.y-s*.15,s*.76,s*.30);c.fillStyle=glow;c.fillRect(top.x-s*.25,top.y-s*.03,s*.50,Math.max(1,s*.055));
}
function crystal(x,y,z,color){var a=p(x,y,z),s=a.s,r=Math.max(2,s*.21),h=r*1.52;ellipse(a.x,a.y+h,r*1.2,r*.18,"rgba(86,239,255,.13)");poly([{x:a.x,y:a.y-h},{x:a.x-r,y:a.y},{x:a.x,y:a.y+h},{x:a.x+r,y:a.y}],color);poly([{x:a.x,y:a.y-h},{x:a.x-r,y:a.y},{x:a.x,y:a.y}], "#d2ffff");poly([{x:a.x,y:a.y},{x:a.x,y:a.y+h},{x:a.x+r,y:a.y}],"#35aabf");stroke([{x:a.x,y:a.y-h},{x:a.x,y:a.y+h}],"#dcffff",Math.max(.7,r*.06))}
function vehicle(x,z){var a=p(x,0,z),t=p(x,1.55,z),b=p(x,1.55,z+2.7),g=p(x,0,z+2.7),s=a.s,w=s*.86;ellipse(a.x,a.y,w*1.1,s*.14,"rgba(0,0,0,.4)");poly([{x:t.x-w,y:t.y},{x:b.x-b.s*.86,y:b.y},{x:b.x+b.s*.86,y:b.y},{x:t.x+w,y:t.y}],"#71839a");poly([{x:t.x+w,y:t.y},{x:b.x+b.s*.86,y:b.y},{x:g.x+g.s*.86,y:g.y},{x:a.x+w,y:a.y}],"#26364c");c.fillStyle="#162539";c.fillRect(a.x-w,t.y,2*w,a.y-t.y);c.fillStyle="#526277";c.fillRect(a.x-w*.82,t.y+s*.17,w*1.64,s*1.11);c.fillStyle="#263447";c.fillRect(a.x-w*.64,t.y+s*.26,w*1.28,s*.8);stroke([{x:a.x-w*.25,y:t.y+s*.48},{x:a.x+w*.25,y:t.y+s*.48},{x:a.x,y:t.y+s*.81},{x:a.x-w*.25,y:t.y+s*.48}],"#a4a8b7",Math.max(1,s*.023));c.fillStyle="#ffba72";c.fillRect(a.x-w*.87,a.y-s*.19,w*.49,s*.08);c.fillRect(a.x+w*.38,a.y-s*.19,w*.49,s*.08);c.fillStyle="#9cedff";c.fillRect(a.x-w*.83,t.y+s*.10,w*.25,s*.07);c.fillRect(a.x+w*.58,t.y+s*.10,w*.25,s*.07)}
function obstacle(it){var x=(it.lane-1)*G.LANE*G.laneScale,z=it.z*G.Z,a=p(x,0,z),s=a.s;if(it.kind==="block"){vehicle(x,z);return}if(it.kind==="crystal"){if(it.attract){x=it.attract.x;z=-it.attract.z;crystal(x,it.attract.y,z,theme().color)}else crystal(x,G.crystalY(run,it),z,theme().color);return}if(G.POWER[it.kind]){crystal(x,1.08,z,G.POWER[it.kind].color);return}
 var h=it.kind==="jump"?.53:1.55,w=.82,col=it.kind==="jump"?"#ffc283":"#d5a5ff",l=p(x-w,h,z),r=p(x+w,h,z);stroke([p(x-w,0,z),l],"#344f6d",Math.max(2,s*.12));stroke([p(x+w,0,z),r],"#344f6d",Math.max(2,s*.12));stroke([l,r],"#101c30",Math.max(2,s*.22));stroke([l,r],col,Math.max(1,s*.075))}
var stride=[[184,16,300,616,.578,2.156],[750,17,273,592,.544,2.072],[204,640,280,610,.541,2.135],[731,640,311,609,.582,2.132]],poses=[[637,680,287,407,.547,1.62],[943,800,285,385,.54,1.32]];
function player(){var px=run.x*G.laneScale,ground=p(px,0,0),a=p(px,run.jump*.95,0),s=a.s,pose=G.runPose(run.stride),act=run.slide>0||run.jump>0,f=act?poses[run.slide>0?1:0]:stride[pose.index],im=act?images.atlas:images.stride,mirror=!act&&pose.mirror,item=outfit();
 if(item.img&&CHAR_FRAMES[item.img]&&images[item.img]){var idx=act?(run.slide>0?5:4):Math.floor(run.stride*4)%4;f=CHAR_FRAMES[item.img][idx];im=images[item.img];mirror=false;}
 var hh=f[5]*s,ww=hh*f[2]/f[3],anchor=mirror?1-f[4]:f[4];
 ellipse(ground.x,ground.y,ww*.47,10,"rgba(1,7,18,.48)");
 if(run.power.magnet>0){c.save();c.translate(ground.x,ground.y-9);c.scale(1,.29);c.strokeStyle="#f5a8ff";c.lineWidth=6;c.beginPath();c.arc(0,0,s*1.05,0,Math.PI*2);c.stroke();c.restore()}
 if(run.power.shield>0){var gradient=c.createRadialGradient(a.x,a.y-hh*.48,hh*.16,a.x,a.y-hh*.48,hh*.66);gradient.addColorStop(0,"rgba(102,250,242,0)");gradient.addColorStop(.83,"rgba(102,250,242,.12)");gradient.addColorStop(1,"rgba(102,250,242,.5)");ellipse(a.x,a.y-hh*.48,hh*.66,hh*.66,gradient)}
 var sx=f[0],sy=f[1];c.save();c.translate(a.x,a.y-hh);if(mirror){c.scale(-1,1);c.drawImage(im,sx,sy,f[2],f[3],-ww*f[4],0,ww,hh)}else c.drawImage(im,sx,sy,f[2],f[3],-ww*anchor,0,ww,hh);c.restore();
 for(var j=0;j<run.pickups.length;j++){var pp=run.pickups[j],age=(run.elapsed-pp.time)/.46,t=p(pp.x,pp.y+age*.5,-pp.z);c.globalAlpha=Math.max(0,1-age);c.fillStyle="#a5ffff";c.font="bold 20px Arial";c.fillText("+1",t.x-9,t.y);c.globalAlpha=1}
}
function draw(previewWorld){viewX=run.x*.78;c.clearRect(0,0,W,H);const img=images[previewWorld.img];const scale=Math.max(W/img.width,H/img.height);c.drawImage(img,(W-img.width*scale)/2,(H-img.height*scale)/2,img.width*scale,img.height*scale);atmosphere();var dist=run.distance*G.Z,cycle=dist%15,nbase=Math.floor(dist/15),j,z,n;
 road();
 var scene=[],q;
 for(j=0;j<9;j++){z=j*15-cycle+2;if(z>=-2.5)scene.push({z:z,kind:"lamp"})}
 var gatePhase=dist%48;for(j=0;j<4;j++){z=10+j*48-gatePhase;if(z>=-2.2&&z<140)scene.push({z:z,kind:"gate",id:j+Math.floor(dist/48)})}
 for(j=0;j<run.items.length;j++){q=run.items[j];z=q.attract?-q.attract.z:q.z*G.Z;if(z>-2.4&&z<126)scene.push({z:z,kind:"item",item:q})}
 scene.push({z:0,kind:"player"});scene.sort(function(a,b){return b.z-a.z});
 for(j=0;j<scene.length;j++){q=scene[j];if(q.kind==="lamp"){lamp(-1,q.z);lamp(1,q.z)}else if(q.kind==="gate")gate(q.z,q.id);else if(q.kind==="item")obstacle(q.item);else player()}
}

function atmosphere(){
 for(var i=0;i<3;i++){var t=(run.elapsed*.075+i*.34)%1,side=i%2?-1:1,xx=W/2+side*(W*.18+W*.28*t),yy=175+110*Math.sin(t*2.7+i),s=7+22*t;
 c.save();c.translate(xx,yy);c.rotate(side*.18);c.globalAlpha=.6+.25*t;var path=[{x:-s*1.3,y:0},{x:-s*.3,y:-s*.34},{x:s*1.2,y:-s*.12},{x:s*1.5,y:0},{x:s*.5,y:s*.26},{x:-s*.9,y:s*.2}];poly(path,"#536b89");stroke([{x:-s*1.05,y:0},{x:-s*.45,y:0}],"#9bf4ff",Math.max(1,s*.12));c.fillStyle="#c7d9ee";c.fillRect(s*.03,-s*.13,s*.55,s*.055);c.restore()}
 for(var j=0;j<4;j++){var a=(run.elapsed*.034+j*.25)%1,sgn=j%2?1:-1,x=W/2+sgn*(W*.25+W*.19*a),y=210+((j*91+run.elapsed*9)%210),r=4+13*a;var pts=[];for(var m=0;m<7;m++){var ang=m*Math.PI*2/7+run.elapsed*.19+j,n=r*(.72+(m*13%7)*.07);pts.push({x:x+Math.cos(ang)*n,y:y+Math.sin(ang)*n})}poly(pts,"#344054");poly([pts[0],pts[1],pts[2],{x:x-r*.15,y:y-r*.1}],"#657181")}
}

 function resize(){const rect=canvas.getBoundingClientRect();const ratio=Math.max(.4,rect.width/Math.max(1,rect.height));W=Math.round(H*ratio);
 // Preserve visible lanes in portrait mode; scale the virtual camera instead of stretching.
 F=Math.min(600,Math.max(330,W*.85));horizon=H*.44;CH=2400/F;D=7.6;
 const pixelRatio=Math.min(devicePixelRatio||1,1.5,1600/Math.max(rect.width,1),1000/Math.max(rect.height,1));
 canvas.width=Math.max(1,Math.round(rect.width*pixelRatio));canvas.height=Math.max(1,Math.round(rect.height*pixelRatio));
 c.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);c.imageSmoothingQuality="high";
 }
 function paint(state,worldId,characterId){run=state;selected=worldId==="auto"?worlds[Math.floor(run.distance/900)%worlds.length]:worlds.find(x=>x.id===worldId)||worlds[0];character=characters.find(x=>x.id===characterId)||characters[0];draw(selected);return selected.name}
 function preview(canvas2,id,angle=0){const ctx=canvas2.getContext("2d");const sheet=TURN_ATLAS[id]||TURN_ATLAS.classic,order=[0,1,2,3,4,3,2,1],step=Math.floor(angle)%8,f=sheet.frames[order[step]],img=images[sheet.key],height=canvas2.height*.94,width=height*f[2]/f[3];ctx.clearRect(0,0,canvas2.width,canvas2.height);ctx.save();ctx.translate(canvas2.width/2,0);if(step>4)ctx.scale(-1,1);ctx.drawImage(img,...f,-width/2,canvas2.height-height,width,height);ctx.restore()}
 return {resize,paint,preview};
}
