(function(){
"use strict";
const $=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),date=v=>v?new Date(v).toLocaleString("de-DE"):"–",short=id=>String(id||"").slice(0,8).toUpperCase();
const labels={open:"Offen",reviewed:"In Bearbeitung",reviewing:"In Bearbeitung",dismissed:"Abgewiesen",actioned:"Erledigt",closed:"Erledigt"},priorities={normal:"Normal",high:"Hoch",urgent:"Dringend"},active=r=>["open","reviewed","reviewing"].includes(r.status);
let items=[],request,refreshOverview,current=null,generation=0,busy=false;
const badge=(label,cls)=>'<span class="case-badge '+esc(cls||"")+'">'+esc(label)+'</span>',kind=r=>r.account?"Konto":r.channel==="video"?"Videochat":"Textchat";
function renderQueue(){
 const q=$("caseSearch").value.trim().toLocaleLowerCase("de"),f=$("caseFilter").value;
 const rows=items.filter(r=>(!q||[r.id,r.reason,r.target_name,r.reporter_name,r.target_ref,r.reporter_ref,r.description].some(v=>String(v||"").toLocaleLowerCase("de").includes(q)))&&(f==="all"||(f==="active"&&active(r))||(f==="closed"&&!active(r))||(f==="unread"&&r.case_admin_unread)||(f==="urgent"&&["high","urgent"].includes(r.case_priority))));
 const sort=(a,b)=>Number(!!b.case_admin_unread)-Number(!!a.case_admin_unread)||(["normal","high","urgent"].indexOf(b.case_priority||"normal")-["normal","high","urgent"].indexOf(a.case_priority||"normal"))||new Date(b.case_updated_at||b.created_at)-new Date(a.case_updated_at||a.created_at);
 $("caseOpenCount").textContent=items.filter(active).length;$("caseUnreadCount").textContent=items.filter(r=>r.case_admin_unread).length;$("caseClosedCount").textContent=items.filter(r=>!active(r)).length;$("caseResultCount").textContent=rows.length+" Fälle angezeigt";
 $("reportsList").innerHTML=rows.sort(sort).map(r=>'<button type="button" class="case-item" data-case-id="'+esc(r.id)+'" data-account="'+(r.account?"1":"0")+'"><span><span class="case-meta">'+badge(labels[r.status]||r.status,r.status)+(r.case_priority&&r.case_priority!=="normal"?badge(priorities[r.case_priority],r.case_priority):"")+(r.case_admin_unread?badge("Neue Antwort","unread"):"")+'<span>'+esc(kind(r))+' · #'+esc(short(r.id))+'</span></span><h4>'+esc(r.reason)+'</h4><p><strong>'+esc(r.reporter_name||"Unbekannt")+'</strong> → <strong>'+esc(r.target_name||"Unbekannt")+'</strong></p><p>'+esc(date(r.created_at))+' · '+(r.account?"Kontomeldung":(r.evidence_count??(r.evidence||[]).length)+" Belege · "+(r.case_message_count||0)+" Antworten")+'</p></span><span class="case-arrow" aria-hidden="true">›</span></button>').join("")||'<p class="case-muted">Keine passenden Fälle.</p>';
}
function setData(m,api,refresh){request=api;refreshOverview=refresh;items=[...(m.reports||[]).map(r=>({...r,account:false})),...(m.accountReports||[]).map(r=>({...r,account:true}))];renderQueue();}
function canContact(c){return c.account?!!c.reporter_ref:!!c.case_has_mailbox||(c.channel==="text"&&/^[a-f0-9]{40}$/.test(c.reporter_ref||""));}
function person(c,role){
 const t=role==="target",name=c[role+"_name"]||"Unbekannt",p=c[role+"_profile"],ref=c[role+"_ref"]||(t?c.legacy_ref:null),resolved=!t||c.target_resolved||c.account,online=c.account?c[role+"_online"]:p?.online;
 const info=c.account?"Registriertes Konto":p?.kind||(c.channel==="video"?"Videochat-Gast":"Textchat-Gast");
 let extra=online&&p?.name&&p.name!==name?"Aktueller Anzeigename: "+p.name:"";
 const gender={m:"Mann",f:"Frau",male:"Mann",female:"Frau",diverse:"Divers"}[p?.gender];
 if(p?.city||gender)extra+=(extra?" · ":"")+(gender||"")+(gender&&p?.city?" · ":"")+(p?.city||"");
 let hint=c.account?"Über Kontokennung verknüpft.":!resolved?"Zum Meldezeitpunkt nicht serverseitig bestätigt.":ref?"Profilkennung vorhanden; Gastnamen sind keine verifizierte Identität.":"Keine verknüpfte Profilkennung.";
 return '<article class="case-person"><div class="role">'+(t?"Gemeldeter Nutzer":"Meldender Nutzer")+'</div><strong>'+esc(name)+'</strong><div class="case-facts">'+badge(online?"Online":ref?"Aktuell nicht online":"Nicht zuordenbar",online?"actioned":"")+badge(info,"")+'</div>'+(extra?'<small>'+esc(extra)+'</small>':"")+'<small>'+esc(hint)+'</small>'+(ref?'<details><summary>Profilkennung</summary>'+esc(ref)+'</details>':"")+'<div class="case-actions-grid"><button type="button" class="case-btn" data-do="profile" data-value="'+role+'">Profil ansehen</button>'+(t?'<button type="button" class="case-btn danger" data-do="sanctions">Sperre verwalten</button>':canContact(c)?'<button type="button" class="case-btn primary" data-do="chat">Nachricht schreiben</button>':"")+'</div></article>';
}
function moderationPanel(c){
 const p=c.target_profile||{},verified=c.target_resolved,scope=!c.account&&verified&&(c.channel==="text"&&/^[a-f0-9]{40}$/.test(c.target_ref||"")?"text":c.channel==="video"&&c.reported_hmac?"address":"");
 const g={m:"Mann",f:"Frau",male:"Mann",female:"Frau",diverse:"Divers"}[p.gender];
 const photo=typeof p.photo==="string"&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.photo)?'<img alt="Aktuelles Profilfoto" src="'+esc(p.photo)+'" style="width:92px;height:92px;object-fit:cover;border-radius:12px">':"";
 const fields=[["Anzeigename",p.name||c.target_name],["Benutzername",p.username],["Geschlecht",g],["Alter",p.age],["Ort",p.city],["Land",p.country],["Interessen",p.interests],["Über mich",p.bio],["Registriert seit",p.created_at?date(p.created_at):""]].filter(x=>x[1]);
 const history=(c.case_actions||[]).map(x=>'<div class="case-person"><b>'+esc({suspend:"Sperre verhängt",lift:"Sperre aufgehoben",warn:"Verwarnung gespeichert"}[x.action]||x.action)+'</b><small>'+esc(date(x.at))+(x.until?" · bis "+esc(date(x.until)):"")+'</small>'+(x.reason?'<p>'+esc(x.reason)+'</p>':"")+'</div>').reverse().join("");
 return  '<section class="case-section" id="caseSanctions"><h3>Sperre &amp; Verwarnung</h3>'+
 (scope?'<div class="case-facts">'+badge(c.suspended_until?"Gesperrt bis "+date(c.suspended_until):"Keine aktive Sperre",c.suspended_until?"urgent":"actioned")+'</div><p class="case-muted">'+(scope==="text"?"Sperrt diese Gastkennung im Textchat, auch bei erneutem Besuch.":"Anschlusssperre: Andere Nutzer am selben Anschluss können betroffen sein.")+'</p><label for="caseBanMinutes">Sperrfrist</label><select id="caseBanMinutes"><option value="60">1 Stunde</option><option value="1440" selected>24 Stunden</option><option value="10080">7 Tage</option><option value="43200">30 Tage</option><option value="129600">90 Tage</option></select><label for="caseSanctionReason">Grund / Nachricht an Nutzer</label><textarea id="caseSanctionReason" maxlength="500" placeholder="Konkreten Grund eingeben …"></textarea><div class="case-actions-grid"><button class="case-btn danger" data-do="suspend">'+(scope==="text"?"Nutzer sperren":"Anschluss sperren")+'</button>'+(scope==="text"?'<button class="case-btn" data-do="warn">Verwarnung senden</button>':"")+(c.suspended_until?'<button class="case-btn" data-do="lift">Sperre aufheben</button>':"")+'</div>':'<div class="case-alert">'+(c.account?"Kontosperren sind in diesem Falltyp noch nicht angebunden.":"Keine verifizierte Sperrkennung in diesem Fall. Eine Sperre nur anhand eines Namens ist nicht möglich.")+'</div>')+(history?'<h3>Maßnahmenverlauf</h3>'+history:"")+'</section>';
}
const bubble=(name,text,at,mine,extra="")=>'<div class="case-bubble '+(mine?"mine":"")+'"><small>'+esc(name)+' · '+esc(date(at))+esc(extra)+'</small>'+esc(text)+'</div>';
function draw(c,keepDraft){
 const prior=keepDraft?$("caseReplyText")?.value||"":"",priorNote=keepDraft?$("caseNoteText")?.value:undefined,priorPriority=keepDraft?$("casePriority")?.value:undefined;
 $("caseDialogNumber").textContent="FALL #"+short(c.id);$("caseDialogTitle").textContent=c.reason||"Meldung";
 const evidence=Array.isArray(c.evidence)?c.evidence:[],messages=Array.isArray(c.case_messages)?c.case_messages:[],linked=canContact(c);
 const opts=c.account?[["open","Offen"],["reviewing","In Bearbeitung"],["closed","Erledigt"]]:[["open","Wieder öffnen"],["reviewed","In Bearbeitung"],["dismissed","Abweisen"],["actioned","Erledigt"]];
 const evid=evidence.length?'<div class="case-conversation">'+evidence.slice().sort((a,b)=>(a.at||0)-(b.at||0)).map(m=>bubble(m.direction==="sent"?c.reporter_name||"Meldender Nutzer":c.target_name||"Gemeldeter Nutzer",m.text,m.at,m.direction==="sent")).join("")+'</div><p class="case-muted">Freiwillig übermittelte Ausschnitte. Inhalt nicht unabhängig verifiziert.</p>':'<p class="case-muted">Keine Chatnachrichten mitgesendet.</p>';
 const thread=messages.length?messages.map(m=>bubble(m.from==="admin"?"Admin":"Meldender Nutzer",m.text,m.at,m.from==="admin",m.from==="admin"?(c.case_reporter_seen_at&&new Date(c.case_reporter_seen_at)>=new Date(m.at)?" · Geöffnet":" · Im Postfach gespeichert"):"")).join(""):'<p class="case-muted">Noch kein Antwortverlauf.</p>';
 $("caseDialogBody").innerHTML=
  '<section class="case-section"><div class="case-facts">'+badge(labels[c.status]||c.status,c.status)+badge(kind(c),"")+(!c.account?badge(priorities[c.case_priority]||"Normal",c.case_priority):"")+'</div><p class="case-muted">Gemeldet am '+esc(date(c.created_at))+(c.expires_at?' · Verfügbar bis '+esc(date(c.expires_at)):'')+'</p><p><b>Beschreibung</b></p><p>'+esc(c.description||(c.account?c.details:"")||"Keine Beschreibung angegeben.")+'</p></section>'+
  '<section class="case-section"><h3>Beteiligte Profile</h3><div class="case-participants">'+person(c,"reporter")+person(c,"target")+'</div><p class="case-muted">'+esc(c.related_count||0)+' weitere zugeordnete Meldungen. Meldungen sind noch kein Beweis für einen Verstoß.</p>'+(c.target_ref&&c.target_resolved&&!c.account?'<button class="case-btn" type="button" data-do="related">Zugeordnete Fälle suchen</button>':"")+'</section>'+
  moderationPanel(c)+
  '<section class="case-section"><h3>Belege · '+evidence.length+'</h3>'+evid+(!c.account&&c.details?'<details><summary>Technische Meldungsdetails</summary><p>'+esc(c.details)+'</p></details>':"")+'</section>'+
  '<section class="case-section" id="caseReporterChat"><h3>Chat mit dem Meldenden</h3>'+(linked?(c.account?'<p class="case-muted">Nachricht wird im Kontopostfach gespeichert. Dieser Kontomeldeweg hat keinen Fall-Antwortverlauf.</p>':'<p class="case-muted">'+(c.channel==='text'&&/^[a-f0-9]{40}$/.test(c.reporter_ref||'')?'Die Nachricht erscheint als Galaxy Admin in der normalen Chatliste des Nutzers, auch beim nächsten Besuch.':'Die Nachricht wird im privaten Meldungs-Postfach gespeichert.')+'</p><div class="case-conversation" id="caseThread">'+thread+'</div>')+'<label for="caseReplyText">Neue Nachricht</label><textarea id="caseReplyText" maxlength="1000" placeholder="Rückfrage oder Ergebnis …"></textarea><button type="button" class="case-btn primary" data-do="reply">Nachricht senden</button>':'<div class="case-alert">Bei dieser Meldung wurde kein Rückantwort-Postfach verknüpft. Eine nachträgliche Zuordnung nur anhand des Namens wäre unsicher.</div>')+'</section>'+
  (!c.account?'<section class="case-section"><h3>Interne Bearbeitung</h3><label for="casePriority">Priorität</label><select id="casePriority">'+Object.entries(priorities).map(([v,n])=>'<option value="'+v+'" '+(v===c.case_priority?"selected":"")+'>'+n+'</option>').join("")+'</select><label for="caseNoteText" style="margin-top:10px">Interne Notiz (nur Admin)</label><textarea id="caseNoteText" maxlength="1000" placeholder="Prüfergebnis, Kontext, nächste Schritte …"></textarea><button type="button" class="case-btn" data-do="note">Notiz &amp; Priorität speichern</button></section>':"")+
  '<section class="case-section"><h3>Fallentscheidung</h3><div class="case-actions-grid">'+opts.filter(([v])=>v!==c.status).map(([v,n])=>'<button type="button" class="case-btn '+(v==="dismissed"?"danger":"")+'" data-do="status" data-value="'+v+'">'+esc(n)+'</button>').join("")+'</div>'+'</section>';
 if($("caseReplyText"))$("caseReplyText").value=prior;
 if($("caseNoteText")){$("caseNoteText").value=priorNote??c.case_note??"";if(priorPriority)$("casePriority").value=priorPriority;}
 const t=$("caseThread");if(t)t.scrollTop=t.scrollHeight;
}
async function post(path,data){return request(path,{method:"POST",body:JSON.stringify(data)});}
function tell(text){$("caseStatusMessage").textContent=text;}
async function load(id,account,initial=false,keepDraft=true){
 const serial=++generation;
 if(initial){current=null;$("caseDialogBody").textContent="Fall wird geladen …";$("caseDialogNumber").textContent="FALL #"+short(id);$("caseDialogTitle").textContent="Falldetails";tell("");if(!$("caseDialog").open)$("caseDialog").showModal();}
 try{const response=await post("/admin/cases",{action:"get",id,account});
  if(serial!==generation||!$("caseDialog").open)return;
  current={...response.case,account};draw(current,!initial&&keepDraft);
  if(!account&&current.case_admin_unread){await post("/admin/cases",{action:"seen",id,seenAt:current.case_updated_at});if(serial===generation)refreshOverview();}
 }catch(e){if(serial===generation)tell(e.message||"Fall konnte nicht geladen werden.");}
}
function close(){if($('caseProfileDialog')?.open)$('caseProfileDialog').close();generation++;current=null;if($("caseDialog")?.open)$("caseDialog").close();if($("caseDialogBody"))$("caseDialogBody").textContent="";if($("caseStatusMessage"))tell("");}
function reset(){close();items=[];if($("reportsList"))$("reportsList").textContent="";}
async function act(button){
 if(!current||busy)return;const c=current,action=button.dataset.do;
 if(action==="related"){const ref=c.target_ref;close();$("caseSearch").value=ref;$("caseFilter").value="all";renderQueue();return;}
 if(action==="profile"){const role=button.dataset.value==="reporter"?"reporter":"target";button.disabled=true;try{const p=await post("/admin/cases",{action:"get",id:c.id,account:c.account});if(current?.id===c.id&&$("caseDialog").open)openProfile({...p.case,account:c.account},role);}catch{if(current?.id===c.id)openProfile(c,role);}finally{button.disabled=false;}return;}
 if(action==="sanctions"||action==="chat"){jumpTo(action);return;}
 const sanction=["suspend","lift","warn"].includes(action),reason=$("caseSanctionReason")?.value.trim(),minutes=Number($("caseBanMinutes")?.value);
 if(sanction&&action!=="lift"&&!reason){tell("Bitte einen konkreten Grund eingeben.");return;}
 if(sanction&&!window.confirm(action==="suspend"?"Sperre tatsächlich verhängen?"+(c.channel==="video"?" Der gesamte Anschluss wird gesperrt.":""):action==="lift"?"Sperre wirklich aufheben?":"Verwarnung an den gemeldeten Nutzer senden?"))return;
 let text=$("caseReplyText")?.value.trim();
 if(action==="reply"&&!text){tell("Bitte eine Nachricht eingeben.");return;}
 busy=true;button.disabled=true;tell("Wird gespeichert …");
 try{
  if(action==="reply"){if(c.account)await post("/admin/moderation",{action:"accountMessage",id:c.reporter_ref,status:"open",reply:text});else await post("/admin/cases",{action:"reply",id:c.id,message:text});if($("caseReplyText"))$("caseReplyText").value="";}
  else if(action==="note"){await post("/admin/cases",{action:"note",id:c.id,note:$("caseNoteText").value,priority:$("casePriority").value});}
  else if(action==="status"){await post("/admin/moderation",{action:c.account?"accountReportStatus":"reportStatus",id:c.id,status:button.dataset.value});}
  else if(sanction){await post("/admin/cases",{action,id:c.id,minutes,reason});}
  else return;
  if(current?.id===c.id&&$("caseDialog").open){await load(c.id,c.account);tell(action==="reply"?(c.channel==="text"&&c.reporter_ref?"Nachricht für den Galaxy-Admin-Chat gespeichert.":"Nachricht im Postfach gespeichert."):"Änderung gespeichert.");}
  refreshOverview();
 }catch(e){if(current?.id===c.id)tell(e.message||"Speicherung fehlgeschlagen.");}
 finally{busy=false;button.disabled=false;}
}
function jumpTo(action){const el=$(action==="chat"?"caseReporterChat":"caseSanctions");el?.scrollIntoView({behavior:"smooth",block:"start"});if(action==="chat")$("caseReplyText")?.focus({preventScroll:true});}
function openProfile(c,role){
 const p=c[role+"_profile"]||{},online=c.account?c[role+"_online"]:p.online,known=!!p.name;
 const name=p.name||c[role+"_name"]||"Unbekannt";
 const gender={m:"♂",male:"♂",f:"♀",female:"♀"}[p.gender]||"";
 $("caseProfileHeading").textContent=c.account?"Nutzerprofil":"Gastprofil";
 $("caseProfileName").textContent=(gender?gender+" ":"")+name;
 $("caseProfileName").className=gender==="♂"?"male":gender==="♀"?"female":"";
 const image=$("caseProfileAvatar");image.replaceChildren();image.textContent=name.slice(0,1).toUpperCase();
 if(typeof p.photo==="string"&&p.photo.length<=12000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.photo)){const img=document.createElement("img");img.src=p.photo;img.alt="Profilfoto";image.replaceChildren(img);}
 $("caseProfileInfo").textContent=[online?"Online":known?"Offline":"Nicht verfügbar",p.age?p.age+" Jahre (Eigenangabe)":"",p.city,p.country].filter(Boolean).join(" · ");
 $("caseProfileNotice").textContent=online?"Aktuelles Profil von der Webseite.":known?"Zuletzt bei der Meldung verfügbare Profilangaben. Das Profilfoto ist bei Gästen nur online verfügbar.":"Keine bestätigten Profilangaben gespeichert. Der angezeigte Name stammt aus der Meldung.";
 for(const [box,value,field] of [["caseProfileInterestsBox","caseProfileInterests","interests"],["caseProfileBioBox","caseProfileBio","bio"]]){$(box).hidden=!p[field];$(value).textContent=p[field]||"";}
 $("caseProfileAction").textContent=role==="reporter"?"Nachricht schreiben":"Sperre verwalten";
 $("caseProfileAction").hidden=role==="reporter"&&!canContact(c);
 $("caseProfileAction").onclick=()=>{$("caseProfileDialog").close();jumpTo(role==="reporter"?"chat":"sanctions");};
 $("caseProfileDialog").showModal();
}
let autoBusy=false;
async function refreshActiveChat(){
 if(autoBusy||busy||!current||current.account||!$("caseDialog").open||$("caseProfileDialog").open||document.hidden)return;
 const id=current.id,serial=generation;autoBusy=true;
 try{const response=await post("/admin/cases",{action:"get",id,account:false});if(busy||serial!==generation||current?.id!==id)return;
 const next={...response.case,account:false};
 if(next.case_updated_at===current.case_updated_at&&next.case_reporter_seen_at===current.case_reporter_seen_at)return;
 const focused=document.activeElement?.id,scroll=$("caseDialogBody").scrollTop;current=next;draw(next,true);$("caseDialogBody").scrollTop=scroll;if(focused&&$(focused))$(focused).focus({preventScroll:true});
 if(next.case_admin_unread){await post("/admin/cases",{action:"seen",id,seenAt:next.case_updated_at});refreshOverview();}
 }catch{}finally{autoBusy=false;}
}
setInterval(refreshActiveChat,10000);
function init(){
 $("caseProfileClose").onclick=()=>$("caseProfileDialog").close();
 $("caseSearch").addEventListener("input",renderQueue);$("caseFilter").addEventListener("change",renderQueue);
 $("reportsList").addEventListener("click",event=>{const b=event.target.closest("[data-case-id]");if(b&&!busy)load(b.dataset.caseId,b.dataset.account==="1",true);});
 $("caseClose").onclick=close;$("caseReload").onclick=()=>{if(current&&!busy)load(current.id,current.account);};
 $("caseDialog").addEventListener("cancel",e=>{e.preventDefault();close();});
 $("caseDialogBody").addEventListener("click",e=>{const b=e.target.closest("[data-do]");if(b)act(b);});
}
window.GalaxyCasesAdmin={setData,reset};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();