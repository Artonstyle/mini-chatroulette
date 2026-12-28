'use strict';
const $=id=>document.getElementById(id);
let busy=false;
function flash(text,error=false){const el=$('notice');el.hidden=false;el.textContent=text;el.classList.toggle('error',error);}
async function api(route,body) {
  const options=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Arton-Request':'1'},body:JSON.stringify(body)};
  const response=await fetch('./api/'+route,options),data=await response.json();
  if(!response.ok&&!Object.hasOwn(data,'accepted'))throw Error(data.error||'Anfrage fehlgeschlagen.');
  return data;
}
function history(list){const box=$('history');box.replaceChildren();if(!list?.length){const p=document.createElement('p');p.className='empty';p.textContent='Keine Nachrichten gesendet.';box.append(p);return;}
for(const item of list){const entry=document.createElement('div');entry.className='entry';const text=document.createElement('strong');text.textContent=item.message;const stamp=document.createElement('small');stamp.textContent=new Date(item.time).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'})+' · '+(item.mode==='launch'?'Starttest · ':'Hinweis · ')+(item.readAt?'✓✓ Gelesen · '+new Date(item.readAt).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}):item.accepted?(item.mode==='launch'?'✓ Gesendet · Bestätigung offen':'Von Samsung angenommen'):item.detail);stamp.className=item.readAt?'ok':item.accepted?'':'error';entry.append(text,stamp);box.append(entry);}}
async function refresh(){try{const s=await api('state');$('waiting').hidden=s.configured||s.canSetup;$('waitingText').textContent='Der Versand ist gesperrt, bis der Besitzer den Server eingerichtet hat.';$('waiting').querySelector('h2').textContent='Einrichtung erforderlich';$('login').hidden=!s.configured||s.authenticated;$('dashboard').hidden=!s.authenticated;$('logout').hidden=!s.authenticated;if(s.authenticated)history(s.history);}catch{flash('Server nicht erreichbar. Bitte Verbindung prüfen.',true);}}
function submit(form,handler){$(form).addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;const button=e.target.querySelector('button.primary');button.disabled=true;try{await handler();}catch(e){flash(e.message,true);}finally{busy=false;button.disabled=false;}});}
submit('loginForm',async()=>{await api('login',{password:$('loginPass').value});$('loginForm').reset();$('notice').hidden=true;await refresh();});
$('logout').onclick=async()=>{if(busy)return;try{await api('logout',{});$('notice').hidden=true;$('message').value='';updateCount();await refresh()}catch(e){flash(e.message,true);}};
function selectedMode(){return document.querySelector('input[name=mode]:checked').value;}
function updateMode(){const launch=selectedMode()==='launch';$('modeHint').textContent=launch?'Testmodus: Das laufende Fernsehprogramm könnte unterbrochen werden. Ob die App startet, hängt vom TV ab.':'Samsung blendet die Nachricht kurz ein. Dein Fernsehprogramm läuft weiter.';$('send').textContent=launch?'TV-App starten · Test':'Nachricht an TV senden ➜';}
document.querySelectorAll('input[name=mode]').forEach(el=>el.addEventListener('change',updateMode));
function updateCount(){const len=new TextEncoder().encode($('message').value.trim()).length;$('counter').textContent=len+' / 127 Bytes';$('counter').classList.toggle('error',len>127);}
$('message').addEventListener('input',updateCount);
document.querySelectorAll('.preset').forEach(button=>button.onclick=()=>{$('message').value=button.textContent;updateCount();$('message').focus();});
submit('sendForm',async()=>{const message=$('message').value.trim();if(!message||new TextEncoder().encode(message).length>127||/[\r\n&=]/.test(message))throw Error('Bitte 1 bis 127 Bytes ohne Zeilenumbruch, & oder = eingeben.');const mode=selectedMode();if(mode==='launch'&&!window.confirm('Starttest senden? Das laufende Fernsehprogramm könnte dabei unterbrochen werden.'))return;$('send').textContent='Wird gesendet …';try{const result=await api('send',{message,mode});history(result.history);flash(result.detail,!result.accepted);if(result.accepted){$('message').value='';updateCount();}}finally{updateMode();}});
refresh();

setInterval(async()=>{if(busy||document.hidden||$('dashboard').hidden)return;try{const s=await api('state');if(s.authenticated&&!busy&&!$('dashboard').hidden)history(s.history);else if(!s.authenticated&&!busy)await refresh();}catch(e){}},4000);
