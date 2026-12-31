'use strict';
const fs=require('fs'),path=require('path'),install=require('./profiles'),assertGameClosed=require('./process-guard'),auto=require('./auto');
const root=path.resolve(__dirname,'..');
module.exports=function GlobalMod(mod){
  this.installed=false;const installedRoots=new Set(),patchChecks=new Map();
  const stopCheck=game=>{
    const stop=patchChecks.get(game);
    if(stop){patchChecks.delete(game);stop();}
  };
  const diagnostic={moduleVersion:require('../module.json').version,method:'selectable-composite-mapping',stage:'starting'};
  const record=(stage,details)=>{
    if(stage==='composite-routes-installed' || (stage==='existing-installation-verified' && !details.pending)){
      delete diagnostic.error;delete diagnostic.installationState;
    }
    Object.assign(diagnostic,details||{},{stage,time:new Date().toISOString()});
    try{fs.mkdirSync(path.join(root,'data'),{recursive:true});fs.writeFileSync(path.join(root,'data/diagnostics.json'),JSON.stringify(diagnostic,null,2)+'\n');}
    catch(error){mod.warn('Could not save voice diagnostics: '+error.message);}
  };
  this.reportPlayer=state=>record('character-voice-observed',state);
  this.voiceStatus=game=>install.status(root,game);
  this.selectedVoice=()=>install.selection(root);
  this.chooseVoice=id=>install.select(root,id);
  this.voiceChoices=install.catalog.map(spec=>({id:spec.profile,label:spec.label}));
  this.installClient=(gameRoot,check=assertGameClosed)=>{
    const result=install.apply(root,gameRoot,check);
    const game=path.resolve(gameRoot);
    if(result.status==='shared')installedRoots.delete(game);else installedRoots.add(game);
    this.installed=true;
    this.activeVoice=result.label;
    try{auto.remember(root,path.resolve(gameRoot));}catch(error){mod.warn('Could not remember the detected client: '+error.message);}
    record(result.changed?'composite-routes-installed':'existing-installation-verified',{routes:result.routes,profile:result.profile,pending:false});
    mod.log(result.label+(result.changed?' applied for the detected TERA client; 44 routes verified.':' verified; no game files changed.'));
    return {installed:true,changed:result.changed,profile:result.profile};
  };
  this.inspectClient=info=>{
    if(!info||info.arch!=='x64')throw Error('Automatic voice setup requires the reviewed 64-bit client.');
    const game=auto.resolveGame(info.path);
    stopCheck(game);
    let proposal;
    try{proposal=install.inspect(root,game);}
    catch(error){
      this.installed=false;this.activeVoice=null;
      record('verification-stopped',{error:error.message,pending:true,profile:null,routes:0});
      throw error;
    }
    auto.remember(root,game);
    if(proposal.alreadyInstalled){
      if(proposal.installationState==='shared')installedRoots.delete(game);else installedRoots.add(game);
      this.installed=true;this.activeVoice=proposal.activeLabel;
      record('existing-installation-verified',{routes:44,profile:proposal.active,pending:proposal.pending});
    }
    else {
      this.installed=false;this.activeVoice=null;
      record('verification-pending',{profile:null,routes:0,pending:true,installationState:proposal.installationState});
      if(proposal.installationState==='recovering')mod.warn('Voice routes changed after setup. Finish updating, close TERA and restart Toolbox before launching the game.');
    }
    return {game,installed:proposal.alreadyInstalled && !(proposal.pending && info.protocolVersion==null)};
  };
  try{
    const clients=auto.read(root);
    if(!clients.length){record('waiting-for-toolbox-client');mod.log('Waiting for Toolbox to detect the TERA client automatically.');}
    for(const game of clients){
      let result;
      try{result=this.installClient(game);}
      catch(error){record('installation-stopped',{error:error.message});mod.warn('Voice setup deferred: '+error.message);continue;}
      if(result.profile==='voice-05' || typeof auto.watchPatch!=='function')continue;
      const deferred=error=>{
        stopCheck(game);
        mod.warn('Voice patch check deferred: '+error.message+' Finish updating and restart Toolbox before TERA.');
      };
      try{
        const stop=auto.watchPatch(game,()=>{
          stopCheck(game);
          assertGameClosed();
          const repaired=install.repairPatch(root,game,result.profile,assertGameClosed);
          if(!repaired)return;
          installedRoots.add(game);
          record('composite-routes-installed',{routes:repaired.routes,profile:result.profile,pending:false});
          mod.log('Game update detected. Restored '+repaired.routes+' voice routes.');
        },deferred);
        patchChecks.set(game,stop);
      }catch(error){deferred(error);}
    }
  }catch(error){record('installation-stopped',{error:error.message});mod.warn('Voice setup deferred: '+error.message);}
  this.destructor=()=>{
    for(const game of patchChecks.keys())stopCheck(game);
    for(const game of installedRoots){
      try{const result=install.restore(root,game,assertGameClosed);installedRoots.delete(game);record('restored',{byteIdentical:result.byteIdentical});mod.log('Voice mappings restored.');}
      catch(error){record('restore-pending',{error:error.message});mod.warn('Voice restoration pending: '+error.message+' After closing TERA, use voice-pack.cmd restore.');}
    }
    this.installed=installedRoots.size>0;
  };
};
