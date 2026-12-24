"use strict";
// Per-connection token buckets, no persistent identifiers or database writes.
function createRateGuard(now=()=>Date.now()){
    const make=(capacity,perMinute)=>({capacity,perMinute,tokens:capacity,at:now()});
    const all=make(120,240), start=make(6,12), report=make(5,5);
    function take(bucket){
        const t=now();
        bucket.tokens=Math.min(bucket.capacity,bucket.tokens+Math.max(0,t-bucket.at)*bucket.perMinute/60000);
        bucket.at=t;
        if(bucket.tokens<1)return false;
        bucket.tokens-=1;return true;
    }
    let violations=0,lastNotice=-Infinity;
    return function check(type){
        const allowed=take(all)&&(type!=="start"||take(start))&&(type!=="report"||take(report));
        if(allowed){violations=Math.max(0,violations-1);return "allow";}
        if(++violations>=20)return "close";
        const t=now();
        if(t-lastNotice>=5000){lastNotice=t;return "warn";}
        return "ignore";
    };
}
module.exports={createRateGuard};
