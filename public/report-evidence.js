(function(){
"use strict";
function el(tag,text){var n=document.createElement(tag);if(text)n.textContent=text;return n;}
function mount(host,items,options){
 host.replaceChildren(); options=options||{};
 var description=options.description||el("textarea");
 description.maxLength=500;description.rows=3;description.placeholder="Was ist passiert? (freiwillig)";
 if(!options.description){var lab=el("label","Beschreibung (freiwillig)");lab.append(description);host.append(lab);}
 var note=el("p","Wähle freiwillig bis zu 6 Nachrichten aus. Nur ausgewählte Ausschnitte werden für die Moderation übertragen. Keine automatische Speicherung privater Chats.");
 note.style.fontSize="12px";host.append(note);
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
 return {collect:function(){if(selected.length&&!consent.checked)throw Error("Bitte bestätige die Freigabe der ausgewählten Nachrichten.");return {description:description.value.trim().slice(0,500),evidence:selected.slice(),evidenceConsent:consent.checked};}};
}
window.GalaxyReportEvidence={mount:mount};
})();
