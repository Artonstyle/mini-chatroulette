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
function person(c,role){
 const t=role==="target",name=c[role+"_name"]||"Unbekannt",p=c[role+"_profile"],ref=c[role+"_ref"]||(t?c.legacy_ref:null),resolved=!t||c.target_resolved||c.account,online=c.account?c[role+"_online"]:p?.online;
 const info=c.account?"Registriertes Konto":p?.kind||(c.channel==="video"?"Videochat-Gast":"Textchat-Gast");
 let extra=online&&p?.name&&p.name!==name?"Aktueller Anzeigename: "+p.name:"";
 const gender={m:"Mann",f:"Frau",male:"Mann",female:"Frau",diverse:"Divers"}[p?.gender];
 if(p?.city||gender)extra+=(extra?" · ":"")+(gender||"")+(gender&&p?.city?" · ":"")+(p?.city||"");
 let hint=c.account?"Über Kontokennung verknüpft.":!resolved?"Zum Meldezeitpunkt nicht serverseitig bestätigt.":ref?"Profilkennung vorhanden; Gastnamen sind keine verifizierte Identität.":"Keine verknüpfte Profilkennung.";
 return '<article class="case-person"><div class="role">'+(t?"Gemeldeter Nutzer":"Meldender Nutzer")+'</div><strong>'+esc(name)+'</strong><div class="case-facts">'+badge(online?"Online":ref?"Aktuell nicht online":"Nicht zuordenbar",online?"actioned":"")+badge(info,"")+'</div>'+(extra?'<small>'+esc(extra)+'</small>':"")+'<small>'+esc(hint)+'</small>'+(ref?'<details><summary>Profilkennung</summary>'+esc(ref)+'</details>':"")+'</article>';
}
const bubble=(name,text,at,mine,extra="")=>'<div class="case-bubble '+(mine?"mine":"")+'"><small>'+esc(name)+' · '+esc(date(at))+esc(extra)+'</small>'+esc(text)+'</div>';
function draw(c,keepDraft){
 const prior=keepDraft?$("caseReplyText")?.value||"":"",priorNote=keepDraft?$("caseNoteText")?.value:undefined,priorPriority=keepDraft?$("casePriority")?.value:undefined;
 $("caseDialogNumber").textContent="FALL #"+short(c.id);$("caseDialogTitle").textContent=c.reason||"Meldung";
 const evidence=Array.isArray(c.evidence)?c.evidence:[],messages=Array.isArray(c.case_messages)?c.case_messages:[],linked=c.account?!!c.reporter_ref:!!c.case_has_mailbox;
 const opts=c.account?[["open","Offen"],["reviewing","In Bearbeitung"],["closed","Erledigt"]]:[["open","Wieder öffnen"],["reviewed","In Bearbeitung"],["dismissed","Abweisen"],["actioned","Erledigt"]];
 const evid=evidence.length?'<div class="case-conversation">'+evidence.slice().sort((a,b)=>(a.at||0)-(b.at||0)).map(m=>bubble(m.direction==="sent"?c.reporter_name||"Meldender Nutzer":c.target_name||"Gemeldeter Nutzer",m.text,m.at,m.direction==="sent")).join("")+'</div><p class="case-muted">Freiwillig übermittelte Ausschnitte. Inhalt nicht unabhängig verifiziert.</p>':'<p class="case-muted">Keine Chatnachrichten mitgesendet.</p>';
 const thread=messages.length?messages.map(m=>bubble(m.from==="admin"?"Admin":"Meldender Nutzer",m.text,m.at,m.from==="admin",m.from==="admin"?(c.case_reporter_seen_at&&new Date(c.case_reporter_seen_at)>=new Date(m.at)?" · Geöffnet":" · Im Postfach gespeichert"):"")).join(""):'<p class="case-muted">Noch kein Antwortverlauf.</p>';
 $("caseDialogBody").innerHTML=
  '<section class="case-section"><div class="case-facts">'+badge(labels[c.status]||c.status,c.status)+badge(kind(c),"")+(!c.account?badge(priorities[c.case_priority]||"Normal",c.case_priority):"")+'</div><p class="case-muted">Gemeldet am '+esc(date(c.created_at))+(c.expires_at?' · Verfügbar bis '+esc(date(c.expires_at)):'')+'</p><p><b>Beschreibung</b></p><p>'+esc(c.description||(c.account?c.details:"")||"Keine Beschreibung angegeben.")+'</p></section>'+
  '<section class="case-section"><h3>Beteiligte Profile</h3><div class="case-participants">'+person(c,"reporter")+person(c,"target")+'</div><p class="case-muted">'+esc(c.related_count||0)+' weitere zugeordnete Meldungen. Meldungen sind noch kein Beweis für einen Verstoß.</p>'+(c.target_ref&&c.target_resolved&&!c.account?'<button class="case-btn" type="button" data-do="related">Zugeordnete Fälle suchen</button>':"")+'</section>'+
  '<section class="case-section"><h3>Belege · '+evidence.length+'</h3>'+evid+(!c.account&&c.details?'<details><summary>Technische Meldungsdetails</summary><p>'+esc(c.details)+'</p></details>':"")+'</section>'+
  '<section class="case-section"><h3>Nachrichten an den Meldenden</h3>'+(linked?(c.account?'<p class="case-muted">Nachricht wird im Kontopostfach gespeichert. Dieser Kontomeldeweg hat keinen Fall-Antwortverlauf.</p>':'<p class="case-muted">Antworten werden auch offline im privaten Meldungs-Postfach gespeichert. Der Meldende kann antworten.</p><div class="case-conversation" id="caseThread">'+thread+'</div>')+'<label for="caseReplyText">Neue Nachricht</label><textarea id="caseReplyText" maxlength="1000" placeholder="Rückfrage oder Ergebnis …"></textarea><button type="button" class="case-btn primary" data-do="reply">Nachricht senden</button>':'<div class="case-alert">Bei dieser Meldung wurde kein Rückantwort-Postfach verknüpft. Eine nachträgliche Zuordnung nur anhand des Namens wäre unsicher.</div>')+'</section>'+
  (!c.account?'<section class="case-section"><h3>Interne Bearbeitung</h3><label for="casePriority">Priorität</label><select id="casePriority">'+Object.entries(priorities).map(([v,n])=>'<option value="'+v+'" '+(v===c.case_priority?"selected":"")+'>'+n+'</option>').join("")+'</select><label for="caseNoteText" style="margin-top:10px">Interne Notiz (nur Admin)</label><textarea id="caseNoteText" maxlength="1000" placeholder="Prüfergebnis, Kontext, nächste Schritte …"></textarea><button type="button" class="case-btn" data-do="note">Notiz &amp; Priorität speichern</button></section>':"")+
  '<section class="case-section"><h3>Fallentscheidung</h3><div class="case-actions-grid">'+opts.filter(([v])=>v!==c.status).map(([v,n])=>'<button type="button" class="case-btn '+(v==="dismissed"?"danger":"")+'" data-do="status" data-value="'+v+'">'+esc(n)+'</button>').join("")+'</div>'+(c.reported_hmac?'<p class="case-muted">Anschlusssperre nur nach Prüfung. Andere Nutzer am selben Anschluss können betroffen sein.</p><button class="case-btn danger" type="button" data-do="ban">Anschluss 30 Tage sperren</button>':!c.account?'<p class="case-muted">Keine sicher zugeordnete Adresssperre vorhanden.</p>':"")+'</section>';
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
function close(){generation++;current=null;if($("caseDialog")?.open)$("caseDialog").close();if($("caseDialogBody"))$("caseDialogBody").textContent="";if($("caseStatusMessage"))tell("");}
function reset(){close();items=[];if($("reportsList"))$("reportsList").textContent="";}
async function act(button){
 if(!current||busy)return;const c=current,action=button.dataset.do;
 if(action==="related"){const ref=c.target_ref;close();$("caseSearch").value=ref;$("caseFilter").value="all";renderQueue();return;}
 if(action==="ban"&&!window.confirm("Diesen Anschluss für 30 Tage sperren? Andere Nutzer am selben Anschluss können betroffen sein."))return;
 let text=$("caseReplyText")?.value.trim();
 if(action==="reply"&&!text){tell("Bitte eine Nachricht eingeben.");return;}
 busy=true;button.disabled=true;tell("Wird gespeichert …");
 try{
  if(action==="reply"){if(c.account)await post("/admin/moderation",{action:"accountMessage",id:c.reporter_ref,status:"open",reply:text});else await post("/admin/cases",{action:"reply",id:c.id,message:text});if($("caseReplyText"))$("caseReplyText").value="";}
  else if(action==="note"){await post("/admin/cases",{action:"note",id:c.id,note:$("caseNoteText").value,priority:$("casePriority").value});}
  else if(action==="status"){await post("/admin/moderation",{action:c.account?"accountReportStatus":"reportStatus",id:c.id,status:button.dataset.value});}
  else if(action==="ban"){await post("/admin/ban",{hash:c.reported_hmac});}
  else return;
  if(current?.id===c.id&&$("caseDialog").open){await load(c.id,c.account);tell(action==="reply"?"Nachricht im Postfach gespeichert.":"Änderung gespeichert.");}
  refreshOverview();
 }catch(e){if(current?.id===c.id)tell(e.message||"Speicherung fehlgeschlagen.");}
 finally{busy=false;button.disabled=false;}
}
function init(){
 $("caseSearch").addEventListener("input",renderQueue);$("caseFilter").addEventListener("change",renderQueue);
 $("reportsList").addEventListener("click",event=>{const b=event.target.closest("[data-case-id]");if(b&&!busy)load(b.dataset.caseId,b.dataset.account==="1",true);});
 $("caseClose").onclick=close;$("caseReload").onclick=()=>{if(current&&!busy)load(current.id,current.account);};
 $("caseDialog").addEventListener("cancel",e=>{e.preventDefault();close();});
 $("caseDialogBody").addEventListener("click",e=>{const b=e.target.closest("[data-do]");if(b)act(b);});
}
window.GalaxyCasesAdmin={setData,reset};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();