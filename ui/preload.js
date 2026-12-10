'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const channel='cem-elin-voice-panel-v1';
let presentation=0,reported=false;
ipcRenderer.on(channel,(_,type,value)=>{if(type==='presentation'){presentation=value;reported=false;}});
function interaction(event){
  if(!event.isTrusted||reported)return;
  reported=true;ipcRenderer.send(channel,'interacted',{presentation});
}
for(const event of ['pointerdown','keydown','wheel'])window.addEventListener(event,interaction,{capture:true,passive:true});
contextBridge.exposeInMainWorld('elinVoice',{
  send(type,value){if(['init','select','close','minimize'].includes(type))ipcRenderer.send(channel,type,value);},
  listen(callback){const listener=(_,type,value)=>{if(['state','notice','presentation'].includes(type))callback(type,value);};ipcRenderer.on(channel,listener);return ()=>ipcRenderer.removeListener(channel,listener);}
});
