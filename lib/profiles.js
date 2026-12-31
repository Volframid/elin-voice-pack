'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),legacy=require('./composite-install'),mapper=require('./mapper');
const original={profile:'voice-05',label:'Voice 05 - Original'};
const catalog=[original,...[6,10,16,18,19,22].map(n=>require('./profiles/voice-'+String(n).padStart(2,'0')+'.json'))];
const choices=new Map(catalog.map(spec=>[spec.profile,spec]));
const profiles=new Map(catalog.filter(spec=>spec!==original).map(spec=>[spec.profile,legacy.forSpec(spec)]));
for(const engine of profiles.values()){
  const rows=engine.spec.routes,baseline=new Map(legacy.spec.routes.map(row=>[row.original.target,row.original]));
  if(rows.length!==baseline.size || new Set(rows.map(row=>row.original.target)).size!==baseline.size || rows.some(row=>!mapper.equalRow(row.original,baseline.get(row.original.target))))throw Error('Voice profiles do not share the reviewed original routes.');
}
const byHash=new Map([[legacy.spec.sourceSha256,legacy],...Array.from(profiles.values(),engine=>[engine.spec.sourceSha256,engine])]);
const defaultProfile='voice-10';
function selection(root){
  const file=path.join(root,'data','selection.json');
  if(!fs.existsSync(file))return defaultProfile;
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!value || value.version!==1 || !choices.has(value.profile))throw Error('Unknown saved voice selection.');
  return value.profile;
}
function select(root,id){
  if(!choices.has(id))throw Error('Unknown voice. Open the voice panel to choose a supported profile.');
  const file=path.join(root,'data','selection.json');
  let previous;
  try{previous=selection(root);}catch(error){if(!(error instanceof SyntaxError) && error.message!=='Unknown saved voice selection.')throw error;}
  if(previous===id && fs.existsSync(file))return false;
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.'+process.pid+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
  let fd=fs.openSync(temp,'wx');
  try{
    fs.writeFileSync(fd,JSON.stringify({version:1,profile:id},null,2)+'\n');fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
    fs.renameSync(temp,file);
  }catch(error){if(fd!==null)fs.closeSync(fd);try{fs.unlinkSync(temp);}catch(_){}throw error;}
  return true;
}
function installedEngine(root,game){
  const file=legacy.paths(root,game).state;
  if(!fs.existsSync(file))return null;
  const state=JSON.parse(fs.readFileSync(file,'utf8'));
  if(state.game!==path.resolve(game))throw Error('Installation state belongs to another game folder.');
  if(state.status==='restored')return null;
  if(!['prepared','installed','recovering','restoring'].includes(state.status))throw Error('Unknown voice installation state.');
  const engine=byHash.get(state.sourceHash);
  if(!engine)throw Error('The installed voice profile could not be verified.');
  return engine;
}
function ledgerView(root,game){
  const selected=selection(root),current=installedEngine(root,game);
  const state=current?JSON.parse(fs.readFileSync(current.paths(root,game).state)).status:'original';
  if(!current){
    const untracked=legacy.planUntracked(root,game);
    if(untracked)return {selected,active:untracked.mapped?'legacy-jp18':original.profile,installationState:'untracked',selectedLabel:choices.get(selected).label,activeLabel:untracked.mapped?'Previous Japanese pack':original.label,pending:true};
    // Custom profiles validate the entire mapper in plan(), including shared installs.
    if(!profiles.has(selected))assertOriginal(root,game);
  }
  const active=state==='installed'?(current.spec.profile || 'legacy-jp18'):state==='original'?original.profile:null;
  return {selected,active,installationState:state,selectedLabel:choices.get(selected).label,activeLabel:active?(current?(current.spec.label || 'Previous Japanese pack'):original.label):'Pending recovery',pending:selected!==active};
}
function assertOriginal(root,game){
  const bytes=fs.readFileSync(legacy.paths(root,game).mapper),data=mapper.parse(bytes);mapper.assertUniqueGroups(data);
  for(const route of legacy.spec.routes){if(data.duplicates.has(route.original.target) || !mapper.equalRow(data.rows.get(route.original.target),route.original))throw Error('The original Elin voice routes could not be verified.');}
  return bytes;
}
function clearRetiredContainer(root,game,guard){
  const p=legacy.paths(root,game);
  if(!fs.existsSync(p.asset))return false;
  const ledger=fs.readFileSync(p.state),state=JSON.parse(ledger);
  if(state.version!==1 || state.status!=='restored' || state.game!==p.game || state.sourceHash!==legacy.spec.sourceSha256)throw Error('Retired JP18 installation record could not be verified.');
  const backup=fs.readFileSync(p.backup),asset=fs.readFileSync(p.asset);
  if(crypto.createHash('sha256').update(backup).digest('hex')!==state.originalHash || crypto.createHash('sha256').update(asset).digest('hex')!==legacy.spec.sourceSha256)throw Error('Retired JP18 backup or container could not be verified.');
  const baseline=assertOriginal(root,game);
  if(mapper.references(mapper.parse(baseline),legacy.spec.container))throw Error('Retired JP18 container is still referenced.');
  guard();
  if(!fs.readFileSync(p.mapper).equals(baseline) || !fs.readFileSync(p.state).equals(ledger) || !fs.readFileSync(p.backup).equals(backup) || !fs.readFileSync(p.asset).equals(asset))throw Error('Retired JP18 installation changed during cleanup.');
  fs.unlinkSync(p.asset);
  return true;
}
function inspect(root,game){
  const selected=profiles.get(selection(root)),current=installedEngine(root,game);
  const view=ledgerView(root,game);
  if(view.installationState==='untracked')return Object.assign(view,{alreadyInstalled:false});
  if(!current && !selected)return Object.assign(view,{alreadyInstalled:true});
  const proposal=(current || selected).plan(root,game);
  if(proposal.shared){
    const active=(current || selected).spec;
    return {...view,active:active.profile,activeLabel:active.label,installationState:'shared',pending:view.selected!==active.profile,alreadyInstalled:true};
  }
  if(proposal.recovery){
    return {...view,active:null,activeLabel:'Not verified - recovery required',installationState:'recovering',pending:true,alreadyInstalled:false};
  }
  return Object.assign(view,{alreadyInstalled:proposal.alreadyInstalled});
}
function status(root,game){
  // Verify the current mapper and container rather than trusting a previous install.
  const {alreadyInstalled,...view}=inspect(root,game);
  return view;
}
function apply(root,game,guard){
  const desired=profiles.get(selection(root));let current=installedEngine(root,game);
  // No active profile or retired container to remove. The installer already
  // verifies the source, destination and original routes before any write.
  if(desired && !current && !fs.existsSync(legacy.paths(root,game).asset)){
    const result=desired.apply(root,game,guard);
    return {...result,profile:desired.spec.profile,label:desired.spec.label};
  }
  // Validate the requested asset before removing any existing, verified profile.
  if(desired)desired.readSource(root);
  if(desired && current!==desired){
    const p=desired.paths(root,game),data=mapper.parse(fs.readFileSync(p.mapper));mapper.assertUniqueGroups(data);
    if(fs.existsSync(p.asset) || mapper.references(data,desired.spec.container))throw Error('Selected voice container name is already in use.');
  }
  if(!current && legacy.adoptUntracked(root,game,guard))current=installedEngine(root,game);
  if(current && (current!==desired || ['prepared','restoring'].includes(JSON.parse(fs.readFileSync(current.paths(root,game).state)).status))){
    guard();current.restore(root,game,guard);
  }
  const retiredRemoved=clearRetiredContainer(root,game,guard);
  if(!desired){assertOriginal(root,game);return {status:'original',changed:Boolean(current)||retiredRemoved,game:path.resolve(game),routes:44,profile:original.profile,label:original.label};}
  const result=desired.apply(root,game,guard);
  return Object.assign(result,{changed:result.changed||retiredRemoved,profile:desired.spec.profile,label:desired.spec.label});
}
// Only repair the already selected voice. A normal uninstall, a pending
// profile switch or a different Toolbox's installation must remain untouched.
function repairPatch(root,game,profile,guard){
  const engine=profiles.get(profile);
  if(!engine || selection(root)!==profile)return null;
  const p=engine.paths(root,game);
  if(!fs.existsSync(p.asset)||!fs.existsSync(p.state)||fs.existsSync(legacy.paths(root,game).asset))return null;
  return engine.repairPatch(root,game,guard);
}
function restore(root,game,guard){const current=installedEngine(root,game);return current?current.restore(root,game,guard):{status:'restored',changed:false};}
module.exports={catalog,defaultProfile,selection,select,status,inspect,apply,repairPatch,restore,paths:legacy.paths};
