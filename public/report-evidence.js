(function(){
"use strict";
function el(tag,text){var n=document.createElement(tag);if(text)n.textContent=text;return n;}
function mailboxToken(create){
 try{var key="galaxy_case_token_v1",token=localStorage.getItem(key);if(!/^[a-f0-9]{64}$/.test(token||"")&&create){token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");localStorage.setItem(key,token);}return /^[a-f0-9]{64}$/.test(token||"")?token:null;}catch{return null;}
}
function mount(host,items,options){
 host.replaceChildren(); options=options||{};
 var description=options.description||el("textarea");
 description.maxLength=500;description.rows=3;description.placeholder="Was ist passiert? (freiwillig)";
 if(!options.description){var lab=el("label","Beschreibung (freiwillig)");lab.append(description);host.append(lab);}
 var note=el("p","Wähle freiwillig bis zu 6 Nachrichten aus. Nur ausgewählte Ausschnitte werden für die Moderation übertragen. Keine automatische Speicherung privater Chats.");
 note.style.fontSize="12px";host.append(note);
 var mailbox=el("p","Antworten des Admins erscheinen im Textchat als „Galaxy Admin“ und bleiben bis zu 30 Tage unter ");mailbox.style.fontSize="12px";
 var link=el("a","Meine Meldungen");link.href="/report-cases.html";link.target="_blank";link.rel="noopener";mailbox.append(link,document.createTextNode(" im selben Browser. Beim Löschen der Browserdaten geht der Zugang verloren."));host.append(mailbox);
 var list=el("div");list.style.cssText="max-height:180px;overflow:auto;display:grid;gap:6px;margin:6px 0";host.append(list);
 var selected=[];
 (items||[]).filter(function(m){return typeof m.text==="string"&&m.text.trim();}).slice(-25).forEach(function(m){
  var check=el("input");check.type="checkbox";check.style.cssText="width:18px;height:18px;flex-shrink:0;align-self:start;margin:3px 4px 0 0";
  var row=el("label");row.style.cssText="display:flex;align-items:start;gap:6px;padding:7px;border:1px solid #64748b;border-radius:8px;white-space:normal;overflow-wrap:anywhere;cursor:pointer";
  var preview=el("span",(m.direction==="sent"?"Ich: ":"Partner: ")+m.text.slice(0,350)+(m.text.length>350?" …":""));
  row.append(check,preview);list.append(row);
  var item={direction:m.direction,text:m.text.slice(0,350),at:m.at||null};
  check.onchange=function(){if(check.checked){if(selected.length>=6){check.checked=false;return;}selected.push(item);}else selected=selected.filter(function(x){return x!==item;});};
 });
 if(!list.children.length)list.append(el("small","Keine lokalen Textnachrichten vorhanden. Du kannst den Vorfall trotzdem beschreiben."));
 var consent=el("input");consent.type="checkbox";consent.style.cssText="width:18px;height:18px;flex-shrink:0;margin:3px 5px 0 0";
 var label=el("label");label.style.cssText="display:flex;align-items:start;font-size:12px;white-space:normal;margin:8px 0";label.append(consent,el("span","Ich möchte die ausgewählten Nachrichten dem Admin zur Prüfung übermitteln."));host.append(label);
 return {collect:function(){if(selected.length&&!consent.checked)throw Error("Bitte bestätige die Freigabe der ausgewählten Nachrichten.");var caseToken=mailboxToken(true);if(!caseToken&&!window.confirm('Browser-Speicher nicht verfügbar. Meldung ohne Rückantwort-Postfach senden?'))throw Error('Meldung nicht gesendet.');return {description:description.value.trim().slice(0,500),evidence:selected.slice(),evidenceConsent:consent.checked,...(caseToken?{caseToken}:{})};}};
}
window.GalaxyReportEvidence={mount:mount,mailboxToken:mailboxToken};
async function refreshBadge(){
 const links=document.querySelectorAll("[data-case-inbox]"),token=mailboxToken(false);
 if(!links.length||!token||document.hidden)return;
 try{const r=await fetch("/api/report-cases",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"unread",token}),cache:"no-store"});if(!r.ok)return;const data=await r.json();for(const link of links)link.textContent=data.count>0?"Meine Meldungen ("+data.count+")":"Meine Meldungen";}catch{}
}
document.addEventListener("DOMContentLoaded",refreshBadge);document.addEventListener("visibilitychange",refreshBadge);setInterval(refreshBadge,90000);
window.addEventListener("focus",refreshBadge);
})();
