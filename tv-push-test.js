"use strict";
const crypto=require("node:crypto");
const createPilot=require("./push-pilot");
module.exports=function mountTVTest(app){
    const pilot=createPilot(),expected=Buffer.from("583e9d08af760553fa254447aba37207eb8640edb1ca4ccc5ae10bbb003459d8","hex");
    let at=0,attempts=0;
    function authorize(req,res){
        res.setHeader("Cache-Control","no-store");
        res.setHeader("X-Robots-Tag","noindex, nofollow");
        if(req.get("origin")&&req.get("origin")!=="https://galaxy-chatroulette.de") {res.status(403).json({error:"Nur auf der Hauptdomain testen."});return false;}
        const now=Date.now();if(now-at>=60000){at=now;attempts=0;}
        if(++attempts>35){res.status(429).json({error:"Bitte eine Minute warten."});return false;}
        const code=req.body&&req.body.code;
        if(typeof code!=="string"||code.length!==12||!crypto.timingSafeEqual(expected,crypto.createHash("sha256").update(code).digest())){res.status(403).json({error:"Testcode falsch."});return false;}
        return true;
    }
    app.post("/tvtest/key",(req,res)=>{if(authorize(req,res))res.json({key:pilot.key});});
    app.post("/tvtest/send",(req,res)=>{
        if(!authorize(req,res))return;
        const error=pilot.schedule("private-tv-test",req.body.endpoint,()=>{});
        if(error)return res.status(400).json({error});
        return res.json({ok:true});
    });
};
