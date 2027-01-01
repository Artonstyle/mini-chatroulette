// Same server-to-server authentication as Galaxy's existing protected storage functions.
const expected = "1b36d4d7f6a612e1ceb400bf3f64fd1290dc4b76d99bc860e1a1ea24bc8c3520";
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return json({error:"method"},405);
 const token=req.headers.get("x-galaxy-stats-token")||"";
 if(!/^[a-f0-9]{64}$/.test(token))return json({error:"unauthorized"},401);
 const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
 let diff=0;for(let i=0;i<32;i++)diff|=digest[i]^parseInt(expected.slice(i*2,i*2+2),16);
 if(diff)return json({error:"unauthorized"},401);
 try{
 const raw=await req.text();if(raw.length>2500)return json({error:"too large"},413);
 const body=JSON.parse(raw);
 if(!["list","history","adjust"].includes(body.action))return json({error:"invalid action"},400);
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),url=Deno.env.get("SUPABASE_URL");
 if(!key||!url)return json({error:"unavailable"},503);
 const r=await fetch(url+"/rest/v1/rpc/galaxy_runner_wallet_admin",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({p_action:body.action,p_data:body.data||{}}),signal:AbortSignal.timeout(7000)});
 return r.ok?json(await r.json()):json({error:"storage rejected"},503);
 }catch{return json({error:"storage unavailable"},503);}
});

