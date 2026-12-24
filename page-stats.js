"use strict";
const { randomUUID } = require("node:crypto");
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit" });
function berlinDay(ts) {
  const p=Object.fromEntries(dayFmt.formatToParts(ts).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
}
function previousDay(day) {
  const d=new Date(day+"T12:00:00Z");
  d.setUTCDate(d.getUTCDate()-1);
  return d.toISOString().slice(0,10);
}
function createPersistentPages({url,token,apikey,fetchImpl=globalThis.fetch,now=Date.now,instance=randomUUID(),analytics=false}) {
  const enabled=typeof token==="string" && /^[a-f0-9]{64}$/.test(token);
  const started=berlinDay(now()), totals=new Map(), ack=new Map();
  let snapshot=null, lastSync=null, failed=false, inflight=null, retryAt=0, failures=0;
  const countryTotals=new Map(), countryAck=new Map();
  const peaks={video:0,text:0,total:0}, peakAck={video:0,text:0,total:0};
  function recordCountry(day,country) {
    if(!analytics) return;
    const label=typeof country==="string" && country.length<=80 && /^[\p{L}\p{M} .,'’()\/-]+$/u.test(country) && !["Lokal / Unbekannt","Lädt...","-"].includes(country) ? country : "Unbekannt";
    const key=JSON.stringify([day,label]);
    countryTotals.set(key,(countryTotals.get(key)||0)+1);
  }
  function observeOnline(video,text) {
    if(!analytics || ![video,text].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000))return;
    peaks.video=Math.max(peaks.video,video);peaks.text=Math.max(peaks.text,text);peaks.total=Math.max(peaks.total,video+text);
  }
  function record(day=berlinDay(now())) { totals.set(day,(totals.get(day)||0)+1); }
  function delta(day) { return Math.max(0,(totals.get(day)||0)-(ack.get(day)||0)); }
  function sumDelta(filter) { let n=0; for(const key of totals.keys()) if(filter(key)) n+=delta(key); return n; }
  function checked(s) {
    return s && /^\d{4}-\d{2}-\d{2}$/.test(s.day) &&
      (s.firstDay===null || /^\d{4}-\d{2}-\d{2}$/.test(s.firstDay)) &&
      ["today","yesterday","month","total"].every(k=>Number.isSafeInteger(s[k])&&s[k]>=0) && (!analytics || (Array.isArray(s.history)&&s.history.length===30&&Array.isArray(s.countries)&&s.peaks&&["video","text","total"].every(k=>Number.isSafeInteger(s.peaks[k])&&s.peaks[k]>=0)));
  }
  async function sync(force=false) {
    if(!enabled) return false;
    if(inflight) return inflight;
    const day=berlinDay(now());
    const batch=Object.fromEntries([...totals].filter(([d,n])=>n>(ack.get(d)||0)).slice(0,31));
    if(!snapshot) batch[day]=totals.get(day)||0;
    const countryBatch=analytics?[...countryTotals].filter(([key,n])=>n>(countryAck.get(key)||0)).slice(0,500).map(([key,count])=>{const [day,country]=JSON.parse(key);return {day,country,count};}):[];
    const peakBatch={...peaks};
    const peakDirty=analytics&&Object.keys(peaks).some(k=>peaks[k]>peakAck[k]);
    if(!force && now()<retryAt) return false;
    if(!force && snapshot?.day===day && !Object.keys(batch).length && !countryBatch.length && !peakDirty && (!analytics || now()-lastSync<300000)) return true;
    const work=async()=>{
      try {
        const res=await fetchImpl(url,{method:"POST",headers:{"Content-Type":"application/json","apikey":apikey,"x-galaxy-stats-token":token},body:JSON.stringify({instance,counts:batch,...(analytics?{countries:countryBatch,peaks:peakBatch}:{})}),signal:AbortSignal.timeout(8000)});
        if(!res.ok) throw new Error("storage HTTP "+res.status);
        const data=await res.json();
        if(!checked(data)) throw new Error("invalid storage response");
        for(const [d,n] of Object.entries(batch)) ack.set(d,Math.max(ack.get(d)||0,n));
        for(const entry of countryBatch) {const key=JSON.stringify([entry.day,entry.country]);countryAck.set(key,Math.max(countryAck.get(key)||0,entry.count));}
        for(const k of Object.keys(peakAck))peakAck[k]=Math.max(peakAck[k],peakBatch[k]);
        snapshot=data; lastSync=now(); failed=false; failures=0; retryAt=0;
        return true;
      } catch {
        if(!failed) console.warn("Page statistics storage temporarily unavailable; counts queued.");
        failed=true; failures++;
        retryAt=now()+Math.min(60000,10000*2**Math.min(3,failures-1));
        return false;
      }
    };
    inflight=work().finally(()=>{inflight=null;});
    return inflight;
  }
  function analyticsView(ts) {
    if(!analytics)return {};
    const day=berlinDay(ts), known=new Map((snapshot?.history||[]).map(r=>[r.day,r.visits]));
    const history=[]; let d=day;
    for(let i=0;i<30;i++){
      const n=known.get(d);
      history.unshift({day:d,visits:Number.isSafeInteger(n)?n+delta(d):totals.has(d)?delta(d):null});
      d=previousDay(d);
    }
    const countries=new Map((snapshot?.countries||[]).map(r=>[r.country,r.visits]));
    const since=history[0].day;
    let first= snapshot?.countryStart||null;
    for(const [key,n] of countryTotals){
      const [d,country]=JSON.parse(key);
      if(!first||d<first)first=d;
      if(d<since||d>day)continue;
      countries.set(country,(countries.get(country)||0)+Math.max(0,n-(countryAck.get(key)||0)));
    }
    const savedPeaks=snapshot?.peaks;
    return {analytics:{history,countries:[...countries].map(([country,visits])=>({country,visits})).filter(r=>r.visits>0).sort((a,b)=>b.visits-a.visits||a.country.localeCompare(b.country)),countryStart:first,peaks:{video:Math.max(peaks.video,savedPeaks?.video||0),text:Math.max(peaks.text,savedPeaks?.text||0),total:Math.max(peaks.total,savedPeaks?.total||0),startedAt:savedPeaks?.startedAt||null}}};
  }
  function view(ts=now()) {
    const day=berlinDay(ts), yesterday=previousDay(day), month=day.slice(0,7);
    if(!snapshot) {
      let total=0, monthly=0;
      for(const [d,n] of totals) {total+=n;if(d.startsWith(month))monthly+=n;}
      return {today:totals.get(day)||0,yesterday:started>yesterday?null:totals.get(yesterday)||0,month:monthly,total,
        todayPartial:started===day,yesterdayPartial:started===yesterday,storage:enabled?(failed?"offline":"pending"):"disabled",lastSync:null,firstDay:null,...analyticsView(ts)};
    }
    const dailyBase=d=>d===snapshot.day?snapshot.today:d===previousDay(snapshot.day)?snapshot.yesterday:0;
    const first=snapshot.firstDay||started;
    return {
      today:dailyBase(day)+delta(day),
      yesterday:first>yesterday?null:(snapshot.day<yesterday?null:dailyBase(yesterday)+delta(yesterday)),
      month:(snapshot.day.startsWith(month)?snapshot.month:0)+sumDelta(d=>d.startsWith(month)),
      total:snapshot.total+sumDelta(()=>true),
      todayPartial:first===day,yesterdayPartial:first===yesterday,
      storage:failed?"offline":"live",lastSync:new Date(lastSync).toISOString(),firstDay:first,...analyticsView(ts)
    };
  }
  return {record,recordCountry,observeOnline,sync,view,enabled};
}
module.exports={createPersistentPages,berlinDay,previousDay};
