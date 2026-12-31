'use strict';
// All resource writes stay in owned temporary fixtures. Never opens a real game path.
const assert=require('assert').strict,fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto'),vm=require('vm'),Module=require('module'),cp=require('child_process');
const root=path.resolve(__dirname,'..'),mapper=require('../lib/mapper'),spec=require('../lib/routes.json');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'elin-recovery-')),tests=[];
let failures=0,serial=0;
function test(name,fn){try{fn();tests.push({name,passed:true});console.log('PASS '+name);}catch(e){failures++;tests.push({name,passed:false,error:e.stack});console.error('FAIL '+name+'\n'+e.stack);}}
function load(overrides={},closed=()=>{}){
  const file=path.join(root,'lib/composite-install.js'),native=Module.createRequire(file),module={exports:{}};
  const ownFs=Object.assign({},fs,overrides);
  const wrapper=vm.runInThisContext(Module.wrap(fs.readFileSync(file,'utf8')),{filename:file});
  wrapper(module.exports,name=>name==='fs'?ownFs:name==='./process-guard'?closed:native(name),module,file,path.dirname(file));
  return module.exports;
}
function fixture(){
  const local=path.join(temp,String(++serial)),game=path.join(local,'game');
  fs.mkdirSync(path.join(game,'Binaries'),{recursive:true});fs.writeFileSync(path.join(game,'Binaries/TERA.exe'),'fixture, never executable');
  fs.mkdirSync(path.join(game,'S1Game/CookedPC'),{recursive:true});fs.mkdirSync(path.join(local,'assets'),{recursive:true});
  fs.copyFileSync(path.join(root,spec.source),path.join(local,spec.source));
  const groups=new Map();
  for(const r of spec.routes.map(r=>r.original)){if(!groups.has(r.filename))groups.set(r.filename,[]);groups.get(r.filename).push(r);}
  groups.set('other',[{target:'Other.Export',name:'Other',offset:1,size:2},{target:'Duplicate.Export',name:'Duplicate',offset:4,size:5},{target:'Duplicate.Export',name:'Duplicate',offset:4,size:5}]);
  const bytes=mapper.encode(Buffer.from([...groups].map(([name,rows])=>name+'?'+rows.map(r=>[r.target,r.name,r.offset,r.size,''].join(',')+'|').join('')+'!').join(''),'latin1'));
  const install=load(),p=install.paths(local,game);fs.writeFileSync(p.mapper,bytes);
  return {local,game,p,bytes,install};
}
function currentBaseline(f){
  const old=mapper.parse(f.bytes).rows.get('Other.Export');
  const changed=mapper.replace(f.bytes,[old],[Object.assign({},old,{size:777})]);
  return mapper.encode(Buffer.concat([mapper.decode(changed),Buffer.from('new_ui?New.UI,New,123,456,|!','latin1')]));
}
function stale(){
  const f=fixture();f.install.apply(f.local,f.game,()=>{});f.oldState=fs.readFileSync(f.p.state);
  f.current=currentBaseline(f);fs.writeFileSync(f.p.mapper,f.current);return f;
}
function snapshot(f){const out={};for(const file of [f.p.mapper,f.p.asset,f.p.backup,f.p.state])out[file]=fs.existsSync(file)?hash(fs.readFileSync(file)):null;return out;}
function originalRoutes(bytes){const p=mapper.parse(bytes);for(const r of spec.routes)assert(mapper.equalRow(p.rows.get(r.original.target),r.original));}
function checkRecovered(f){
  assert(fs.readFileSync(f.p.mapper).equals(f.current));assert(fs.readFileSync(f.p.backup).equals(f.current));
  assert(fs.readFileSync(f.p.backup+'.'+hash(f.bytes)).equals(f.bytes));assert(!fs.existsSync(f.p.asset));
  const state=JSON.parse(fs.readFileSync(f.p.state));assert.equal(state.status,'restored');assert.equal(state.originalHash,hash(f.current));originalRoutes(f.current);
}
function appendGroup(file,name,records=''){fs.writeFileSync(file,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(file)),Buffer.from(name+'?'+records+'!','latin1')])));}
const isTemp=(target,file)=>typeof target==='string'&&target.startsWith(file+'.elin-voice.')&&target.endsWith('.tmp');
if(process.env.ELIN_CRASH_FIXTURE){
  const info=JSON.parse(process.env.ELIN_CRASH_FIXTURE),local=path.resolve(info.local),game=path.resolve(info.game);
  assert(local.startsWith(path.join(os.tmpdir(),'elin-recovery-'))&&game===path.join(local,'game'),'Crash worker only accepts an owned fixture');
  fs.rmdirSync(temp);const p=load().paths(local,game),opened=new Map(),exit=()=>process.exit(86);
  const install=load({
    openSync(file,...args){const fd=fs.openSync(file,...args);opened.set(fd,file);return fd;},
    writeFileSync(file,bytes,...args){
      const target=typeof file==='number'?opened.get(file):file;
      const state=isTemp(target,p.state)?JSON.parse(bytes):null,archive=isTemp(target,p.backup+'.'+JSON.parse(fs.readFileSync(p.state)).originalHash);
      if((info.point==='archive-partial'&&archive)||(info.point==='pending-partial'&&state&&state.status==='recovering')||(info.point==='backup-partial'&&isTemp(target,p.backup))||(info.point==='final-partial'&&state&&state.status==='restored')){fs.writeFileSync(file,bytes.slice(0,7),...args);exit();}
      fs.writeFileSync(file,bytes,...args);
      if((info.point==='archive'&&archive)||(info.point==='pending-temp'&&state&&state.status==='recovering')||(info.point==='backup-temp'&&isTemp(target,p.backup))||(info.point==='final-temp'&&state&&state.status==='restored'))exit();
    },
    renameSync(from,to){const state=to===p.state?JSON.parse(fs.readFileSync(from)):null;fs.renameSync(from,to);if((info.point==='pending-commit'&&state&&state.status==='recovering')||(info.point==='backup-commit'&&to===p.backup)||(info.point==='final-commit'&&state&&state.status==='restored'))exit();},
    unlinkSync(file){fs.unlinkSync(file);if(info.point==='asset-delete'&&file===p.asset)exit();}
  });
  install.restore(local,game,()=>{});process.exit(87);
}
try{
for(const patch of [false,true])test('missing Voice 10 after another Toolbox restores'+(patch?' and a launcher patch':''),()=>{
  const f=fixture(),voice=require('../lib/profiles/voice-10.json'),engine=load().forSpec(voice);
  const target=path.join(f.local,voice.source);fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.join(root,voice.source),target);
  const guard=()=>{},p=engine.paths(f.local,f.game);
  engine.apply(f.local,f.game,guard);
  const other=path.join(f.local,'other'),q=engine.paths(other,f.game);
  fs.mkdirSync(q.data,{recursive:true});fs.mkdirSync(path.dirname(path.join(other,voice.source)),{recursive:true});
  fs.copyFileSync(target,path.join(other,voice.source));
  for(const key of ['state','backup'])fs.copyFileSync(p[key],q[key]);
  engine.restore(other,f.game,guard);
  const baseline=patch?currentBaseline(f):f.bytes;
  if(patch)fs.writeFileSync(p.mapper,baseline);
  const before=snapshot({...f,p});
  assert(engine.plan(f.local,f.game).recovery);
  assert.deepEqual(snapshot({...f,p}),before);
  assert.throws(()=>load({},()=>{throw Error('game open');}).forSpec(voice).apply(f.local,f.game,guard),/game open/);
  assert.deepEqual(snapshot({...f,p}),before);
  assert(engine.apply(f.local,f.game,guard).changed);
  assert(engine.plan(f.local,f.game).alreadyInstalled);
  assert(!engine.apply(f.local,f.game,guard).changed);
  assert(fs.readFileSync(p.backup).equals(baseline));
  assert.equal(fs.existsSync(p.backup+'.'+hash(f.bytes)),patch);
  engine.restore(f.local,f.game,guard);
  assert(fs.readFileSync(p.mapper).equals(baseline));assert(!fs.existsSync(p.asset));
});
function sharedReset(id='10',patch=true){
  const f=fixture(),voice=require('../lib/profiles/voice-'+id+'.json'),engine=load().forSpec(voice);
  const p=engine.paths(f.local,f.game),target=path.join(f.local,voice.source);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,voice.source),target);
  engine.apply(f.local,f.game,()=>{});engine.restore(f.local,f.game,()=>{});
  const owner=path.join(f.local,'other'),alt=path.join(owner,voice.source);
  fs.mkdirSync(path.dirname(alt),{recursive:true});fs.copyFileSync(target,alt);
  engine.apply(owner,f.game,()=>{});
  const current=patch?currentBaseline(f):f.bytes;
  fs.writeFileSync(p.mapper,current);
  return {...f,voice,engine,owner,p,current};
}
for(const id of ['06','10','16','18','19','22'])for(const patch of [false,true]){
  test('shared reset recovers Voice '+id+(patch?' with newer unrelated routes':' on same generation'),()=>{
    const f=sharedReset(id,patch),guard=()=>{},before=snapshot(f);
    assert(f.engine.plan(f.local,f.game).recovery);
    assert.throws(()=>load({},()=>{throw Error('game open');}).forSpec(f.voice).apply(f.local,f.game,guard),/game open/);
    assert.deepEqual(snapshot(f),before);
    const originalAudio=fs.statSync(f.p.asset,{bigint:true});
    assert(f.engine.apply(f.local,f.game,guard).changed);
    assert.equal(fs.statSync(f.p.asset,{bigint:true}).mtimeNs,originalAudio.mtimeNs);
    assert.equal(fs.statSync(f.p.asset,{bigint:true}).ino,originalAudio.ino);
    assert(!f.engine.apply(f.local,f.game,()=>assert.fail('duplicate write')).changed);
    assert(fs.readFileSync(f.p.backup).equals(f.current));
    assert(fs.readFileSync(f.p.backup+'.'+hash(f.bytes)).equals(f.bytes));
    const live=mapper.parse(fs.readFileSync(f.p.mapper));
    for(const r of f.voice.routes)assert(mapper.equalRow(live.rows.get(r.original.target),r.replacement));
    if(patch){
      const saved=snapshot(f);
      assert.equal(f.engine.apply(f.owner,f.game,()=>assert.fail('stale owner writes')).status,'shared');
      assert.deepEqual(snapshot(f),saved);
    }
    f.engine.restore(f.local,f.game,guard);
    assert(fs.readFileSync(f.p.mapper).equals(f.current));assert(!fs.existsSync(f.p.asset));
    f.engine.apply(f.local,f.game,guard);fs.writeFileSync(f.p.mapper,f.bytes);
    assert(f.engine.apply(f.local,f.game,guard).changed);
    f.engine.restore(f.local,f.game,guard);assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
  });
}
for(const point of ['pending','backup','asset','final']){
  test('shared reset resumes after '+point+' commit',()=>{
    const f=sharedReset();
    const op=load({
      renameSync(from,to){
        fs.renameSync(from,to);
        const state=to===f.p.state?JSON.parse(fs.readFileSync(to)).status:null;
        if((point==='pending'&&state==='recovering')||(point==='final'&&state==='restored')||(point==='backup'&&to===f.p.backup))throw Error('simulated exit');
      },
      unlinkSync(file){fs.unlinkSync(file);if(point==='asset'&&file===f.p.asset)throw Error('simulated exit');}
    }).forSpec(f.voice);
    // Simulate a user choosing Original after an interrupted recovery as well
    // as an automatic relink. Only the restore path removes a verified GPK.
    if(point==='asset'||point==='final'){
      const pause=load({renameSync(from,to){fs.renameSync(from,to);if(to===f.p.state)throw Error('pause');}}).forSpec(f.voice);
      assert.throws(()=>pause.apply(f.local,f.game,()=>{}),/pause/);
      assert.throws(()=>op.restore(f.local,f.game,()=>{}),/simulated exit/);
    }else assert.throws(()=>op.apply(f.local,f.game,()=>{}),/simulated exit/);
    assert(fs.readFileSync(f.p.mapper).equals(f.current));
    f.engine.apply(f.local,f.game,()=>{});assert(f.engine.plan(f.local,f.game).alreadyInstalled);
    f.engine.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.current));
  });
}
test('shared recovery never trusts a changed archived restored ledger',()=>{
  const f=sharedReset(),op=load({renameSync(from,to){fs.renameSync(from,to);if(to===f.p.state)throw Error('interrupt');}}).forSpec(f.voice);
  assert.throws(()=>op.apply(f.local,f.game,()=>{}),/interrupt/);
  const pending=JSON.parse(fs.readFileSync(f.p.state));
  assert.equal(pending.recovery.fromRestored,true);
  fs.appendFileSync(f.p.state+'.'+pending.recovery.stateHash,' ');
  const before=snapshot(f);assert.throws(()=>f.engine.apply(f.local,f.game,()=>{}),/Archived/);
  assert.deepEqual(snapshot(f),before);
});
for(const point of ['prepared','mapper','installed']){
  test('guarded relink can restart after '+point+' commit',()=>{
    const f=sharedReset(),op=load({renameSync(from,to){
      fs.renameSync(from,to);
      if((point==='mapper'&&to===f.p.mapper)||(to===f.p.state&&JSON.parse(fs.readFileSync(to)).status===point))
        throw Error('interrupted');
    }}).forSpec(f.voice);
    assert.throws(()=>op.repairPatch(f.local,f.game,()=>{}),/interrupted/);
    assert(fs.readFileSync(f.p.asset).equals(f.engine.readSource(f.local)));
    assert(fs.readFileSync(f.p.backup).equals(f.current));
    f.engine.apply(f.local,f.game,()=>{});assert(f.engine.plan(f.local,f.game).alreadyInstalled);
    f.engine.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.current));
  });
}
for(const kind of ['mapper','ledger','backup','asset','legacy','game']){
  test('pre-game relink aborts when '+kind+' changes during a patch',()=>{
    const f=sharedReset(),foreign=Buffer.from('authoritative update'),patched=f.engine.plan(f.local,f.game).patched;
    const file={mapper:f.p.mapper,ledger:f.p.state,backup:f.p.backup,asset:f.p.asset,legacy:f.install.paths(f.local,f.game).asset}[kind];
    const op=load({writeFileSync(fd,bytes,...args){
      fs.writeFileSync(fd,bytes,...args);
      if(Buffer.isBuffer(bytes) && bytes.equals(patched) && !file)throw Error('game started');
      if(file && Buffer.isBuffer(bytes) && bytes.equals(patched))fs.writeFileSync(file,foreign);
    }}).forSpec(f.voice);
    assert.throws(()=>op.repairPatch(f.local,f.game,()=>{}));
    if(file)assert(fs.readFileSync(file).equals(foreign));
    if(kind!=='mapper')assert(fs.readFileSync(f.p.mapper).equals(f.current));
  });
}
test('patch check handles a verified same-generation reset but skips another Toolbox restoration',()=>{
  const f=sharedReset('10',false);
  assert(f.engine.repairPatch(f.local,f.game,()=>{}).changed);
  assert.equal(f.engine.plan(f.local,f.game).alreadyInstalled,true);
  f.engine.restore(f.local,f.game,()=>{});
  const before=snapshot(f);
  assert.equal(f.engine.repairPatch(f.local,f.game,()=>assert.fail('intentional uninstall')),null);
  assert.deepEqual(snapshot(f),before);
  const newer=sharedReset();fs.unlinkSync(newer.p.asset);
  const detached=snapshot(newer);
  assert.throws(()=>newer.engine.apply(newer.local,newer.game,()=>{throw Error('closed guard');}),/closed guard/);
  assert.deepEqual(snapshot(newer),detached);
});
test('a second launcher update after an interrupted relink becomes the new verified baseline',()=>{
  const f=sharedReset(),op=load({renameSync(from,to){
    fs.renameSync(from,to);
    if(to===f.p.state && JSON.parse(fs.readFileSync(to)).status==='prepared')throw Error('exit');
  }}).forSpec(f.voice);
  assert.throws(()=>op.repairPatch(f.local,f.game,()=>{}),/exit/);
  appendGroup(f.p.mapper,'more_ui','More.UI,More,555,77,|');
  const updated=fs.readFileSync(f.p.mapper);
  assert(f.engine.apply(f.local,f.game,()=>{}).changed);
  assert(fs.readFileSync(f.p.backup).equals(updated));
  f.engine.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(updated));
});
test('a returning container is never removed during absent recovery',()=>{
  const f=stale(),asset=fs.readFileSync(f.p.asset);fs.unlinkSync(f.p.asset);
  const before=snapshot(f);
  let checks=0;
  assert.throws(()=>f.install.restore(f.local,f.game,()=>{if(++checks===2)fs.writeFileSync(f.p.asset,asset);}),/appeared/);
  assert.equal(checks,2);
  assert(fs.readFileSync(f.p.asset).equals(asset));assert.equal(snapshot(f)[f.p.mapper],before[f.p.mapper]);
  assert.equal(snapshot(f)[f.p.state],before[f.p.state]);
});
test('missing container with still patched routes refuses mutation',()=>{
  const f=fixture();f.install.apply(f.local,f.game,()=>{});fs.unlinkSync(f.p.asset);
  const before=snapshot(f);assert.throws(()=>f.install.apply(f.local,f.game,()=>{}),/missing/);
  assert.deepEqual(snapshot(f),before);
});
test('missing container after patch resumes interrupted backup rotation',()=>{
  const f=stale();fs.unlinkSync(f.p.asset);
  const install=load({renameSync(from,to){if(to===f.p.backup)throw Error('interrupted');fs.renameSync(from,to);}});
  assert.throws(()=>install.restore(f.local,f.game,()=>{}),/interrupted/);
  assert.equal(JSON.parse(fs.readFileSync(f.p.state)).status,'recovering');
  f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});
