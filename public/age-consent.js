"use strict";
// Shared, local self-declaration (not identity or age verification).
(() => {
    const KEY="mini-age-confirmed-v1", TTL=30*24*60*60*1000;
    let memory=0, storageUnavailable=false;
    function valid(value,now=Date.now()){
        return Number.isSafeInteger(value)&&value>0&&value<=now&&now-value<TTL;
    }
    function has(){
        let value=memory;
        if(!storageUnavailable){
            try{value=Number(localStorage.getItem(KEY));}
            catch{storageUnavailable=true;}
        }
        return valid(value);
    }
    function confirmAge(){
        memory=Date.now();
        try{localStorage.setItem(KEY,String(memory));storageUnavailable=false;}
        catch{storageUnavailable=true;}
    }
    function clear(){
        memory=0;
        try{localStorage.removeItem(KEY);storageUnavailable=false;}
        catch{storageUnavailable=true;}
    }
    window.MiniAgeConsent=Object.freeze({has,confirm:confirmAge,clear});
})();
