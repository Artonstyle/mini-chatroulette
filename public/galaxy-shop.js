"use strict";
(()=>{
 const $=id=>document.getElementById(id),dialog=$("shopDialog"),open=$("shopOpen"),list=$("shopItems"),status=$("shopStatus");
 if(!dialog||!open||typeof dialog.showModal!=="function")return;
 const key="galaxy-runner-rank-v1",frames=["frame-neon","frame-solar","frame-eclipse"],themes=["theme-nebula","theme-emerald","theme-royal"];
 let guest="",state=null,filter="all",busy=false,queued=false;
 const fmt=n=>Number(n).toLocaleString("de-DE");
 function player(create){let p=JSON.parse(localStorage.getItem(key)||"null");if(!p||!/^[a-f0-9]{64}$/.test(p.player||"")){if(!create)return "";p={player:Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join(""),nickname:"",enabled:false};localStorage.setItem(key,JSON.stringify(p))}return p.player}
 function make(tag,cls,content){const e=document.createElement(tag);if(cls)e.className=cls;if(content!==undefined)e.textContent=content;return e}
 function render(){
  list.replaceChildren();if(!state)return;
  $("shopBalance").textContent=fmt(state.balance);$("profileWalletBalance").textContent=fmt(state.balance);
  const items=state.items.filter(i=>filter==="all"||(filter==="owned"?i.owned:i.category===filter));
  if(!items.length){list.append(make("p","shop-empty","Noch keine Artikel in dieser Auswahl."));return}
  for(const item of items){
   if(!frames.includes(item.id)&&!themes.includes(item.id))continue;
   const card=make("article","shop-item");const preview=make("div","shop-preview");preview.dataset.item=item.id;
   if(item.category==="frame"){const a=make("span","avatar shop-avatar","G");a.dataset.shopFrame=item.id;preview.append(a)}
   else {const sample=make("div","shop-theme-sample");sample.append(make("i"),make("i"),make("i"));preview.append(sample)}
   const title=make("strong","shop-item-title",item.title),price=make("span","shop-price",item.equipped?"Aktiv":item.owned?"Im Besitz":"💎 "+fmt(item.price));
   const btn=make("button",item.equipped?"secondary":"primary",item.equipped?"Ablegen":item.owned?"Anlegen":"Kaufen");btn.type="button";btn.disabled=busy||(!item.owned&&state.balance<item.price);
   btn.addEventListener("click",()=>{if(!item.owned&&!window.confirm(item.title+" für "+fmt(item.price)+" Kristalle kaufen?"))return;void request(item.equipped?"unequip":item.owned?"equip":"buy",item)});
   card.append(preview,title,price,btn);list.append(card);
  }
 }
 async function request(action="state",item=null,create=true){
  if(busy){if(action==="state")queued=true;return}
  let id;try{id=player(create)}catch{status.textContent="Browserspeicher nicht verfügbar.";return}
  if(!id)return;busy=true;render();status.textContent=action==="state"?"Lade Shop …":"Bitte warten …";
  const requestGuest=guest;
  try{
   const r=await fetch("/api/galaxy-shop",{method:"POST",headers:{"content-type":"application/json","x-galaxy-runner":"1"},body:JSON.stringify({action,player:id,guest:requestGuest,item:item?.id,category:item?.category}),signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.items)||!Number.isFinite(Number(v.balance)))throw Error();
   state=v;document.documentElement.dataset.shopTheme=themes.includes(v.theme)?v.theme:"";
   if(requestGuest===guest&&v.frameProof)window.dispatchEvent(new CustomEvent("galaxy-shop-proof",{detail:{proof:v.frameProof}}));
   const messages={purchased:"Gekauft! Du kannst den Artikel jetzt anlegen.",owned:"Bereits in deinem Besitz.",insufficient:"Nicht genug Kristalle.",not_owned:"Dieser Artikel gehört dir noch nicht."};
   status.textContent=messages[v.outcome]||(action==="equip"?"Ausgerüstet.":action==="unequip"?"Abgelegt.":"");
  }catch{status.textContent="Shop momentan nicht erreichbar. Bitte erneut öffnen."}
  finally{busy=false;render();if(queued){queued=false;void request("state",null,false)}}
 }
 open.onclick=()=>{if(!dialog.open){dialog.showModal();void request()}};
 $("shopClose").onclick=()=>dialog.close();
 dialog.addEventListener("close",()=>open.focus());
 dialog.querySelectorAll("[data-shop-filter]").forEach(b=>b.onclick=()=>{filter=b.dataset.shopFilter;dialog.querySelectorAll("[data-shop-filter]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));render()});
 window.addEventListener("galaxy-shop-user",e=>{guest=e.detail.id;void request("state",null,false)});
 $("runnerDialog")?.addEventListener("close",()=>{if(dialog.open)void request()});
 window.dispatchEvent(new Event("galaxy-shop-ready"));
})();
