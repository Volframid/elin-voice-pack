'use strict';
const auto=require('./auto');
module.exports=function ClientMod(mod){
  const client=mod.clientInterface;let ready=!!(client&&client.info&&client.info.protocolVersion!=null),attempted=false,detected=null;
  this.installed=false;const onReady=()=>{ready=true;};
  if(client)client.on('ready',onReady);
  try{detected=mod.globalMod.inspectClient(client&&client.info);this.game=detected.game;this.nativeVoice=detected.nativeVoice;this.installed=detected.installed;}
  catch(error){mod.warn('Voice setup skipped for this client: '+error.message);}
  this.install=()=>{
    if(!detected||this.nativeVoice||attempted||ready||!client||client.info.protocolVersion!=null)return;
    attempted=true;
    try{
      const context={pid:client.info.pid,bin:client.info.path,isReady:()=>ready||client.info.protocolVersion!=null};
      this.installed=mod.globalMod.installClient(detected.game,()=>auto.guardFresh(detected.game,context)).installed;
    }catch(error){this.installed=false;mod.warn('Automatic voice setup deferred: '+error.message);}
  };
  this.destructor=()=>{ready=true;if(client)client.removeListener('ready',onReady);};
};