test('bulk stale recovery preserves 3377 added and 176 changed unrelated routes',()=>{
  const f=fixture(),serialize=r=>[r.target,r.name,r.offset,r.size,''].join(',')+'|';
  const oldRows=Array.from({length:176},(_,i)=>({filename:'bulk_old',target:'Bulk.Old.'+i,name:'Old'+i,offset:100+i*100,size:20}));
  f.bytes=mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from('bulk_old?'+oldRows.map(serialize).join('')+'!','latin1')]));
  fs.writeFileSync(f.p.mapper,f.bytes);f.install.apply(f.local,f.game,()=>{});
  const changed=oldRows.map(r=>Object.assign({},r,{offset:r.offset+7,size:r.size+3}));
  const baseline=mapper.replace(f.bytes,oldRows,changed);
  const added=Array.from({length:3377},(_,i)=>({target:'Bulk.New.'+i,name:'New'+i,offset:50000+i*20,size:10}));
  f.current=mapper.encode(Buffer.concat([mapper.decode(baseline),Buffer.from('bulk_new?'+added.map(serialize).join('')+'!','latin1')]));
  fs.writeFileSync(f.p.mapper,f.current);f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
  const recovered=mapper.parse(fs.readFileSync(f.p.mapper));
  for(const row of changed)assert(mapper.equalRow(recovered.rows.get(row.target),row));
  for(const row of added)assert.equal(recovered.rows.get(row.target).size,row.size);
  f.install.apply(f.local,f.game,()=>{});f.install.restore(f.local,f.game,()=>{});
  assert(fs.readFileSync(f.p.mapper).equals(f.current),'current unrelated mapper baseline must survive reinstall and restore');
});
test('normal install, read-only recognition, restore and unrelated duplicate rows survive',()=>{
  const f=fixture();assert.equal(f.install.apply(f.local,f.game,()=>{}).changed,true);
  const before=snapshot(f);assert.equal(load({writeFileSync(){throw Error('write');},renameSync(){throw Error('rename');},unlinkSync(){throw Error('unlink');}},()=>{throw Error('closed guard');}).apply(f.local,f.game,()=>{throw Error('caller guard');}).changed,false);assert.deepEqual(snapshot(f),before);
  assert.equal(f.install.restore(f.local,f.game,()=>{}).byteIdentical,true);assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
});
test('stale installed plan is read-only and requires explicit verified recovery',()=>{
  const f=stale(),before=snapshot(f),p=f.install.plan(f.local,f.game);assert.equal(p.alreadyInstalled,false);assert(p.recovery);assert.deepEqual(snapshot(f),before);
});
test('stale restore rebases to current mapper and preserves archived old generation',()=>{const f=stale();f.install.restore(f.local,f.game,()=>{});checkRecovered(f);assert.equal(f.install.restore(f.local,f.game,()=>{}).changed,false);});
test('stale apply recovers then installs; subsequent restore retains unrelated changes',()=>{const f=stale();assert.equal(f.install.apply(f.local,f.game,()=>{}).changed,true);assert(fs.readFileSync(f.p.backup).equals(f.current));f.install.restore(f.local,f.game,()=>{});checkRecovered(f);});
test('stale recovery refuses a fresh-client guard when the independent full-close guard fails',()=>{
  const f=stale(),before=snapshot(f),install=load({},()=>{throw Error('full game still running');});
  assert.throws(()=>install.apply(f.local,f.game,()=>{}),/full game still running/);assert.deepEqual(snapshot(f),before);
});
for(const kind of ['mixed-routes','foreign-route','missing-route','duplicate-route','container-ref','empty-container','case-alias-groups','bad-backup','bad-asset','bad-source-hash','bad-patched-hash']){
test('stale recovery rejects '+kind+' before mutation',()=>{
  const f=stale();
  if(kind==='mixed-routes')fs.writeFileSync(f.p.mapper,mapper.replace(f.current,[spec.routes[0].original],[spec.routes[0].replacement]));
  if(kind==='foreign-route')fs.writeFileSync(f.p.mapper,mapper.replace(f.current,[spec.routes[0].original],[Object.assign({},spec.routes[0].original,{size:1})]));
  if(kind==='missing-route'){const text=mapper.decode(f.current).toString('latin1'),r=spec.routes[0].original,raw=[r.target,r.name,r.offset,r.size,''].join(',')+'|';fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.from(text.replace(raw,''),'latin1')));}
  if(kind==='duplicate-route'){const r=spec.routes[0].original;appendGroup(f.p.mapper,'duplicate_voice',[r.target,r.name,r.offset,r.size,''].join(',')+'|');}
  if(kind==='container-ref')appendGroup(f.p.mapper,'cEm_eLiNjP18','Foreign.Export,Foreign,0,20,|');
  if(kind==='empty-container')appendGroup(f.p.mapper,spec.container);
  if(kind==='case-alias-groups'){appendGroup(f.p.mapper,'foreign');appendGroup(f.p.mapper,'FOREIGN');}
  if(kind==='bad-backup')fs.writeFileSync(f.p.backup,'bad');
  if(kind==='bad-asset')fs.writeFileSync(f.p.asset,'bad');
  if(kind==='bad-source-hash'||kind==='bad-patched-hash'){const state=JSON.parse(fs.readFileSync(f.p.state));state[kind==='bad-source-hash'?'sourceHash':'patchedHash']='0'.repeat(64);fs.writeFileSync(f.p.state,JSON.stringify(state));}
  const before=snapshot(f);assert.throws(()=>f.install.restore(f.local,f.game,()=>{}));assert.deepEqual(snapshot(f),before);
});}
for(const name of ['cem_elinjp18','cEm_eLiNjP18',spec.container]){
test('restore retains referenced or empty container group '+name,()=>{
  const f=fixture();f.install.apply(f.local,f.game,()=>{});appendGroup(f.p.mapper,name,name===spec.container?'':'Foreign.Export,Foreign,0,20,|');
  const before=snapshot(f);assert.throws(()=>f.install.restore(f.local,f.game,()=>{}),/Duplicate|ambiguous/i);assert.deepEqual(snapshot(f),before);
});}
test('pre-existing empty case-alias group is rejected before install',()=>{const f=fixture();appendGroup(f.p.mapper,'cem_elinjp18');const before=snapshot(f);assert.throws(()=>f.install.apply(f.local,f.game,()=>{}),/container|group|referenc/i);assert.deepEqual(snapshot(f),before);});
test('recovery game guard is rechecked before every mutation',()=>{
  const f=stale();let checks=0,writes=0,last=0;const overrides={};
  for(const name of ['openSync','renameSync','linkSync'])overrides[name]=(...args)=>{assert(checks>last,'unguarded '+name);last=checks;writes++;return fs[name](...args);};
  overrides.writeFileSync=(...args)=>{assert(checks>=last && typeof args[0]==='number','unguarded writeFileSync');writes++;return fs.writeFileSync(...args);};
  overrides.unlinkSync=(...args)=>{assert(checks>last||args[0].endsWith('.tmp'),'unguarded unlink');last=checks;writes++;return fs.unlinkSync(...args);};
  load(overrides,()=>{checks++;}).restore(f.local,f.game,()=>{});assert(writes>=6);checkRecovered(f);
});
for(const point of ['archive-write','pending-state','backup-rename','asset-remove','final-state']){
test('recovery retries safely after '+point+' IO failure',()=>{
  const f=stale();let failed=false;const overrides={};
  overrides.openSync=(file,...args)=>{if(!failed&&point==='archive-write'&&isTemp(file,f.p.backup+'.'+hash(f.bytes))){failed=true;throw Error('injected IO');}return fs.openSync(file,...args);};
  overrides.renameSync=(from,to)=>{
    const state=to===f.p.state?JSON.parse(fs.readFileSync(from)):null;
    if(!failed&&((point==='pending-state'&&state&&state.status==='recovering')||(point==='backup-rename'&&to===f.p.backup)||(point==='final-state'&&state&&state.status==='restored'))){failed=true;throw Error('injected IO');}return fs.renameSync(from,to);
  };
  overrides.unlinkSync=file=>{if(!failed&&point==='asset-remove'&&file===f.p.asset){failed=true;throw Error('injected IO');}return fs.unlinkSync(file);};
  assert.throws(()=>load(overrides).restore(f.local,f.game,()=>{}),/injected IO/);assert(failed);assert(fs.readFileSync(f.p.mapper).equals(f.current));
  f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});}
