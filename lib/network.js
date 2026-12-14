'use strict';
function voiceOf(customize) {
  if (customize && Number.isInteger(customize.voice) && customize.voice >= 0 && customize.voice <= 255) return customize.voice;
  if (typeof customize === 'bigint') return Number(customize >> 48n & 255n);
  return null;
}
module.exports = function NetworkMod(mod) {
  let desktop=null;
  const panelState=()=>{
    const global=mod.globalMod,voices=global.voiceChoices;
    let current;
    try{
      const game=mod.clientMod&&mod.clientMod.game;
      if(game)current=global.voiceStatus(game);
    }catch(error){mod.warn('Could not read voice panel status: '+error.message);}
    if(!current){
      let selected=null;
      try{selected=global.selectedVoice?.() || null;}
      catch(error){mod.warn('Could not read saved voice: '+error.message);}
      current={selected,active:null,selectedLabel:voices.find(voice=>voice.id===selected)?.label || 'Not verified',activeLabel:'Not verified',pending:Boolean(selected)};
    }
    return Object.assign({version:require('../module.json').version,voices,verified:current.active!==null},current);
  };
  const showNative=()=>{
    const global=mod.globalMod;
    const status=panelState();
    const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const selected=status.selectedLabel;
    const body='<font size="24" color="#bda4ff">Elin Voice Pack</font><br><br>'+
      'Selected: '+escape(selected)+'<br>Active: '+escape(status.activeLabel)+'<br><br>'+
      global.voiceChoices.map(voice=>'<p><a href="admincommand:/@voice select '+voice.id+';">'+escape(voice.label)+(status.selected===voice.id?' [Selected]':'')+'</a></p>').join('')+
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
        let status;
        try{status=mod.globalMod.voiceStatus(game);}
        catch(error){return mod.command.message('Voice not verified. '+error.message);}
        if(status.installationState==='recovering')return mod.command.message('Voice not verified. Close TERA and restart Toolbox after launcher updates. Selected: '+status.selectedLabel);
        return mod.command.message('Active: '+status.activeLabel+' | Selected: '+status.selectedLabel+(status.pending?' | Pending next game launch.':' | Up to date.')+' | Voice corrections: '+corrections);
      }
      mod.command.message('Commands: voice | voice status | voice select voice-10');
    }catch(error){mod.command.message('Voice selection failed: '+error.message);}
  };
  mod.command.add(['voice','elinvoice'],command);
  let self=null, corrections=0;
  const handles=[];
  function setSlot(event){
    if(typeof event.appearance==='bigint')event.appearance=(event.appearance & ~(255n<<48n)) | (4n<<48n);
    else event.appearance.voice=4;
  }
  function reset(){self=null;corrections=0;}
  function refresh(event,transform){
    if(!self || !mod.clientMod?.installed)return;
    if(transform){
      if(event.templateId!==self.template || ![0,1,3].includes(event.type))return;
      // gameId can identify the copied character. Prefer the owner when known.
      const ownerKnown=self.server>0 && self.player>0 && event.serverId>0 && event.playerId>0;
      if(ownerKnown ? event.serverId!==self.server || event.playerId!==self.player
                    : event.gameId!==self.id || event.type!==0)return;
    }else if(event.gameId!==self.id)return;
    const before=voiceOf(event.appearance);
    if(before===null || before>22 || before===4)return;
    setSlot(event);
    if(++corrections===1){
      try{mod.globalMod.reportPlayer({firstCorrection:{source:transform?'S_UNICAST_TRANSFORM_DATA':'S_USER_CHANGE_FACE_CUSTOM',type:transform?event.type:null,before,after:4}});}
      catch(error){mod.warn('Could not save voice correction: '+error.message);}
    }
    return true;
  }
  if(mod.majorPatchVersion===100){
    const options={filter:{fake:false},order:1000};
    handles.push(mod.hook('S_RETURN_TO_LOBBY',1,options,reset));
    handles.push(mod.hook('S_UNICAST_TRANSFORM_DATA',6,options,event=>refresh(event,true)));
    handles.push(mod.hook('S_USER_CHANGE_FACE_CUSTOM',2,options,event=>refresh(event,false)));
  }
  const handle = mod.hook('S_LOGIN', mod.majorPatchVersion >= 114 ? 15 : 14, { filter: { fake: false }, order: 1000 }, event => {
    reset();
    // S_LOGIN.14 calls its Customize field appearance (not customize).
    const voice = voiceOf(event.appearance);
    const elin = Number.isInteger(event.templateId) && Math.floor(event.templateId / 100) === 110;
    let client;
    try { client = mod.clientMod; } catch (_) {}
    const ready = client ? Boolean(client.installed) : Boolean(mod.globalMod && mod.globalMod.installed);
    // Character creation offers PCFemale_Voice00 through Voice22. Only the
    // destination is fixed at 04. Leave unknown or muted voice IDs unchanged.
    const supported = voice !== null && voice >= 0 && voice <= 22;
    const override = ready && elin && supported && voice !== 4;
    if (override) setSlot(event);
    if (ready && elin && supported && event.gameId)
      self={id:event.gameId,template:event.templateId,server:event.serverId,player:event.playerId};
    const state = { characterVoice: voice, clientVoice: override ? 4 : voice, templateId: event.templateId, voiceMatchesPack: ready && elin && (voice === 4 || override), localVoiceOverride: override, elin };
    state.compositeInstalled = ready;
    state.firstCorrection = null;
    try { mod.globalMod.reportPlayer(state); } catch (error) { mod.warn('Could not save character voice diagnostics: ' + error.message); }
    if (voice === null) mod.command.message('Voice selection could not be read; diagnostics saved.');
    else if (state.voiceMatchesPack) mod.command.message((mod.globalMod.activeVoice || 'Elin voice')+' active locally.');
    else if (elin && ready) mod.command.message('Unsupported voice slot ' + voice + '. Your character voice was left unchanged.');
    // This incoming login packet goes only to the client. Never send an appearance change to the server.
    if (override) return true;
  });
  this.destructor = () => {if(desktop)desktop.close();mod.command.remove(['voice','elinvoice']);mod.unhook(handle);for(const id of handles)mod.unhook(id);};
};
module.exports.voiceOf = voiceOf;
