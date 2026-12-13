'use strict';
const fs=require('fs'),path=require('path'),install=require('./profiles'),assertGameClosed=require('./process-guard'),auto=require('./auto');
const root=path.resolve(__dirname,'..');
module.exports=function GlobalMod(mod){
  this.installed=false;const installedRoots=new Set();
  const diagnostic={moduleVersion:'0.6.6',method:'selectable-composite-mapping',stage:'starting'};
  const record=(stage,details)=>{
    if(stage==='composite-routes-installed' || (stage==='existing-installation-verified' && !details.pending)){
      delete diagnostic.error;
    }
    Object.assign(diagnostic,details||{},{stage,time:new Date().toISOString()});
    try{fs.mkdirSync(path.join(root,'data'),{recursive:true});fs.writeFileSync(path.join(root,'data/diagnostics.json'),JSON.stringify(diagnostic,null,2)+'\n');}
    catch(error){mod.warn('Could not save voice diagnostics: '+error.message);}
  };
  this.reportPlayer=state=>record('character-voice-observed',state);
  this.voiceStatus=(game,native)=>{
    if(!native)return install.status(root,game);
    const selected=install.selection(root);
    return {active:native.profile,activeLabel:native.label,selected,selectedLabel:install.catalog.find(s=>s.profile===selected).label,pending:selected!==native.profile};
  };
  this.selectedVoice=()=>install.selection(root);
  this.chooseVoice=id=>install.select(root,id);
  this.voiceChoices=install.catalog.map(spec=>({id:spec.profile,label:spec.label}));
  function nativeClient(game,voice,startup){
    let status=install.status(root,game);
    if(status.installationState!=='original'){
      if(status.installationState==='untracked')throw Error('Untracked legacy voice files need recovery before native voice setup.');
      if(!startup)throw Error('Close TERA and restart Toolbox to restore the original voice files.');
      install.restore(root,game,assertGameClosed);
      status=install.status(root,game);
      if(status.installationState!=='original')throw Error('Original voice files could not be verified.');
    }
    installedRoots.delete(path.resolve(game));
    auto.remember(root,game);
    record('existing-installation-verified',{method:'native-client-slot',profile:voice.profile,nativeSlot:voice.slot,routes:0,pending:false});
    mod.log(voice.label+' verified in the native game archive.');
    return {game,installed:true,nativeVoice:voice};
  }
  this.installClient=(gameRoot,check=assertGameClosed)=>{
    const native=install.nativeVoice(root,gameRoot);
    if(native)return nativeClient(gameRoot,native,check===assertGameClosed);
    const result=install.apply(root,gameRoot,check);installedRoots.add(path.resolve(gameRoot));this.installed=true;
    this.activeVoice=result.label;
    try{auto.remember(root,path.resolve(gameRoot));}catch(error){mod.warn('Could not remember the detected client: '+error.message);}
    record(result.changed?'composite-routes-installed':'existing-installation-verified',{routes:result.routes,profile:result.profile,pending:false});
    mod.log(result.label+(result.changed?' applied for the detected TERA client; 44 routes verified.':' verified; no game files changed.'));
    return {installed:true,changed:result.changed};
  };
  this.inspectClient=info=>{
    if(!info||info.arch!=='x64')throw Error('Automatic voice setup requires the reviewed 64-bit client.');
    const game=auto.resolveGame(info.path),native=install.nativeVoice(root,game);
    if(native)return nativeClient(game,native,false);
    const proposal=install.inspect(root,game);
    auto.remember(root,game);
    if(proposal.alreadyInstalled){installedRoots.add(game);this.installed=true;this.activeVoice=proposal.activeLabel;record('existing-installation-verified',{routes:44,profile:proposal.active,pending:proposal.pending});}
    return {game,installed:proposal.alreadyInstalled && !(proposal.pending && info.protocolVersion==null)};
  };
  try{
    const clients=auto.read(root);
    if(!clients.length){record('waiting-for-toolbox-client');mod.log('Waiting for Toolbox to detect the TERA client automatically.');}
    for(const game of clients){try{this.installClient(game);}catch(error){record('installation-stopped',{error:error.message});mod.warn('Voice setup deferred: '+error.message);}}
  }catch(error){record('installation-stopped',{error:error.message});mod.warn('Voice setup deferred: '+error.message);}
  this.destructor=()=>{
    for(const game of installedRoots){
      try{const result=install.restore(root,game,assertGameClosed);installedRoots.delete(game);record('restored',{byteIdentical:result.byteIdentical});mod.log('Voice mappings restored.');}
      catch(error){record('restore-pending',{error:error.message});mod.warn('Voice restoration pending: '+error.message+' After closing TERA, use voice-pack.cmd restore.');}
    }
    this.installed=installedRoots.size>0;
  };
};