for(const point of ['pending-state','backup-rename','asset-remove','final-state']){
test('recovery resumes after committed '+point+' crash boundary',()=>{
  const f=stale();let crashed=false;const overrides={};
  overrides.renameSync=(from,to)=>{
    const state=to===f.p.state?JSON.parse(fs.readFileSync(from)):null;fs.renameSync(from,to);
    if(!crashed&&((point==='pending-state'&&state&&state.status==='recovering')||(point==='backup-rename'&&to===f.p.backup)||(point==='final-state'&&state&&state.status==='restored'))){crashed=true;throw Error('simulated crash');}
  };
  overrides.unlinkSync=file=>{fs.unlinkSync(file);if(!crashed&&point==='asset-remove'&&file===f.p.asset){crashed=true;throw Error('simulated crash');}};
  assert.throws(()=>load(overrides).restore(f.local,f.game,()=>{}),/simulated crash/);assert(crashed);assert(fs.readFileSync(f.p.mapper).equals(f.current));f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});}
test('game entering recovery leaves current mapper intact and safely retries',()=>{
  const f=stale();let n=0;assert.throws(()=>load({},()=>{if(++n===4)throw Error('game entered');}).restore(f.local,f.game,()=>{}),/game entered/);assert(fs.readFileSync(f.p.mapper).equals(f.current));f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});
