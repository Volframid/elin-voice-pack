'use strict';
function voiceOf(customize) {
  if (customize && Number.isInteger(customize.voice) && customize.voice >= 0 && customize.voice <= 255) return customize.voice;
  if (typeof customize === 'bigint') return Number(customize >> 48n & 255n);
  return null;
}
module.exports = function NetworkMod(mod) {
  let desktop=null;
  let native;
  try{native=mod.clientMod?.nativeVoice;}
  catch{mod.warn('Client voice context unavailable. Voice routing paused.');return;}
  const slot=native?native.slot:4;
  const panelState=()=>{
    const global=mod.globalMod,voices=global.voiceChoices;
    let current;
    try{
      const game=mod.clientMod&&mod.clientMod.game;
      if(game)current=global.voiceStatus(game,native);
      else{
        const selected=typeof global.selectedVoice==='function'?global.selectedVoice():null;
        current={selected,active:null,selectedLabel:(voices.find(voice=>voice.id===selected)||{}).label,activeLabel:'Not verified',pending:Boolean(selected)};
      }
    }catch(error){mod.warn('Could not read voice panel status: '+error.message);current={active:null,selected:null,activeLabel:'Not verified',selectedLabel:'Choose a voice',pending:false};}
    return Object.assign({version:require('../module.json').version,voices,verified:current.active!==null},current);
  };
  const showNative=()=>{
    const global=mod.globalMod;
    let status;
    try{const game=mod.clientMod && mod.clientMod.game;status=game?global.voiceStatus(game,native):null;}catch(error){mod.warn('Could not read voice status: '+error.message);}
    const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const selected=status?status.selectedLabel:'Voice 10';
    const body='<font size="24" color="#bda4ff">Elin Voice Pack</font><br><br>'+
      'Selected: '+escape(selected)+'<br>Active: '+escape(status?status.activeLabel:(global.activeVoice || 'Not verified'))+'<br><br>'+
      global.voiceChoices.map(voice=>'<p><a href="admincommand:/@voice select '+voice.id+';">'+escape(voice.label)+(status && status.selected===voice.id?' [Selected]':'')+'</a></p>').join('')+
      '<br>Changes apply at the next game launch. No game files are changed while playing.<br>Start Toolbox before TERA.';
    mod.toClient('S_ANNOUNCE_UPDATE_NOTIFICATION',1,{id:0,title:'Elin Voice Pack',body});
  };
  const showPanel=()=>{
    if(!desktop)desktop=require('./panel')(mod,{state:panelState,select:id=>mod.globalMod.chooseVoice(id),fallback:showNative});
    if(!desktop.show())showNative();
  };
  const command=(action='ui',id)=>{
    try{
      if(['ui','gui','panel'].includes(action))return showPanel();
      if(action==='game')return showNative();
      if(action==='select'){
        mod.globalMod.chooseVoice(id);
        const voice=mod.globalMod.voiceChoices.find(item=>item.id===id);
        mod.command.message(voice.label+' selected. Applies at the next game launch. Start Toolbox before TERA.');
        return showPanel();
      }
      if(action==='status'){
        const game=mod.clientMod && mod.clientMod.game;
        if(!game)return mod.command.message('Waiting for a verified TERA client.');
        const status=mod.globalMod.voiceStatus(game,native);
        return mod.command.message('Files: '+status.activeLabel+' | Selected: '+status.selectedLabel+(status.pending?' | Pending next game launch.':' | Last: '+lastSource));
      }
      mod.command.message('Commands: voice | voice status | voice select voice-10');
    }catch(error){mod.command.message('Voice selection failed: '+error.message);}
  };
  mod.command.add(['voice','elinvoice'],command);
  let self=null,lobbyChanges=0,lastSource='none';
  function installed(){
    try {const client=mod.clientMod;return Boolean(client?client.installed:mod.globalMod?.installed);}
    catch {return false;}
  }
  function route(event){
    const voice=voiceOf(event.appearance);
    if(voice===null || voice>22 || voice===slot)return;
    if(typeof event.appearance==='bigint')event.appearance=(event.appearance & ~(255n<<48n)) | (BigInt(slot)<<48n);
    else event.appearance.voice=slot;
    return true;
  }
  function report(data){
    try{mod.globalMod.reportPlayer({...data,lobbyChanges,lastSource});}
    catch(error){mod.warn('Could not save character voice diagnostics: '+error.message);}
  }
  const handles=[];
  function on(name,version,callback){
    handles.push(mod.hook(name,version,{filter:{fake:false},order:1000},callback));
  }
  function reset(){self=null;lobbyChanges=0;lastSource='none';}
  on('S_LOGIN',mod.majorPatchVersion>=114?15:14,event=>{
    self=null;lastSource='login';
    const voice=voiceOf(event.appearance),ready=installed();
    const elin=Number.isInteger(event.templateId)&&Math.floor(event.templateId/100)===110;
    const override=Boolean(ready&&elin&&route(event));
    const matched=ready&&elin&&(voice===slot||override);
    if(matched&&event.gameId)self={id:event.gameId,template:event.templateId};
    report({characterVoice:voice,clientVoice:override?slot:voice,templateId:event.templateId,voiceMatchesPack:matched,localVoiceOverride:override,elin,compositeInstalled:ready&&!native,nativeSlot:native?slot:null});
    if(voice===null)mod.command.message('Voice selection could not be read; diagnostics saved.');
    else if(matched)mod.command.message((native?.label||mod.globalMod.activeVoice||'Elin voice')+' mapped to local slot '+String(slot).padStart(2,'0')+'.');
    else if(elin&&ready)mod.command.message('Unsupported voice slot '+voice+'. Your character voice was left unchanged.');
    else if(elin)mod.command.message('Voice files not verified. Close TERA and start Toolbox before relaunching.');
    if(override)return true;
  });
  // The Asura patch 100 client can cache the voice before S_LOGIN.
  if(mod.majorPatchVersion===100){
    on('S_RETURN_TO_LOBBY',1,reset);
    on('S_GET_USER_LIST',18,event=>{
      if(event.first)reset();
      if(!installed())return;
      let changed=false;
      for(const ch of event.characters){
        if(ch.race===4&&ch.gender===1&&route(ch)){lobbyChanges++;changed=true;}
      }
      if(changed)return true;
    });
    for(const [name,version] of [['S_USER_CHANGE_FACE_CUSTOM',2],['S_UNICAST_TRANSFORM_DATA',6]]){
      on(name,version,event=>{
        if(!self||event.gameId!==self.id||!installed())return;
        if(name==='S_UNICAST_TRANSFORM_DATA'&&(event.type!==0||event.templateId!==self.template))return;
        if(route(event)){lastSource=name;report({});return true;}
      });
    }
  }
  this.destructor=()=>{reset();if(desktop)desktop.close();mod.command.remove(['voice','elinvoice']);for(const handle of handles)mod.unhook(handle);};
};
module.exports.voiceOf = voiceOf;
