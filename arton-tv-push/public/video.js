'use strict';
(()=>{
const el=id=>document.getElementById(id);
let stream=null,call=null,timer=null,run=0,accepted=false,ws=null,wsReady=false,wsTried=false;
const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
const status=text=>el('callStatus').textContent=text;
function closeStream(){const old=ws;ws=null;wsReady=false;if(old)try{old.close();}catch(e){}}
function openStream(seq){
 if(wsTried)return;wsTried=true;
 try{
   const socket=ws=new WebSocket('wss://'+location.host+'/tv-push/video-ws');
   const timeout=setTimeout(()=>{if(ws===socket&&!wsReady)closeStream();},2500);
   socket.onopen=()=>{if(ws===socket&&seq===run)socket.send(JSON.stringify({role:'phone',id:call}));};
   socket.onmessage=e=>{if(ws!==socket||seq!==run)return;try{if(JSON.parse(e.data).type==='ready'){wsReady=true;clearTimeout(timeout);}}catch(e){}};
   socket.onclose=socket.onerror=()=>{clearTimeout(timeout);if(ws===socket)closeStream();};
 }catch(e){closeStream();}
}
function reset(){closeStream();wsTried=false;accepted=false;clearTimeout(timer);if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;el('callPreview').srcObject=null;el('callPreview').hidden=true;el('callStart').disabled=false;el('callEnd').hidden=true;}
async function end(text='Anruf beendet.'){const old=call;run++;call=null;reset();status(text);if(old)try{await api('video/end',{id:old});}catch(e){}}
async function loop(seq){if(seq!==run||!call)return;try{
 const v=el('callPreview');
 if(!accepted||v.readyState<2||!v.videoWidth){
   const state=await api('video/state',{id:call});if(seq!==run)return;
   if(state.status==='ended')return end('Anruf beendet oder Zeitlimit erreicht.');
   accepted=state.status==='accepted';
   status(accepted?'Verbunden · Warte auf Kamerabild …':'TV klingelt – bitte am Fernseher annehmen.');
 }else{
   openStream(seq);
   const scale=Math.min(1,(wsReady?480:320)/Math.max(v.videoWidth,v.videoHeight));
   const w=Math.max(1,Math.round(v.videoWidth*scale)),h=Math.max(1,Math.round(v.videoHeight*scale));
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
   ctx.drawImage(v,0,0,w,h);
   const frame=canvas.toDataURL('image/jpeg',wsReady ? .42 : .48).split(',')[1];
   if(wsReady&&ws&&ws.readyState===1){
     if(ws.bufferedAmount<80000&&frame.length<=80000)ws.send(JSON.stringify({type:'frame',frame}));
     status('Verbunden · WebSocket Live · ohne Ton');
     if(seq===run)timer=setTimeout(()=>loop(seq),110);return;
   }
   const sent=await api('video/frame',{id:call,frame});
   if(seq!==run)return;
   if(sent.status==='ended')return end('Anruf beendet oder Zeitlimit erreicht.');
   status('Verbunden · HTTP Live · ohne Ton');
 }
 if(seq===run)timer=setTimeout(()=>loop(seq),accepted?210:300);
}catch(e){if(seq===run)end('Videoverbindung unterbrochen. Bitte neu anrufen.');}}
el('callStart').onclick=async()=>{if(stream||el('callStart').disabled)return;const seq=++run;el('callStart').disabled=true;el('callEnd').hidden=false;status('Warte auf Kamerafreigabe …');try{
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Kamera benötigt HTTPS und einen aktuellen Browser.');
 const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:480},height:{ideal:360}},audio:false});
 if(seq!==run){camera.getTracks().forEach(t=>t.stop());return;}stream=camera;el('callPreview').srcObject=stream;el('callPreview').hidden=false;await el('callPreview').play();status('Fernseher wird angerufen …');
 const reply=await api('video/start',{});if(seq!==run){await api('video/end',{id:reply.id});return;}call=reply.id;loop(seq);
}catch(e){if(seq===run)end(e.message||'Kamera nicht verfügbar.');}};
el('callEnd').onclick=()=>end();
el('logout').addEventListener('click',()=>end(),true);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&(stream||call))end('Anruf beendet, da die Seite verlassen wurde.');});
window.addEventListener('pagehide',()=>{closeStream();if(stream)stream.getTracks().forEach(t=>t.stop());});
})();