for(const point of ['archive-partial','state-partial','backup-partial']){
test('partial '+point+' write is cleaned and retryable',()=>{
  const f=stale(),opened=new Map();let failed=false;const overrides={openSync(file,...args){const fd=fs.openSync(file,...args);opened.set(fd,file);return fd;},writeFileSync(file,bytes,...args){
    const target=typeof file==='number'?opened.get(file):file;
    const hit=point==='archive-partial'?isTemp(target,f.p.backup+'.'+hash(f.bytes)):isTemp(target,point==='state-partial'?f.p.state:f.p.backup);
    if(!failed&&hit){failed=true;fs.writeFileSync(file,bytes.slice(0,7),...args);throw Error('partial write');}return fs.writeFileSync(file,bytes,...args);
  }};
  assert.throws(()=>load(overrides).restore(f.local,f.game,()=>{}),/partial write/);assert(failed);assert(fs.readFileSync(f.p.mapper).equals(f.current));f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});}
for(const point of ['pending-state','backup','final-state']){
test('completed '+point+' temp write resumes after process crash',()=>{
  const f=stale(),opened=new Map();let crashed=false;const overrides={openSync(file,...args){const fd=fs.openSync(file,...args);opened.set(fd,file);return fd;},writeFileSync(file,bytes,...args){
    fs.writeFileSync(file,bytes,...args);const target=typeof file==='number'?opened.get(file):file;if(typeof target!=='string'||crashed)return;
    const state=isTemp(target,f.p.state)?JSON.parse(bytes):null;
    if((point==='pending-state'&&state&&state.status==='recovering')||(point==='backup'&&isTemp(target,f.p.backup))||(point==='final-state'&&state&&state.status==='restored')){crashed=true;throw Error('crash after temp');}
  },unlinkSync(file){if(crashed&&file.endsWith('.tmp'))throw Error('process ended before cleanup');return fs.unlinkSync(file);}};
  assert.throws(()=>load(overrides).restore(f.local,f.game,()=>{}),/crash after temp/);assert(crashed);f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
});}
test('concurrent mapper change during recovery is rejected and never overwritten',()=>{
  const f=stale();let n=0;const changed=mapper.encode(Buffer.concat([mapper.decode(f.current),Buffer.from('later?Later.Export,Later,8,9,|!','latin1')]));
  assert.throws(()=>load({},()=>{if(++n===4)fs.writeFileSync(f.p.mapper,changed);}).restore(f.local,f.game,()=>{}),/changed/i);assert(fs.readFileSync(f.p.mapper).equals(changed));
});
for(const target of ['backup','asset','state']){
test('concurrent '+target+' change during recovery is preserved',()=>{
  const f=stale();let n=0;const file=f.p[target],changed=target==='state'?Buffer.from(JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(file)),{foreign:true}))):Buffer.from('foreign bytes');
  assert.throws(()=>load({},()=>{if(++n===4)fs.writeFileSync(file,changed);}).restore(f.local,f.game,()=>{}),/changed/i);assert(fs.readFileSync(file).equals(changed));assert(fs.readFileSync(f.p.mapper).equals(f.current));
});}
test('another writer creating atomic temp at EEXIST is never unlinked',()=>{
  const f=stale(),foreign=Buffer.from('foreign concurrent transaction');let injected=false,tmp;
  const overrides={openSync(file,...args){if(!injected&&isTemp(file,f.p.state)){injected=true;tmp=file;fs.writeFileSync(tmp,foreign);}return fs.openSync(file,...args);}};
  assert.throws(()=>load(overrides).restore(f.local,f.game,()=>{}),/EEXIST/);assert(injected);assert(fs.readFileSync(tmp).equals(foreign));assert(fs.readFileSync(f.p.mapper).equals(f.current));
});
for(const point of ['archive','pending-temp','pending-commit','backup-temp','backup-commit','asset-delete','final-temp','final-commit','archive-partial','pending-partial','backup-partial','final-partial']){
test('separate Node process exits abruptly at '+point+' and recovery resumes',()=>{
  const f=stale(),result=cp.spawnSync(process.execPath,[__filename],{windowsHide:true,encoding:'utf8',timeout:10000,env:Object.assign({},process.env,{ELECTRON_RUN_AS_NODE:'1',ELIN_CRASH_FIXTURE:JSON.stringify({local:f.local,game:f.game,point})})});
  assert.equal(result.status,86,(result.stdout||'')+(result.stderr||'')+String(result.error||''));assert(fs.readFileSync(f.p.mapper).equals(f.current));
  const leftovers=fs.readdirSync(f.p.data).filter(name=>name.includes('.elin-voice.')&&name.endsWith('.tmp')).map(name=>({file:path.join(f.p.data,name),bytes:fs.readFileSync(path.join(f.p.data,name))}));
  if(point.endsWith('-partial'))assert(leftovers.some(item=>item.bytes.length===7),'Expected a genuinely partial abandoned temp');
  f.install.restore(f.local,f.game,()=>{});checkRecovered(f);
  for(const item of leftovers)assert(fs.readFileSync(item.file).equals(item.bytes),'An abandoned temp was changed or removed');
});}
// Exercise the actual rename boundary, including failures after the mapper was written.
function locked(f,status,fail){
  let attempts=0;
  const engine=load({renameSync(from,to){
    if(to===f.p.state && JSON.parse(fs.readFileSync(from)).status===status){
      const code=fail(++attempts,from);
      if(code)throw Object.assign(Error('simulated '+code),{code});
    }
    fs.renameSync(from,to);
  }});
  return {engine,count:()=>attempts};
}
test('four transient ledger failures succeed on the fifth attempt',()=>{
  const f=fixture(),op=locked(f,'prepared',i=>['EPERM','EBUSY','EACCES','EPERM'][i-1]);
  op.engine.apply(f.local,f.game,()=>{});
  assert.equal(op.count(),5);assert.equal(JSON.parse(fs.readFileSync(f.p.state)).status,'installed');
});
for(const [code,n] of [['EPERM',5],['ENOSPC',1]]){
  test(code+' stops after '+n+' ledger attempts without installing',()=>{
    const f=fixture(),op=locked(f,'prepared',()=>code);
    assert.throws(()=>op.engine.apply(f.local,f.game,()=>{}),{code});
    assert.equal(op.count(),n);assert(!fs.existsSync(f.p.state));assert(!fs.existsSync(f.p.asset));
    assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
    assert(!fs.readdirSync(f.p.data).some(k=>k.endsWith('.tmp')));
    f.install.apply(f.local,f.game,()=>{});
    assert.equal(JSON.parse(fs.readFileSync(f.p.state)).status,'installed');
  });
}
test('a foreign temporary file replacing the blocked ledger is preserved',()=>{
  const f=fixture();let replacement;
  const op=locked(f,'prepared',(i,file)=>{
    replacement=file;fs.renameSync(file,file+'.moved');fs.writeFileSync(file,'foreign');return 'EBUSY';
  });
  assert.throws(()=>op.engine.apply(f.local,f.game,()=>{}),/temporary file changed/);
  assert.equal(fs.readFileSync(replacement,'utf8'),'foreign');
});
test('first install cannot reuse an unrelated backup',()=>{
  const f=fixture();fs.mkdirSync(f.p.data,{recursive:true});fs.writeFileSync(f.p.backup,'unknown');
  const before=snapshot(f);
  assert.throws(()=>f.install.apply(f.local,f.game,()=>{}),/Unverified voice backup/);
  assert.deepEqual(snapshot(f),before);
});
test('a changed ledger during install retry is never rolled back over',()=>{
  const f=fixture(),op=locked(f,'installed',()=>{fs.writeFileSync(f.p.state,'{"other":true}');return 'EPERM';});
  assert.throws(()=>op.engine.apply(f.local,f.game,()=>{}),/changed during ledger retry/);
  assert.equal(op.count(),1);assert.deepEqual(JSON.parse(fs.readFileSync(f.p.state)),{other:true});
});
test('a changed temporary ledger stops before rename',()=>{
  const f=fixture(),op=locked(f,'prepared',(i,file)=>{fs.writeFileSync(file,'{}');return 'EPERM';});
  assert.throws(()=>op.engine.apply(f.local,f.game,()=>{}),/temporary file changed/);
  assert.equal(op.count(),1);assert(!fs.existsSync(f.p.state));
});
test('a failed game guard aborts a restore retry without modifying game files',()=>{
  const f=fixture();f.install.apply(f.local,f.game,()=>{});const before=snapshot(f);
  const op=locked(f,'restoring',()=> 'EBUSY');
  assert.throws(()=>op.engine.restore(f.local,f.game,()=>{if(op.count())throw Error('game started');}),/game started/);
  assert.equal(op.count(),1);assert.deepEqual(snapshot(f),before);
});
test('a temporary ledger lock during recovery keeps the verified baseline',()=>{
  const f=stale(),op=locked(f,'recovering',i=>i===1?'EPERM':null);
  op.engine.restore(f.local,f.game,()=>{});assert.equal(op.count(),2);checkRecovered(f);
});
test('a transient lock during restore completes the original transaction',()=>{
  const f=fixture();f.install.apply(f.local,f.game,()=>{});
  const op=locked(f,'restored',i=>i===1?'EACCES':null);
  op.engine.restore(f.local,f.game,()=>{});
  assert.equal(op.count(),2);assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
  assert.equal(JSON.parse(fs.readFileSync(f.p.state)).status,'restored');
});
test('unknown ledger fields survive recovery and subsequent installation',()=>{
  const f=stale(),state=JSON.parse(fs.readFileSync(f.p.state));state.localNote={retain:'yes'};fs.writeFileSync(f.p.state,JSON.stringify(state));f.install.restore(f.local,f.game,()=>{});assert.deepEqual(JSON.parse(fs.readFileSync(f.p.state)).localNote,state.localNote);f.install.apply(f.local,f.game,()=>{});assert.deepEqual(JSON.parse(fs.readFileSync(f.p.state)).localNote,state.localNote);
});
}finally{assert(temp.startsWith(os.tmpdir()+path.sep));fs.rmSync(temp,{recursive:true});}
const result={node:process.version,tests,passed:tests.filter(t=>t.passed).length,failed:failures,liveGameWrites:false};
if(process.env.ELIN_TEST_REPORT)fs.writeFileSync(process.env.ELIN_TEST_REPORT,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({node:result.node,passed:result.passed,failed:failures,liveGameWrites:false}));process.exitCode=failures?1:0;
