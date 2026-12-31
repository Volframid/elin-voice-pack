'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),mapper=require('./mapper');
const legacySpec=require('./routes.json');
const requireGameClosed=require('./process-guard');
const verifyNativePackage=require('./native-verify');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function forSpec(spec) {
function readSource(root) {
  const bytes=fs.readFileSync(path.join(root,spec.source));
  if (hash(bytes)!==spec.sourceSha256 || bytes.length!==spec.sourceBytes) throw Error('Original voice container integrity check failed.');
  const count=bytes.readUInt32LE(bytes.length-12),table=bytes.readUInt32LE(bytes.length-16),end=bytes.readUInt32LE(bytes.length-40);
  if (count!==44 || spec.routes.length!==count || table+count*4>bytes.length) throw Error('Invalid composite footer.');
  for(let i=0;i<count;i++) {
    const start=bytes.readUInt32LE(table+i*4),stop=i+1<count?bytes.readUInt32LE(table+(i+1)*4):end,row=spec.routes[i];
    if(stop<=start || stop>end || start!==row.replacement.offset || stop-start!==row.replacement.size || bytes.readUInt32LE(start)!==0x9e2a83c1 || bytes.readUInt16LE(start+4)!==897) throw Error('Invalid composite package range.');
    const length=bytes.readInt32LE(start+12);
    if(length<5 || length>512 || start+16+length>stop || bytes.toString('ascii',start+16,start+16+length)!=='MOD:'+row.original.target) throw Error('Composite target mismatch.');
    const summary=start+16+length,headerSize=bytes.readInt32LE(start+8);
    if(summary+68>stop || headerSize<summary-start+68 || headerSize>stop-start)throw Error('Invalid GPK header size.');
    // +8 is TotalHeaderSize. The independent x64 post-Depends offset is -1
    // for these reviewed packages; treating both as one value corrupts the GPK.
    if(bytes.readInt32LE(summary+32)!==-1 || [36,40,44].some(offset=>bytes.readInt32LE(summary+offset)!==0))throw Error('Unsupported GPK summary offsets.');
    const generationCount=bytes.readInt32LE(summary+64),last=summary+68+(generationCount-1)*12;
    if(generationCount<1 || generationCount>16 || last+12>start+headerSize)throw Error('Invalid GPK generation table.');
    if(bytes.readInt32LE(last)!==bytes.readInt32LE(summary+12) || bytes.readInt32LE(last+4)!==bytes.readInt32LE(summary+4))throw Error('Invalid GPK generation counts.');
    verifyNativePackage(bytes,start,stop);
  }
  return bytes;
}
function paths(root,gameRoot) {
  const game=path.resolve(gameRoot),cooked=path.join(game,'S1Game','CookedPC');
  if (!fs.existsSync(path.join(game,'Binaries','TERA.exe'))) throw Error('Configured TERA client not found.');
  const id=hash(Buffer.from(game.toLowerCase())).slice(0,16),data=path.join(root,'data','clients',id);
  return { game,cooked,data,mapper:path.join(cooked,'CompositePackageMapper.dat'),asset:path.join(cooked,spec.container+'.gpk'),state:path.join(data,'installation.json'),backup:path.join(data,'CompositePackageMapper.original.dat') };
}
// Keep this synchronous transaction ordered. Only a failed ledger rename waits.
function sameFile(temp,created){
  const now=fs.lstatSync(temp,{bigint:true});
  return now.isFile()&&now.dev===created.dev&&now.ino===created.ino&&now.birthtimeNs===created.birthtimeNs;
}
function commitLedger(temp,file,bytes,check,created){
  // Keep five attempts, allowing up to two seconds for a transient Windows lock.
  const delays=[50,150,450,1350];
  for(let attempt=0;;attempt++){
    try{return fs.renameSync(temp,file);}
    catch(error){
      if(attempt===delays.length||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,delays[attempt]);
    check();
    if(!sameFile(temp,created)||!fs.readFileSync(temp).equals(bytes))
      throw Error('Voice ledger temporary file changed during retry.');
  }
}
function writeAtomic(file,bytes,exclusive=false,recheck=null) {
  const previousTemp=file+'.elin-voice.tmp';
  if(fs.existsSync(previousTemp)) throw Error('Unfinished voice transaction exists: '+previousTemp);
  const temp=file+'.elin-voice.'+process.pid+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
  // Opening outside the cleanup block never removes another writer's EEXIST file.
  let fd=fs.openSync(temp,'wx'),created;
  try {
    created=fs.fstatSync(fd,{bigint:true});
    fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
    if(exclusive){fs.linkSync(temp,file);fs.unlinkSync(temp);}
    else if(recheck)commitLedger(temp,file,bytes,recheck,created);
    else fs.renameSync(temp,file);
  }
  catch(error) { if(fd!==null)try{fs.closeSync(fd);}catch(_){}try{if(created&&sameFile(temp,created))fs.unlinkSync(temp);}catch(_){}throw error; }
}
function stateAt(p) { return fs.existsSync(p.state)?JSON.parse(fs.readFileSync(p.state)):null; }
function hasOriginalRoutes(data) {
  return spec.routes.every(row=>!data.duplicates.has(row.original.target) && mapper.equalRow(data.rows.get(row.original.target),row.original));
}
function originalBaseline(bytes) {
  // A partially applied module update can still have the 1.0.1 mapper.
  if(typeof mapper.replaceIntoUnusedGroup!=='function'){
    const data=mapper.parse(bytes);mapper.assertUniqueGroups(data);
    if(mapper.references(data,spec.container))throw Error('Voice container is still referenced by a mapper group.');
    return mapper.replace(bytes,spec.routes.map(r=>r.original),spec.routes.map(r=>r.replacement));
  }
  // Validate the destination and build the replacement from one immutable input snapshot.
  return mapper.replaceIntoUnusedGroup(bytes,spec.routes.map(r=>r.original),spec.routes.map(r=>r.replacement),spec.container);
}
// Only absence is recoverable. A broken link, unreadable file or different
// container is a conflict, even when the launcher restored all original routes.
function recoveryAssetPresent(file) {
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return false;
  if(!stat.isFile() || stat.nlink!==1 || hash(fs.readFileSync(file))!==spec.sourceSha256)
    throw Error('Voice recovery container changed.');
  return true;
}
// A restored ledger may point to a copy reinstalled by another Toolbox.
// Only a fully known, standalone pack can be shared or recovered after a patch.
function checkSharedFiles(p) {
  if(fs.lstatSync(path.join(p.cooked,legacySpec.container+'.gpk'),{throwIfNoEntry:false}))
    throw Error('Retired voice container conflicts with shared installation.');
  for(const file of [p.backup,p.mapper,p.state]) {
    const stat=fs.lstatSync(file);
    if(!stat.isFile() || stat.nlink!==1)throw Error('Invalid shared voice file.');
  }
}
function sharedPlan(p,source,current,state) {
  checkSharedFiles(p);
  if(!recoveryAssetPresent(p.asset))throw Error('Shared voice container disappeared.');
  const sameGeneration=hash(current)===state.patchedHash;
  if(!sameGeneration && !(typeof mapper.matchesInstalledGroup==='function' &&
      mapper.matchesInstalledGroup(current,spec.routes.map(r=>r.replacement),spec.container))) {
    // Only an exact set of original routes into a vacant group is recoverable.
    return recoveryPlan(p,source,current,state);
  }
  const backup=fs.readFileSync(p.backup);
  if(hash(backup)!==state.originalHash)throw Error('Shared voice backup failed verification.');
  const expected=originalBaseline(backup);
  if(hash(expected)!==state.patchedHash || (sameGeneration && !current.equals(expected)))
    throw Error('Shared voice installation failed verification.');
  return {p,source,original:current,patched:current,state,shared:true,alreadyInstalled:true};
}
function recoveryPlan(p,source,original,state) {
  if(state.version!==1 || state.sourceHash!==spec.sourceSha256 || !/^[a-f0-9]{64}$/.test(state.originalHash) || !/^[a-f0-9]{64}$/.test(state.patchedHash)) throw Error('Voice recovery ledger integrity check failed.');
  const patched=originalBaseline(original),pending=state.status==='recovering',recovery=state.recovery;
  let previous;
  if(pending) {
    if(!recovery || recovery.originalHash!==hash(original) || recovery.patchedHash!==hash(patched) || !/^[a-f0-9]{64}$/.test(recovery.stateHash)) throw Error('Mapper changed during voice recovery.');
    previous=fs.readFileSync(p.backup+'.'+state.originalHash);
    const ledger=fs.readFileSync(p.state+'.'+recovery.stateHash),old=JSON.parse(ledger);
    const expectedStatus=recovery.fromRestored===true?'restored':recovery.fromPrepared===true?'prepared':'installed';
    if(recovery.fromPrepared && (recovery.fromRestored || !spec.profile || old.relinking!==true))
      throw Error('Invalid interrupted relink record.');
    if(expectedStatus==='restored' && (!spec.profile || recovery.absent!==false))throw Error('Invalid shared recovery record.');
    if(hash(ledger)!==recovery.stateHash || old.version!==1 || old.status!==expectedStatus || old.game!==p.game || old.originalHash!==state.originalHash || old.patchedHash!==state.patchedHash || old.sourceHash!==state.sourceHash) throw Error('Archived voice ledger integrity check failed.');
    const backupHash=hash(fs.readFileSync(p.backup));
    if(backupHash!==state.originalHash && backupHash!==recovery.originalHash) throw Error('Voice recovery backup was changed.');
  } else previous=fs.readFileSync(p.backup);
  if(hash(previous)!==state.originalHash || hash(originalBaseline(previous))!==state.patchedHash) throw Error('Voice recovery backup or ledger integrity check failed.');
  // Both baselines and the previous patch have been verified above. Another
  // Toolbox or the launcher may have already removed this exact voice pack.
  const fromRestored=state.status==='restored' || (pending && recovery.fromRestored===true);
  if(fromRestored)checkSharedFiles(p);
  const absent=!recoveryAssetPresent(p.asset);
  if(state.status==='restored' && absent)throw Error('Shared voice container disappeared.');
  if(pending && recovery.absent && !absent)throw Error('Voice container appeared during recovery.');
  return {p,source,original,patched,state,previous,absent,fromRestored,recovery:true,alreadyInstalled:false};
}
function recover(proposal,assertGameClosed,relink=false) {
  let expectedMapper=proposal.original;
  const {p,original,patched,previous}=proposal;let state=proposal.state;
  // A fresh-client guard permits an early TERA process. Recovery requires full closure.
  const check=()=>{
    assertGameClosed();
    if(assertGameClosed!==requireGameClosed)requireGameClosed();
    if(proposal.fromRestored || relink)checkSharedFiles(p);
    if(!fs.readFileSync(p.mapper).equals(expectedMapper) || JSON.stringify(stateAt(p))!==JSON.stringify(state)) throw Error('Mapper or ledger changed during voice recovery.');
    const backupHash=hash(fs.readFileSync(p.backup));
    if(backupHash!==state.originalHash && (state.status!=='recovering' || backupHash!==hash(original))) throw Error('Voice backup changed during recovery.');
    const present=recoveryAssetPresent(p.asset);
    if(proposal.absent && present)throw Error('Voice container appeared during recovery.');
    if(!proposal.absent && !present && (relink || state.status!=='recovering'))throw Error('Voice container disappeared before recovery.');
  };
  function save(file,bytes,immutable=false) {
    check();
    if(immutable && fs.existsSync(file)) {
      if(!fs.readFileSync(file).equals(bytes)) throw Error('Archived voice generation integrity check failed.');
      return;
    }
    // An abrupt partial write leaves only a unique private temp, never a corrupt
    // final archive. Retrying ignores abandoned temps without deleting them.
    const temp=file+'.elin-voice.'+process.pid+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
    let fd=fs.openSync(temp,'wx'),created;
    try {
      created=fs.fstatSync(fd,{bigint:true});
      fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
      check();
      if(immutable) {
        try {fs.linkSync(temp,file);}
        catch(error) {if(error.code!=='EEXIST'||!fs.readFileSync(file).equals(bytes))throw error;}
        fs.unlinkSync(temp);
      } else if(file===p.state)commitLedger(temp,file,bytes,check,created);
      else fs.renameSync(temp,file);
    } catch(error) {
      if(fd!==null)try{fs.closeSync(fd);}catch(_){}
      try{if(created&&sameFile(temp,created))fs.unlinkSync(temp);}catch(_){}
      throw error;
    }
  }
  if(proposal.absent && state.status==='installed' && previous.equals(original)) {
    // An exact external restore needs only a ledger correction. Avoid creating
    // an archive for every switch between Toolbox folders.
    const restored={...state,status:'restored'};
    save(p.state,Buffer.from(JSON.stringify(restored,null,2)+'\n'));
    return {status:'restored',changed:true,byteIdentical:true};
  }
  if(state.status!=='recovering') {
    const ledger=fs.readFileSync(p.state),stateHash=hash(ledger);
    save(p.backup+'.'+state.originalHash,previous,true);save(p.state+'.'+stateHash,ledger,true);
    const pending=Object.assign({},state,{status:'recovering',recovery:{originalHash:hash(original),patchedHash:hash(patched),stateHash,absent:proposal.absent}});
    if(proposal.fromRestored)pending.recovery.fromRestored=true;
    if(state.status==='prepared' && state.relinking===true)pending.recovery.fromPrepared=true;
    save(p.state,Buffer.from(JSON.stringify(pending,null,2)+'\n'));state=pending;
  }
  // Every stage is restartable: the archived ledger identifies the old baseline;
  // the pending ledger accepts either the old backup or the new verified baseline.
  if(hash(fs.readFileSync(p.backup))!==hash(original)) save(p.backup,original);
  check();
  if(!relink && !proposal.absent && recoveryAssetPresent(p.asset))fs.unlinkSync(p.asset);
  // Keep the old generation's timestamp with its retained metadata.
  const restored=Object.assign({},state,{status:'restored',originalHash:hash(original),patchedHash:hash(patched),previousGeneration:{originalHash:state.originalHash,patchedHash:state.patchedHash,sourceHash:state.sourceHash,stateHash:state.recovery.stateHash}});
  delete restored.recovery;delete restored.relinking;
  if(relink){
    // The GPK is already exact. Leave it in place. A prepared ledger lets the
    // regular installer resume safely on either side of the mapper rename.
    const prepared={...restored,status:'prepared',relinking:true,time:new Date().toISOString()};
    save(p.state,Buffer.from(JSON.stringify(prepared,null,2)+'\n'));state=prepared;
    save(p.mapper,patched);expectedMapper=patched;
    const installed={...restored,status:'installed',time:prepared.time};
    save(p.state,Buffer.from(JSON.stringify(installed,null,2)+'\n'));state=installed;
    check();
    return {status:'installed',changed:true,game:p.game,routes:spec.routes.length};
  }
  save(p.state,Buffer.from(JSON.stringify(restored,null,2)+'\n'));
  return {status:'restored',changed:true,byteIdentical:original.equals(previous)};
}
function plan(root,gameRoot) {
  const source=readSource(root),p=paths(root,gameRoot),original=fs.readFileSync(p.mapper),state=stateAt(p);
  if(state && state.game!==p.game) throw Error('Installation state belongs to another game folder.');
  if(state && state.status!=='restored' && state.sourceHash!==spec.sourceSha256) throw Error('Installation state belongs to another voice profile.');
  if(state && state.status==='restoring')return {p,source,original,state,restoration:true,alreadyInstalled:false};
  if(state && state.status==='recovering') return recoveryPlan(p,source,original,state);
  if(state && spec.profile && state.status==='prepared' && state.relinking===true && hash(original)!==state.patchedHash)
    return recoveryPlan(p,source,original,state);
  if(state && state.status==='prepared' && hash(original)===state.patchedHash) {
    if(!fs.existsSync(p.backup)||hash(fs.readFileSync(p.backup))!==state.originalHash || !fs.existsSync(p.asset)||hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Prepared installation has lost its verified backup or source container.');
    return {p,source,original,patched:original,alreadyInstalled:true,state};
  }
  if(state && state.status==='installed') {
    // A stale owner must not tear down another copy's newer, verified installation.
    if(spec.profile && state.version===1 && typeof mapper.matchesInstalledGroup==='function' &&
       hash(original)!==state.patchedHash && mapper.matchesInstalledGroup(original,spec.routes.map(r=>r.replacement),spec.container))
      return sharedPlan(p,source,original,state);
    const current=mapper.parse(original);
    if(hasOriginalRoutes(current)) return recoveryPlan(p,source,original,state);
    for(const row of spec.routes) if(current.duplicates.has(row.original.target) || !mapper.equalRow(current.rows.get(row.original.target),row.replacement)) throw Error('Installed voice routes were changed by another tool.');
    if(!fs.existsSync(p.backup)||hash(fs.readFileSync(p.backup))!==state.originalHash || !fs.existsSync(p.asset)||hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Installation backup or container is missing/changed.');
    return {p,source,original,patched:original,alreadyInstalled:true,state};
  }
  if(fs.lstatSync(p.asset,{throwIfNoEntry:false})) {
    if(spec.profile && state && state.version===1 && state.status==='restored' &&
       state.sourceHash===spec.sourceSha256 && typeof mapper.replaceIntoUnusedGroup==='function')
      return sharedPlan(p,source,original,state);
    throw Error('Voice container name is already in use. Restore the previous installation first.');
  }
  const patched=originalBaseline(original);
  return {p,source,original,patched,alreadyInstalled:false,state};
}
function planUntracked(root,gameRoot) {
  const p=paths(root,gameRoot);
  if(fs.existsSync(p.state) || !fs.existsSync(p.asset))return null;
  const source=readSource(root),asset=fs.readFileSync(p.asset);
  if(!asset.equals(source))throw Error('Untracked voice container could not be verified.');
  const current=fs.readFileSync(p.mapper),data=mapper.parse(current);mapper.assertUniqueGroups(data);
  const complete=key=>spec.routes.every(row=>!data.duplicates.has(row.original.target) && mapper.equalRow(data.rows.get(row.original.target),row[key]));
  const mapped=complete('replacement'),native=complete('original');
  if(!mapped && !native)throw Error('Untracked voice routes are incomplete or were changed by another tool.');
  let original=mapped?mapper.replace(current,spec.routes.map(row=>row.replacement),spec.routes.map(row=>row.original)):current;
  let patched=originalBaseline(original);
  if(mapped && !patched.equals(current))throw Error('Untracked voice routes could not be reconstructed exactly.');
  const backup=fs.existsSync(p.backup)?fs.readFileSync(p.backup):null;
  if(backup){
    const candidate=originalBaseline(backup);
    if(mapped?!candidate.equals(current):!backup.equals(current))throw Error('Existing untracked voice backup could not be verified.');
    original=backup;patched=candidate;
  }
  return {p,source,asset,current,original,patched,backup,mapped};
}
function adoptUntracked(root,gameRoot,assertGameClosed) {
  const proposal=planUntracked(root,gameRoot);if(!proposal)return false;
  const {p,asset,current,original,patched}=proposal;let expectedBackup=proposal.backup;
  const check=ledger=>{
    assertGameClosed();
    if(ledger?(!fs.existsSync(p.state)||!fs.readFileSync(p.state).equals(ledger)):fs.existsSync(p.state))throw Error('Voice installation record changed during adoption.');
    if(!fs.readFileSync(p.mapper).equals(current) || !fs.readFileSync(p.asset).equals(asset))throw Error('Voice resources changed during adoption.');
    if(expectedBackup?(!fs.existsSync(p.backup)||!fs.readFileSync(p.backup).equals(expectedBackup)):fs.existsSync(p.backup))throw Error('Voice backup changed during adoption.');
  };
  check();fs.mkdirSync(p.data,{recursive:true});
  if(!expectedBackup){check();writeAtomic(p.backup,original,true);expectedBackup=original;}
  const ledger=Buffer.from(JSON.stringify({version:1,game:p.game,status:proposal.mapped?'installed':'restored',originalHash:hash(original),patchedHash:hash(patched),sourceHash:spec.sourceSha256,adopted:true,reconstructedBaseline:!proposal.backup,time:new Date().toISOString()},null,2)+'\n');
  check();writeAtomic(p.state,ledger,true);check(ledger);
  return true;
}
function repairPatch(root,gameRoot,assertGameClosed) {
  const proposal=plan(root,gameRoot);
  if(!spec.profile || !proposal.recovery || proposal.absent || proposal.state.status==='recovering' || proposal.state.status==='prepared')return null;
  return recover(proposal,assertGameClosed,true);
}
function apply(root,gameRoot,assertGameClosed) {
  const proposal=plan(root,gameRoot),{p,source,original,patched}=proposal;
  // Recognition is read-only: an already verified installation needs no process guard.
  if(proposal.alreadyInstalled) return {status:proposal.shared?'shared':'installed',changed:false,game:p.game,routes:44};
  if(proposal.restoration){restore(root,gameRoot,assertGameClosed);return apply(root,gameRoot,assertGameClosed);}
  if(proposal.recovery) {
    if(spec.profile && !proposal.absent)return recover(proposal,assertGameClosed,true);
    recover(proposal,assertGameClosed);return apply(root,gameRoot,assertGameClosed);
  }
  assertGameClosed();
  fs.mkdirSync(p.data,{recursive:true});
  const oldState=proposal.state;
  let expectedLedger=JSON.stringify(oldState),retryConflict=false;
  function saveState(value,mapperHash){
    const serialized=JSON.stringify(value);
    writeAtomic(p.state,Buffer.from(JSON.stringify(value,null,2)+'\n'),false,()=>{
      retryConflict=true;
      assertGameClosed();
      if(JSON.stringify(stateAt(p))!==expectedLedger||hash(fs.readFileSync(p.mapper))!==mapperHash||
         hash(fs.readFileSync(p.backup))!==value.originalHash||
         (value.status==='installed'?hash(fs.readFileSync(p.asset))!==spec.sourceSha256:fs.existsSync(p.asset)))
        throw Error('Voice installation changed during ledger retry.');
      retryConflict=false;
    });
    expectedLedger=serialized;
  }
  // A previous restored generation is retained; never overwrite an unverified backup.
  if(!oldState && fs.existsSync(p.backup)){
    // A blocked first ledger commit can leave a backup of the verified original.
    // Accept only a standalone, byte-identical file. Never replace an unknown one.
    const stat=fs.lstatSync(p.backup);
    if(!stat.isFile()||stat.nlink!==1||fs.existsSync(p.state)||!fs.readFileSync(p.backup).equals(original))
      throw Error('Unverified voice backup exists.');
  } else if(fs.existsSync(p.backup)) {
    if(!oldState || oldState.status!=='restored' || hash(fs.readFileSync(p.backup))!==oldState.originalHash) throw Error('Unverified voice backup exists.');
    if(hash(original)!==oldState.originalHash) {
      // plan() already verified every owned route. Retain the older generation,
      // then take the current unrelated mappings as this installation's baseline.
      const previous=fs.readFileSync(p.backup),archived=p.backup+'.'+oldState.originalHash;
      assertGameClosed();
      if(!fs.readFileSync(p.mapper).equals(original)) throw Error('Mapper changed before backup generation rotation.');
      if(fs.existsSync(archived)) {
        if(hash(fs.readFileSync(archived))!==oldState.originalHash) throw Error('Archived voice backup integrity check failed.');
      } else fs.writeFileSync(archived,previous,{flag:'wx'});
      writeAtomic(p.backup,original);
    }
  } else fs.writeFileSync(p.backup,original,{flag:'wx'});
  if(hash(fs.readFileSync(p.backup))!==hash(original)) throw Error('Backup verification failed.');
  const state=Object.assign({},oldState,{version:1,game:p.game,status:'prepared',originalHash:hash(original),patchedHash:hash(patched),sourceHash:spec.sourceSha256,time:new Date().toISOString()});
  saveState(state,state.originalHash);
  let assetCreated=false;
  try {
    assertGameClosed();
    fs.writeFileSync(p.asset,source,{flag:'wx'});assetCreated=true;
    if(hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Container copy verification failed.');
    assertGameClosed();
    if(hash(fs.readFileSync(p.mapper))!==hash(original)) throw Error('Mapper changed during installation.');
    writeAtomic(p.mapper,patched);
    if(hash(fs.readFileSync(p.mapper))!==state.patchedHash) throw Error('Installed mapper verification failed.');
    state.status='installed'; saveState(state,state.patchedHash);
    return {status:'installed',changed:true,game:p.game,routes:44};
  } catch(error) {
    if(retryConflict)throw error;
    // Restore only our exact write. Never replace a concurrent third-party change.
    const currentHash=hash(fs.readFileSync(p.mapper));
    if(currentHash===state.patchedHash) writeAtomic(p.mapper,original);
    if(hash(fs.readFileSync(p.mapper))===state.originalHash) {
      if(assetCreated && fs.existsSync(p.asset) && hash(fs.readFileSync(p.asset))===spec.sourceSha256) fs.unlinkSync(p.asset);
      state.status='restored';saveState(state,state.originalHash);
    }
    throw error;
  }
}
function restore(root,gameRoot,assertGameClosed) {
  assertGameClosed();const p=paths(root,gameRoot),state=stateAt(p);
  if(!state || state.status==='restored') return {status:'restored',changed:false};
  if(state.game!==p.game || state.sourceHash!==spec.sourceSha256) throw Error('Installation state belongs to another client or voice profile.');
  if(state.game!==p.game || !fs.existsSync(p.backup)) throw Error('Verified voice backup not found.');
  const original=fs.readFileSync(p.backup),current=fs.readFileSync(p.mapper),currentHash=hash(current);
  if(state.status==='installed' && spec.profile && currentHash!==state.patchedHash &&
     typeof mapper.matchesInstalledGroup==='function' && mapper.matchesInstalledGroup(current,spec.routes.map(r=>r.replacement),spec.container))
    throw Error('This voice is shared. Restore it from the Toolbox that installed the current patch first.');
  const currentData=mapper.parse(current);mapper.assertUniqueGroups(currentData);
  const interruptedRelink=state.status==='prepared' && state.relinking===true && spec.profile;
  if(state.status==='recovering' || ((state.status==='installed' || interruptedRelink) && hasOriginalRoutes(currentData))) return recover(recoveryPlan(p,readSource(root),current,state),assertGameClosed);
  if(hash(original)!==state.originalHash) throw Error('Voice backup integrity check failed.');
  const resuming=state.status==='restoring',pending=state.restoring;
  if(resuming && (!pending || !/^[a-f0-9]{64}$/.test(pending.beforeHash) || !/^[a-f0-9]{64}$/.test(pending.afterHash) || ![pending.beforeHash,pending.afterHash].includes(currentHash)))throw Error('Mapper changed during pending voice restoration.');
  let restored;
  if(resuming && currentHash===pending.afterHash)restored=current;
  else if(currentHash===state.originalHash) restored=current;
  else if(currentHash===state.patchedHash) restored=original;
  else restored=mapper.replace(current,spec.routes.map(r=>r.replacement),spec.routes.map(r=>r.original));
  if(resuming && hash(restored)!==pending.afterHash)throw Error('Pending voice restoration integrity check failed.');
  const restoredData=mapper.parse(restored);
  if(!hasOriginalRoutes(restoredData) || mapper.references(restoredData,spec.container))throw Error('Original voice routes could not be restored.');
  let expected=JSON.stringify(state);
  const check=expectedHash=>{
    assertGameClosed();
    if(hash(fs.readFileSync(p.mapper))!==expectedHash || JSON.stringify(stateAt(p))!==expected || hash(fs.readFileSync(p.backup))!==state.originalHash)throw Error('Mapper, backup or ledger changed during restoration.');
  };
  check(currentHash);
  if(!resuming){
    state.status='restoring';state.restoring={beforeHash:currentHash,afterHash:hash(restored)};
    writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'),false,()=>check(currentHash));expected=JSON.stringify(state);
  }
  check(currentHash);
  if(!restored.equals(current)) writeAtomic(p.mapper,restored);
  check(hash(restored));
  // Remove only our exact container after its routes have been restored.
  const stillReferenced=mapper.references(restoredData,spec.container);
  if(!stillReferenced && fs.existsSync(p.asset) && hash(fs.readFileSync(p.asset))===spec.sourceSha256) fs.unlinkSync(p.asset);
  check(hash(restored));
  state.status='restored';delete state.restoring;delete state.relinking;state.time=new Date().toISOString();writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'),false,()=>check(hash(restored)));
  return {status:'restored',changed:true,byteIdentical:restored.equals(original)};
}
return {plan,planUntracked,adoptUntracked,apply,repairPatch,restore,paths,readSource,spec};
}
module.exports=Object.assign(forSpec(legacySpec),{forSpec});
