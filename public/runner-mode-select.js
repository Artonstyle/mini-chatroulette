"use strict";
if(window.parent!==window)document.getElementById("back").addEventListener("click",e=>{e.preventDefault();window.parent.postMessage({type:"galaxy-runner-close"},location.origin)});
