'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),mapper=require('./mapper');
const spec=require('./routes.json');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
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
  }
  return bytes;
}
function paths(root,gameRoot) {
  const game=path.resolve(gameRoot),cooked=path.join(game,'S1Game','CookedPC');
  if (!fs.existsSync(path.join(game,'Binaries','TERA.exe'))) throw Error('Configured TERA client not found.');
  const id=hash(Buffer.from(game.toLowerCase())).slice(0,16),data=path.join(root,'data','clients',id);
  return { game,cooked,data,mapper:path.join(cooked,'CompositePackageMapper.dat'),asset:path.join(cooked,spec.container+'.gpk'),state:path.join(data,'installation.json'),backup:path.join(data,'CompositePackageMapper.original.dat') };
}
function writeAtomic(file,bytes) {
  const temp=file+'.elin-voice.tmp';
  if(fs.existsSync(temp)) throw Error('Unfinished voice transaction exists: '+temp);
  fs.writeFileSync(temp,bytes,{flag:'wx'});
  try { fs.renameSync(temp,file); } catch(error) { try{fs.unlinkSync(temp);}catch(_){} throw error; }
}
function stateAt(p) { return fs.existsSync(p.state)?JSON.parse(fs.readFileSync(p.state)):null; }
function plan(root,gameRoot) {
  const source=readSource(root),p=paths(root,gameRoot),original=fs.readFileSync(p.mapper),state=stateAt(p);
  if(state && state.game!==p.game) throw Error('Installation state belongs to another game folder.');
  if(state && state.status==='prepared' && hash(original)===state.patchedHash) {
    if(!fs.existsSync(p.backup)||hash(fs.readFileSync(p.backup))!==state.originalHash || !fs.existsSync(p.asset)||hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Prepared installation has lost its verified backup or source container.');
    return {p,source,original,patched:original,alreadyInstalled:true,state};
  }
  if(state && state.status==='installed') {
    const current=mapper.parse(original);
    for(const row of spec.routes) if(current.duplicates.has(row.original.target) || !mapper.equalRow(current.rows.get(row.original.target),row.replacement)) throw Error('Installed voice routes were changed by another tool.');
    if(!fs.existsSync(p.backup)||hash(fs.readFileSync(p.backup))!==state.originalHash || !fs.existsSync(p.asset)||hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Installation backup or container is missing/changed.');
    return {p,source,original,patched:original,alreadyInstalled:true,state};
  }
  if(fs.existsSync(p.asset)) throw Error('Voice container name is already in use. Restore the previous installation first.');
  const patched=mapper.replace(original,spec.routes.map(r=>r.original),spec.routes.map(r=>r.replacement));
  return {p,source,original,patched,alreadyInstalled:false,state};
}
function apply(root,gameRoot,assertGameClosed) {
  const proposal=plan(root,gameRoot),{p,source,original,patched}=proposal;
  // Recognition is read-only: an already verified installation needs no process guard.
  if(proposal.alreadyInstalled) return {status:'installed',changed:false,game:p.game,routes:44};
  assertGameClosed();
  fs.mkdirSync(p.data,{recursive:true});
  const oldState=proposal.state;
  // A previous restored generation is retained; never overwrite an unverified backup.
  if(fs.existsSync(p.backup)) {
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
  const state={version:1,game:p.game,status:'prepared',originalHash:hash(original),patchedHash:hash(patched),sourceHash:spec.sourceSha256,time:new Date().toISOString()};
  writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'));
  let assetCreated=false;
  try {
    assertGameClosed();
    fs.writeFileSync(p.asset,source,{flag:'wx'});assetCreated=true;
    if(hash(fs.readFileSync(p.asset))!==spec.sourceSha256) throw Error('Container copy verification failed.');
    assertGameClosed();
    if(hash(fs.readFileSync(p.mapper))!==hash(original)) throw Error('Mapper changed during installation.');
    writeAtomic(p.mapper,patched);
    if(hash(fs.readFileSync(p.mapper))!==state.patchedHash) throw Error('Installed mapper verification failed.');
    state.status='installed'; writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'));
    return {status:'installed',changed:true,game:p.game,routes:44};
  } catch(error) {
    // Restore only our exact write. Never replace a concurrent third-party change.
    const currentHash=hash(fs.readFileSync(p.mapper));
    if(currentHash===state.patchedHash) writeAtomic(p.mapper,original);
    if(hash(fs.readFileSync(p.mapper))===state.originalHash) {
      if(assetCreated && fs.existsSync(p.asset) && hash(fs.readFileSync(p.asset))===spec.sourceSha256) fs.unlinkSync(p.asset);
      state.status='restored';writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'));
    }
    throw error;
  }
}
function restore(root,gameRoot,assertGameClosed) {
  assertGameClosed();const p=paths(root,gameRoot),state=stateAt(p);
  if(!state || state.status==='restored') return {status:'restored',changed:false};
  if(state.game!==p.game || !fs.existsSync(p.backup)) throw Error('Verified voice backup not found.');
  const original=fs.readFileSync(p.backup),current=fs.readFileSync(p.mapper);
  if(hash(original)!==state.originalHash) throw Error('Voice backup integrity check failed.');
  let restored;
  if(hash(current)===state.originalHash) restored=current;
  else if(hash(current)===state.patchedHash) restored=original;
  else restored=mapper.replace(current,spec.routes.map(r=>r.replacement),spec.routes.map(r=>r.original));
  assertGameClosed();if(hash(fs.readFileSync(p.mapper))!==hash(current)) throw Error('Mapper changed during restoration.');
  if(!restored.equals(current)) writeAtomic(p.mapper,restored);
  // Remove only our exact container after its routes have been restored.
  const stillReferenced=[...mapper.parse(restored).rows.values()].some(row=>row.filename===spec.container);
  if(!stillReferenced && fs.existsSync(p.asset) && hash(fs.readFileSync(p.asset))===spec.sourceSha256) fs.unlinkSync(p.asset);
  state.status='restored';state.time=new Date().toISOString();writeAtomic(p.state,Buffer.from(JSON.stringify(state,null,2)+'\n'));
  return {status:'restored',changed:true,byteIdentical:restored.equals(original)};
}
module.exports={plan,apply,restore,paths,readSource};
