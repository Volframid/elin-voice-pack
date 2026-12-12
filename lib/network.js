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
    try{const game=mod.clientMod && mod.clientMod.game;status=game?global.voiceStatus(game):null;}catch(error){mod.warn('Could not read voice status: '+error.message);}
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
        const status=mod.globalMod.voiceStatus(game);
        return mod.command.message('Active: '+status.activeLabel+' | Selected: '+status.selectedLabel+(status.pending?' | Pending next game launch.':' | Up to date.'));
      }
      mod.command.message('Commands: voice | voice status | voice select voice-10');
    }catch(error){mod.command.message('Voice selection failed: '+error.message);}
  };
  mod.command.add(['voice','elinvoice'],command);
  const handle = mod.hook('S_LOGIN', mod.majorPatchVersion >= 114 ? 15 : 14, { filter: { fake: false }, order: 1000 }, event => {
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
    if (override) {
      if (typeof event.appearance === 'bigint') event.appearance = event.appearance & ~(255n << 48n) | 4n << 48n;
      else event.appearance.voice = 4;
    }
    const state = { characterVoice: voice, clientVoice: override ? 4 : voice, templateId: event.templateId, voiceMatchesPack: ready && elin && (voice === 4 || override), localVoiceOverride: override, elin };
    state.compositeInstalled = ready;
    try { mod.globalMod.reportPlayer(state); } catch (error) { mod.warn('Could not save character voice diagnostics: ' + error.message); }
    if (voice === null) mod.command.message('Voice selection could not be read; diagnostics saved.');
    else if (state.voiceMatchesPack) mod.command.message((mod.globalMod.activeVoice || 'Elin voice')+' active locally.');
    else if (elin && ready) mod.command.message('Unsupported voice slot ' + voice + '. Your character voice was left unchanged.');
    // This incoming login packet goes only to the client. Never send an appearance change to the server.
    if (override) return true;
  });
  this.destructor = () => {if(desktop)desktop.close();mod.command.remove(['voice','elinvoice']);mod.unhook(handle);};
};
module.exports.voiceOf = voiceOf;
