'use strict';
// Synthetic resource fixtures only. No game process, network or real game path is used.
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert').strict,crypto=require('crypto'),vm=require('vm'),Module=require('module'),cp=require('child_process');
const root=path.resolve(__dirname,'..'),legacy=require('../lib/composite-install'),profiles=require('../lib/profiles'),mapper=require('../lib/mapper');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const engines=new Map(profiles.catalog.filter(s=>s.source).map(s=>[s.profile,legacy.forSpec(s)]));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'elin-profiles-')),results=[];
let serial=0;
function test(name,fn){try{fn();results.push({name,passed:true});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);}}
function fixture(){
  const local=path.join(temp,String(++serial)),game=path.join(local,'game');
  fs.mkdirSync(path.join(game,'Binaries'),{recursive:true});fs.writeFileSync(path.join(game,'Binaries/TERA.exe'),'nonexecutable fixture');
  fs.mkdirSync(path.join(game,'S1Game/CookedPC'),{recursive:true});
  for(const spec of [legacy.spec,...profiles.catalog.filter(s=>s.source)]){const target=path.join(local,spec.source);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,spec.source),target);}
  const grouped=new Map();
  for(const row of legacy.spec.routes.map(r=>r.original)){if(!grouped.has(row.filename))grouped.set(row.filename,[]);grouped.get(row.filename).push(row);}
  grouped.set('unrelated',[{target:'Other.UI',name:'Other',offset:3,size:9},{target:'Other.Duplicate',name:'Dup',offset:5,size:2},{target:'Other.Duplicate',name:'Dup',offset:5,size:2}]);
  const bytes=mapper.encode(Buffer.from([...grouped].map(([file,rows])=>file+'?'+rows.map(r=>[r.target,r.name,r.offset,r.size,''].join(',')+'|').join('')+'!').join(''),'latin1'));
  const p=legacy.paths(local,game);fs.writeFileSync(p.mapper,bytes);
  return {local,game,p,bytes};
}
function state(f){return JSON.parse(fs.readFileSync(f.p.state));}
function active(f,id){assert.equal(profiles.status(f.local,f.game).active,id);assert(profiles.inspect(f.local,f.game).alreadyInstalled);}
function snapshot(f){return [f.p.mapper,f.p.state,f.p.backup,...Array.from(engines.values(),engine=>engine.paths(f.local,f.game).asset),f.p.asset].map(file=>fs.existsSync(file)?hash(fs.readFileSync(file)):null);}
function loadGlobal(f,guard=()=>{},watchPatch){
  const file=path.join(root,'lib/global.js'),native=Module.createRequire(file),module={exports:{}};
  const auto={read:()=>[f.game],remember(){},resolveGame:()=>f.game,watchPatch};
  vm.runInThisContext(Module.wrap(fs.readFileSync(file,'utf8')),{filename:file})(module.exports,name=>name==='./auto'?auto:name==='./process-guard'?guard:native(name),module,path.join(f.local,'lib/global.js'),path.join(f.local,'lib'));
  return new module.exports({log(){},warn(){}});
}
if(process.env.ELIN_UNTRACKED_CRASH){
  const info=JSON.parse(process.env.ELIN_UNTRACKED_CRASH);
  assert(info.local.startsWith(path.join(os.tmpdir(),'elin-profiles-')) && info.game===path.join(info.local,'game'));
  fs.rmSync(temp,{recursive:true,force:true});const p=legacy.paths(info.local,info.game),opened=new Map(),write=fs.writeFileSync,open=fs.openSync,link=fs.linkSync,unlink=fs.unlinkSync,exit=()=>process.exit(86);
  fs.openSync=function(file,...args){const fd=open(file,...args);opened.set(fd,file);return fd;};
  fs.writeFileSync=function(file,bytes,...args){const target=typeof file==='number'?opened.get(file):file;
    for(const [kind,base]of [['backup',p.backup],['ledger',p.state]])if(typeof target==='string' && target.startsWith(base+'.elin-voice.')){if(info.point===kind+'-prefix'){write(file,bytes.slice(0,7),...args);exit();}write(file,bytes,...args);if(info.point===kind+'-temp')exit();return;}
    return write(file,bytes,...args);
  };
  fs.linkSync=function(from,to){link(from,to);if((info.point==='backup-commit'&&to===p.backup)||(info.point==='ledger-commit'&&to===p.state))exit();};
  fs.unlinkSync=function(file){unlink(file);if(info.point==='asset-delete'&&file===p.asset)exit();};
  profiles.apply(info.local,info.game,()=>{});process.exit(87);
}
if(process.env.ELIN_PROFILE_CRASH){
  const info=JSON.parse(process.env.ELIN_PROFILE_CRASH);
  assert(info.local.startsWith(path.join(os.tmpdir(),'elin-profiles-')) && info.game===path.join(info.local,'game'));
  fs.rmSync(temp,{recursive:true,force:true});
  const p=engines.get('voice-10').paths(info.local,info.game),opened=new Map();
  const write=fs.writeFileSync,open=fs.openSync,rename=fs.renameSync,unlink=fs.unlinkSync,exit=()=>process.exit(86);
  fs.openSync=function(file,...args){const fd=open(file,...args);opened.set(fd,file);return fd;};
  fs.writeFileSync=function(file,bytes,...args){
    const target=typeof file==='number'?opened.get(file):file;
    const isState=typeof target==='string' && target.startsWith(p.state+'.elin-voice.');
    const value=isState?JSON.parse(bytes):null;
    if((info.point==='pending-prefix'&&value&&value.status==='restoring')||(info.point==='final-prefix'&&value&&value.status==='restored')||(info.point==='mapper-prefix'&&typeof target==='string'&&target.startsWith(p.mapper+'.elin-voice.'))){write(file,bytes.slice(0,7),...args);exit();}
    return write(file,bytes,...args);
  };
  fs.renameSync=function(from,to){const value=to===p.state?JSON.parse(fs.readFileSync(from)):null;rename(from,to);if((info.point==='pending-commit'&&value&&value.status==='restoring')||(info.point==='mapper-commit'&&to===p.mapper)||(info.point==='final-commit'&&value&&value.status==='restored'))exit();};
  fs.unlinkSync=function(file){unlink(file);if(info.point==='asset-delete'&&file===p.asset)exit();};
  profiles.apply(info.local,info.game,()=>{});process.exit(87);
}
try{
test('fast destination scan agrees with the full rewrite for every custom profile',()=>{
  const f=fixture();
  for(const {spec} of engines.values()){
    const old=spec.routes.map(r=>r.original),next=spec.routes.map(r=>r.replacement);
    const mixed=mapper.decode(f.bytes).toString('latin1').replace('?', '?unrelated,name,001,002,|').replace('!', 'unrelated,alias,03,02,|!')+'empty?!';
    const bytes=mapper.encode(Buffer.from(mixed,'latin1'));
    const rewritten=mapper.replaceIntoUnusedGroup(bytes,old,next,spec.container);
    assert(rewritten.equals(mapper.replace(bytes,old,next)));
    const parsed=mapper.parse(rewritten);
    assert(parsed.duplicates.has('unrelated') && parsed.duplicates.has('Other.Duplicate'));
    assert.equal(parsed.entryCount,mapper.parse(bytes).entryCount);
  }
});
for(const extra of ['bad?missing,field,1,|!', 'bad?x,,1,1,|!', 'bad?x,y,-1,1,|!', 'bad?x,y,1,2,!', 'bad?x,y,9007199254740991,1,|!', 'other?!OTHER?!'])
  test('direct installation rejects malformed unrelated data '+extra,()=>{
    const f=fixture();fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from(extra,'latin1')])));
    const before=snapshot(f);let guards=0;
    assert.throws(()=>profiles.apply(f.local,f.game,()=>{guards++;}),/mapper|composite/i);
    assert.equal(guards,0);assert.deepEqual(snapshot(f),before);
  });
test('fast scan rejects a duplicate owned target in an unrelated group',()=>{
  const f=fixture(),spec=engines.get('voice-10').spec,row=spec.routes[0].original;
  const extra='other?'+row.target+',alias,0,1,|!';
  const bytes=mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from(extra,'latin1')]));
  assert.throws(()=>mapper.replaceIntoUnusedGroup(bytes,spec.routes.map(r=>r.original),spec.routes.map(r=>r.replacement),spec.container),/differs/);
});
test('seven choices, legacy Japanese pack unavailable, Voice10 default',()=>{assert.deepEqual(profiles.catalog.map(s=>s.profile),['voice-05','voice-06','voice-10','voice-16','voice-18','voice-19','voice-22']);assert.equal(profiles.selection(temp),'voice-10');for(const engine of engines.values())assert.equal(engine.readSource(root).length,engine.spec.sourceBytes);});
test('legacy -> Voice10 -> every custom voice -> native Original -> Voice10',()=>{
  const f=fixture();legacy.apply(f.local,f.game,()=>{});const backup=fs.readFileSync(f.p.backup);
  for(const id of ['voice-10','voice-06','voice-16','voice-18','voice-19','voice-22','voice-05','voice-10']){
    profiles.select(f.local,id);profiles.apply(f.local,f.game,()=>{});active(f,id);assert(fs.readFileSync(f.p.backup).equals(backup));
    assert(!fs.existsSync(f.p.asset),'Retired JP18 client container must be removed');
    const routes=mapper.parse(fs.readFileSync(f.p.mapper));assert(!mapper.references(routes,legacy.spec.container),'Retired JP18 routes must be removed');
    for(const [profile,engine] of engines)assert.equal(fs.existsSync(engine.paths(f.local,f.game).asset),profile===id,'Only the selected custom voice may remain installed');
  }
  profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
});
function retiredOrphan(){const f=fixture();legacy.apply(f.local,f.game,()=>{});legacy.restore(f.local,f.game,()=>{});fs.copyFileSync(path.join(f.local,legacy.spec.source),f.p.asset);return f;}
function untrackedLegacy(mapped,keepBackup=false){const f=mapped?fixture():retiredOrphan();if(mapped)legacy.apply(f.local,f.game,()=>{});fs.unlinkSync(f.p.state);if(!keepBackup)fs.unlinkSync(f.p.backup);return f;}
for(const mapped of [false,true])test('missing legacy ledger '+(mapped?'mapped installation':'orphan')+' is inspected read-only and migrated safely',()=>{
  const f=untrackedLegacy(mapped),before=snapshot(f),data=mapper.parse(fs.readFileSync(f.p.mapper)),unrelated=data.groups.find(g=>g.filename==='unrelated').raw;
  assert.equal(profiles.inspect(f.local,f.game).alreadyInstalled,false);assert.equal(profiles.status(f.local,f.game).pending,true);assert.deepEqual(snapshot(f),before);
  profiles.apply(f.local,f.game,()=>{});active(f,'voice-10');assert(!fs.existsSync(f.p.asset));const recovered=fs.readFileSync(f.p.backup);assert.equal(mapper.parse(recovered).groups.find(g=>g.filename==='unrelated').raw,unrelated);
  profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(recovered));for(const r of legacy.spec.routes)assert(mapper.equalRow(mapper.parse(recovered).rows.get(r.original.target),r.original));
});
for(const mapped of [false,true])test('missing legacy ledger '+(mapped?'mapped installation':'orphan')+' preserves verified existing backup and supports Original',()=>{
  const f=untrackedLegacy(mapped,true),backup=fs.readFileSync(f.p.backup);profiles.select(f.local,'voice-05');assert.equal(profiles.inspect(f.local,f.game).alreadyInstalled,false);profiles.apply(f.local,f.game,()=>{});active(f,'voice-05');assert(!fs.existsSync(f.p.asset));assert(fs.readFileSync(f.p.backup).equals(backup));assert(fs.readFileSync(f.p.mapper).equals(backup));
});
for(const kind of ['mixed-routes','extra-owned-route','duplicate-owned-route','case-alias-group','altered-container','foreign-backup','foreign-ledger','corrupt-ledger','playing','corrupt-requested-voice','destination-collision'])test('untracked legacy refuses '+kind+' without resource writes',()=>{
  const f=untrackedLegacy(true),route=legacy.spec.routes[0];
  if(kind==='mixed-routes')fs.writeFileSync(f.p.mapper,mapper.replace(fs.readFileSync(f.p.mapper),[route.replacement],[route.original]));
  if(kind==='extra-owned-route'||kind==='duplicate-owned-route'){const raw=kind==='extra-owned-route'?'Foreign.Audio,Foreign,0,1,|':[route.replacement.target,route.replacement.name,route.replacement.offset,route.replacement.size,''].join(',')+'|';fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.from(mapper.decode(fs.readFileSync(f.p.mapper)).toString('latin1').replace(legacy.spec.container+'?',legacy.spec.container+'?'+raw),'latin1')));}
  if(kind==='case-alias-group')fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(f.p.mapper)),Buffer.from(legacy.spec.container.toLowerCase()+'?!','latin1')])));
  if(kind==='altered-container')fs.appendFileSync(f.p.asset,'foreign');
  if(kind==='foreign-backup')fs.writeFileSync(f.p.backup,'foreign backup');
  if(kind==='foreign-ledger')fs.writeFileSync(f.p.state,JSON.stringify({version:1,game:f.game,status:'installed',sourceHash:'a'.repeat(64)}));
  if(kind==='corrupt-ledger')fs.writeFileSync(f.p.state,'broken');
  if(kind==='corrupt-requested-voice')fs.appendFileSync(path.join(f.local,engines.get('voice-10').spec.source),'tamper');
  if(kind==='destination-collision')fs.writeFileSync(engines.get('voice-10').paths(f.local,f.game).asset,'foreign container');
  const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{if(kind==='playing')throw Error('playing');}));assert.deepEqual(snapshot(f),before);
});
for(const field of ['mapper','state','backup','asset'])test('untracked adoption detects '+field+' mutation during guard',()=>{
  const f=untrackedLegacy(true);let after,changed=false;
  assert.throws(()=>profiles.apply(f.local,f.game,()=>{if(!changed){changed=true;fs.writeFileSync(f.p[field],'foreign concurrent bytes');after=snapshot(f);}}),/changed during adoption/);assert(changed);assert.deepEqual(snapshot(f),after);
});
for(const field of ['backup','state'])test('untracked adoption never overwrites concurrent '+field+' at exclusive commit',()=>{
  const f=untrackedLegacy(true),link=fs.linkSync;let collided=false;
  fs.linkSync=(from,to)=>{if(to===f.p[field]){collided=true;fs.writeFileSync(to,'foreign concurrent file',{flag:'wx'});}return link(from,to);};
  try{assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/EEXIST/);}finally{fs.linkSync=link;}
  assert(collided);assert.equal(fs.readFileSync(f.p[field],'utf8'),'foreign concurrent file');assert(fs.existsSync(f.p.asset));assert(mapper.references(mapper.parse(fs.readFileSync(f.p.mapper)),legacy.spec.container));
});
for(const mapped of [false,true])for(const point of ['backup-prefix','backup-temp','backup-commit','ledger-prefix','ledger-temp','ledger-commit','asset-delete'])test('real worker exit during untracked '+point+(mapped?' mapped':' orphan')+' resumes safely',()=>{
  const f=untrackedLegacy(mapped),result=cp.spawnSync(process.execPath,[__filename],{env:Object.assign({},process.env,{ELIN_UNTRACKED_CRASH:JSON.stringify({local:f.local,game:f.game,point})}),encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(result.status,86,result.stderr);
  const leftovers=fs.readdirSync(f.p.data).filter(n=>n.endsWith('.tmp')).map(n=>{const file=path.join(f.p.data,n);return[file,hash(fs.readFileSync(file))];});
  profiles.apply(f.local,f.game,()=>{});active(f,'voice-10');assert(!fs.existsSync(f.p.asset));for(const[file,digest]of leftovers)assert.equal(hash(fs.readFileSync(file)),digest);
  const baseline=fs.readFileSync(f.p.backup);profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(baseline));
});
test('verified restored JP18 orphan is removed before default Voice10 installation',()=>{
  const f=retiredOrphan(),backup=fs.readFileSync(f.p.backup);profiles.apply(f.local,f.game,()=>{});active(f,'voice-10');assert(!fs.existsSync(f.p.asset));assert(fs.readFileSync(f.p.backup).equals(backup));profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
});
for(const kind of ['altered-container','altered-backup','foreign-ledger','referenced-container','playing'])test('retired JP18 cleanup refuses '+kind+' without changing resources',()=>{
  const f=retiredOrphan();
  if(kind==='altered-container')fs.appendFileSync(f.p.asset,'foreign');
  if(kind==='altered-backup')fs.appendFileSync(f.p.backup,'foreign');
  if(kind==='foreign-ledger'){const value=state(f);value.sourceHash='a'.repeat(64);fs.writeFileSync(f.p.state,JSON.stringify(value));}
  if(kind==='referenced-container')fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(f.p.mapper)),Buffer.from(legacy.spec.container+'?Foreign.Audio,Foreign,0,1,|!','latin1')])));
  const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{if(kind==='playing')throw Error('playing');}));assert.deepEqual(snapshot(f),before);
});
test('interrupted retired JP18 deletion resumes installation on retry',()=>{
  const f=retiredOrphan(),unlink=fs.unlinkSync;
  fs.unlinkSync=file=>{unlink(file);if(file===f.p.asset)throw Error('interrupted after deletion');};
  try{assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/interrupted after deletion/);}finally{fs.unlinkSync=unlink;}
  assert(!fs.existsSync(f.p.asset));profiles.apply(f.local,f.game,()=>{});active(f,'voice-10');profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
});

function sharedFixture(id='voice-10'){
  const f=fixture(),owner=fixture().local;
  profiles.select(f.local,id);profiles.select(owner,id);
  profiles.apply(f.local,f.game,()=>{});
  profiles.restore(f.local,f.game,()=>{});
  profiles.apply(owner,f.game,()=>{});
  return {...f,owner,asset:engines.get(id).paths(f.local,f.game).asset};
}
for(const id of engines.keys())test('same verified '+id+' from another Toolbox is read-only',()=>{
  const f=sharedFixture(id),before=snapshot(f);
  const denied=()=>assert.fail('recognition must not start a write');
  const view=profiles.inspect(f.local,f.game);
  assert.equal(view.installationState,'shared');assert.equal(view.active,id);
  assert(view.alreadyInstalled);assert.equal(view.pending,false);
  const result=profiles.apply(f.local,f.game,denied);
  assert.equal(result.changed,false);assert.equal(result.status,'shared');
  const global=loadGlobal(f,denied);assert(global.installed);
  assert(global.inspectClient({arch:'x64',protocolVersion:376012}).installed);
  global.destructor();
  assert.deepEqual(snapshot(f),before);assert.equal(state(f).status,'restored');
  profiles.restore(f.owner,f.game,()=>{});
  assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
  assert.equal(profiles.inspect(f.local,f.game).alreadyInstalled,false);
  assert(profiles.apply(f.local,f.game,()=>{}).changed);active(f,id);
});
for(const kind of ['audio','source','backup','route','ledger','foreign game','selection','untracked','hardlink','legacy collision']){
  test('shared voice refuses '+kind+' without writes',()=>{
    const f=sharedFixture(),s=state(f);
    if(kind==='audio')fs.appendFileSync(f.asset,'bad');
    if(kind==='source')fs.appendFileSync(path.join(f.local,engines.get('voice-10').spec.source),'bad');
    if(kind==='backup')fs.appendFileSync(f.p.backup,'bad');
    if(kind==='route'){
      const r=engines.get('voice-10').spec.routes[0];
      const changed=mapper.replace(fs.readFileSync(f.p.mapper),[r.replacement],[r.original]);
      fs.writeFileSync(f.p.mapper,changed);
      fs.writeFileSync(f.p.state,JSON.stringify({...s,patchedHash:hash(changed)}));
    }
    if(kind==='ledger')fs.writeFileSync(f.p.state,JSON.stringify({...s,patchedHash:s.originalHash}));
    if(kind==='foreign game')fs.writeFileSync(f.p.state,JSON.stringify({...s,game:f.owner}));
    if(kind==='selection')profiles.select(f.local,'voice-16');
    if(kind==='untracked')fs.unlinkSync(f.p.state);
    if(kind==='hardlink')fs.linkSync(f.asset,f.asset+'.link');
    if(kind==='legacy collision')fs.writeFileSync(f.p.asset,'occupied');
    const before=snapshot(f);let guards=0;
    assert.throws(()=>profiles.inspect(f.local,f.game));
    assert.throws(()=>profiles.apply(f.local,f.game,()=>{guards++;throw Error('write attempted');}));
    assert.equal(guards,0);assert.deepEqual(snapshot(f),before);
  });
}
function patchBaseline(f){
  return mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from('patch?Patch.Entry,Patch,70,88,|!','latin1')]));
}
for(const id of engines.keys()){
  test('a launcher reset of a shared '+id+' is pending, not active, until safe recovery',()=>{
    const f=sharedFixture(id),global=loadGlobal(f,()=>assert.fail('shared setup writes'));
    assert(global.installed);fs.writeFileSync(f.p.mapper,patchBaseline(f));
    const before=snapshot(f),view=profiles.inspect(f.local,f.game);
    assert.equal(view.installationState,'recovering');assert.equal(view.pending,true);
    assert.equal(view.active,null);assert.equal(view.alreadyInstalled,false);
    assert.equal(global.inspectClient({arch:'x64',protocolVersion:376012}).installed,false);
    assert.equal(global.installed,false);assert.equal(global.activeVoice,null);
    const diagnostic=JSON.parse(fs.readFileSync(path.join(f.local,'data/diagnostics.json')));
    assert.equal(diagnostic.pending,true);assert.equal(diagnostic.routes,0);
    assert.throws(()=>profiles.apply(f.local,f.game,()=>{throw Error('busy');}),/busy/);
    global.destructor();assert.deepEqual(snapshot(f),before);
  });
  test('same '+id+' already installed on the next patch stays read-only',()=>{
    const f=sharedFixture(id);
    profiles.restore(f.owner,f.game,()=>{});
    const baseline=patchBaseline(f);fs.writeFileSync(f.p.mapper,baseline);
    profiles.apply(f.owner,f.game,()=>{});
    const before=snapshot(f),denied=()=>assert.fail('shared setup writes');
    assert.equal(profiles.inspect(f.local,f.game).installationState,'shared');
    assert.equal(profiles.apply(f.local,f.game,denied).status,'shared');
    const global=loadGlobal(f,denied);assert(global.installed);global.destructor();
    assert.deepEqual(snapshot(f),before);profiles.restore(f.owner,f.game,()=>{});
    assert(fs.readFileSync(f.p.mapper).equals(baseline));
  });
}
for(const kind of ['partial','foreign','duplicate','extra group','legacy','altered backup','wrong patch hash','changed audio','linked mapper','linked ledger']){
  test('shared launcher reset refuses '+kind+' before guard or mutation',()=>{
    const f=sharedFixture(),baseline=patchBaseline(f),r=engines.get('voice-10').spec.routes[0];
    fs.writeFileSync(f.p.mapper,baseline);
    if(kind==='partial')fs.writeFileSync(f.p.mapper,mapper.replace(baseline,[r.original],[r.replacement]));
    if(kind==='foreign')fs.writeFileSync(f.p.mapper,mapper.replace(baseline,[r.original],[{...r.original,offset:r.original.offset+1}]));
    const extra=kind==='duplicate'?'dup?'+r.original.target+',Copy,1,2,|!':kind==='extra group'?'cem_elinvoice10?!':'';
    if(extra)fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(baseline),Buffer.from(extra)])));
    if(kind==='legacy')fs.writeFileSync(f.p.asset,'conflict');
    if(kind==='altered backup')fs.appendFileSync(f.p.backup,'bad');
    if(kind==='wrong patch hash')fs.writeFileSync(f.p.state,JSON.stringify({...state(f),patchedHash:hash(baseline)}));
    if(kind==='changed audio')fs.appendFileSync(f.asset,'bad');
    if(kind==='linked mapper')fs.linkSync(f.p.mapper,f.p.mapper+'.link');
    if(kind==='linked ledger')fs.linkSync(f.p.state,f.p.state+'.link');
    const before=snapshot(f);let guards=0;
    assert.throws(()=>profiles.inspect(f.local,f.game));
    assert.throws(()=>profiles.apply(f.local,f.game,()=>{guards++;throw Error('attempted mutation');}));
    assert.equal(guards,0);assert.deepEqual(snapshot(f),before);
  });
}
test('a newer shared generation with foreign entries in its voice group is not adopted',()=>{
  const f=sharedFixture(),name=engines.get('voice-10').spec.container;
  const text=mapper.decode(fs.readFileSync(f.p.mapper)).toString('latin1').replace(name+'?',name+'?Other.Sound,Other,123,4,|');
  fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.from(text,'latin1')));
  const before=snapshot(f);
  assert.throws(()=>profiles.inspect(f.local,f.game));assert.throws(()=>profiles.apply(f.local,f.game,()=>assert.fail('write')));
  assert.deepEqual(snapshot(f),before);
});
test('a stale owner cannot remove the voice installed by a newer Toolbox generation',()=>{
  const f=fixture(),global=loadGlobal(f),owner=fixture().local;
  assert(global.installed);
  const saved=fs.readFileSync(f.p.state),baseline=patchBaseline(f);
  // Emulate a newer Toolbox taking over using its own verified backup.
  fs.writeFileSync(f.p.mapper,baseline);
  const file=engines.get('voice-10').paths(f.local,f.game).asset;
  fs.unlinkSync(file);profiles.apply(owner,f.game,()=>{});
  const live=snapshot(f);
  assert.equal(profiles.inspect(f.local,f.game).installationState,'shared');
  assert(global.inspectClient({arch:'x64',protocolVersion:376012}).installed);
  profiles.select(f.local,'voice-05');
  const view=profiles.inspect(f.local,f.game);
  assert.equal(view.active,'voice-10');assert(view.pending);
  assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/shared/);
  assert.throws(()=>profiles.restore(f.local,f.game,()=>{}),/shared/);
  global.destructor();assert.deepEqual(snapshot(f),live);assert(fs.readFileSync(f.p.state).equals(saved));
  profiles.restore(owner,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(baseline));
});
test('pre-game patch check leaves pending voice choices and uninstalled packs alone',()=>{
  const f=sharedFixture('voice-10');fs.writeFileSync(f.p.mapper,patchBaseline(f));
  const before=snapshot(f),denied=()=>assert.fail('unexpected application');
  profiles.select(f.local,'voice-16');
  assert.equal(profiles.repairPatch(f.local,f.game,'voice-10',denied),null);
  profiles.select(f.local,'voice-05');
  assert.equal(profiles.repairPatch(f.local,f.game,'voice-05',denied),null);
  assert.deepEqual(snapshot(f),before);
  profiles.select(f.local,'voice-10');fs.unlinkSync(f.asset);
  const reset=snapshot(f);assert.equal(profiles.repairPatch(f.local,f.game,'voice-10',denied),null);
  assert.deepEqual(snapshot(f),reset);
});
function patchWatchFixture(){
  const file=path.join(root,'lib/auto.js'),module={exports:{}},native=Module.createRequire(file);
  const watcher=new (require('events').EventEmitter)(),scheduled=new Set();
  let closed=0,checks=0,warnings=0;
  watcher.close=()=>closed++;
  const mock={watch(dir,options,change){
    assert.equal(options.persistent,false);
    assert.equal(dir,path.join(temp,'S1Game','CookedPC'));
    watcher.on('change',change);return watcher;
  }};
  const context={Buffer,process,setTimeout(fn,ms){assert(ms>0);const task={fn,unref(){}};scheduled.add(task);return task;},clearTimeout(task){scheduled.delete(task);}};
  vm.runInNewContext(Module.wrap(fs.readFileSync(file,'utf8')),context,{filename:file})(module.exports,id=>id==='fs'?mock:native(id),module,file,path.dirname(file));
  const stop=module.exports.watchPatch(temp,()=>checks++,()=>warnings++);
  return {watcher,stop,scheduled,counts:()=>[checks,warnings,closed],change:name=>watcher.emit('change','rename',name)};
}
test('patch watcher waits for the final write and detaches before its own patch',()=>{
  const x=patchWatchFixture();
  x.change('Other.gpk');assert.equal(x.scheduled.size,0);
  x.change('COMPOSITEPACKAGEMAPPER.DAT');const [first]=x.scheduled;
  x.change('Other.gpk');assert(!x.scheduled.has(first));
  x.change('CompositePackageMapper.dat');assert.equal(x.scheduled.size,1);
  Array.from(x.scheduled)[0].fn();x.change('CompositePackageMapper.dat');x.stop();
  assert.equal(x.scheduled.size,0);assert.deepEqual(x.counts(),[1,0,1]);
});
for(const signal of ['stop','error'])test('patch watcher cancels pending work on '+signal,()=>{
  const x=patchWatchFixture();x.change('CompositePackageMapper.dat');
  const [queued]=x.scheduled;
  if(signal==='error')x.watcher.emit('error',Error('watch unavailable'));else x.stop();
  queued.fn();x.stop();assert.equal(x.scheduled.size,0);assert.deepEqual(x.counts(),[0,signal==='error'?1:0,1]);
});
for(const end of ['client','unload'])test('global pre-game watcher cancels on '+end,()=>{
  const f=fixture();let stops=0;
  const global=loadGlobal(f,()=>{},()=>()=>stops++);
  assert.equal(stops,0);
  if(end==='client'){global.inspectClient({arch:'x64',protocolVersion:376012});assert.equal(stops,1);}
  global.destructor();assert.equal(stops,1);
});
test('selection during play writes preference only; migration guard preserves current files',()=>{
  const f=fixture();profiles.apply(f.local,f.game,()=>{});const before=snapshot(f);profiles.select(f.local,'voice-16');assert.deepEqual(snapshot(f),before);
  assert.throws(()=>profiles.apply(f.local,f.game,()=>{throw Error('playing');}),/playing/);assert.deepEqual(snapshot(f),before);active(f,'voice-10');
});
for(const restored of [false,true])test('direct setup rejects an occupied group without writes, restored='+restored,()=>{
  const f=fixture();
  if(restored){profiles.apply(f.local,f.game,()=>{});profiles.restore(f.local,f.game,()=>{});}
  fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from('cem_elinvoice10?!','latin1')])));
  const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>assert.fail('unexpected write guard')),/still referenced/);assert.deepEqual(snapshot(f),before);
});
test('direct setup revalidates source after restore and preserves all files on failure',()=>{
  const f=fixture();profiles.apply(f.local,f.game,()=>{});profiles.restore(f.local,f.game,()=>{});
  fs.appendFileSync(path.join(f.local,engines.get('voice-10').spec.source),'tamper');
  const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>assert.fail('unexpected write guard')),/integrity/);assert.deepEqual(snapshot(f),before);
});
test('a partial update with the older mapper preserves validation and recovery',()=>{
  const f=fixture(),newReplace=mapper.replaceIntoUnusedGroup;
  try{
    delete mapper.replaceIntoUnusedGroup;
    profiles.apply(f.local,f.game,()=>{});active(f,'voice-10');
    profiles.select(f.local,'voice-16');profiles.apply(f.local,f.game,()=>{});active(f,'voice-16');
    profiles.restore(f.local,f.game,()=>{});assert(fs.readFileSync(f.p.mapper).equals(f.bytes));
    fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(f.bytes),Buffer.from('cem_elinvoice16?!','latin1')])));
    const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/still referenced/);assert.deepEqual(snapshot(f),before);
  }finally{mapper.replaceIntoUnusedGroup=newReplace;}
});
test('already installed recognition needs no guard or resource writes',()=>{const f=fixture();profiles.apply(f.local,f.game,()=>{});const before=snapshot(f);assert.equal(profiles.apply(f.local,f.game,()=>{throw Error('guard should not run');}).changed,false);assert.deepEqual(snapshot(f),before);});
for(const kind of ['file','case-alias-group'])test('destination '+kind+' collision rejected before removing active voice',()=>{
  const f=fixture();profiles.apply(f.local,f.game,()=>{});profiles.select(f.local,'voice-16');const p=engines.get('voice-16').paths(f.local,f.game);
  if(kind==='file')fs.writeFileSync(p.asset,'unrelated file');else fs.writeFileSync(p.mapper,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(p.mapper)),Buffer.from('cem_elinvoice16?!','latin1')])));
  const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/already in use/);assert.deepEqual(snapshot(f),before);
});
test('corrupt requested audio does not remove the active voice',()=>{const f=fixture();profiles.apply(f.local,f.game,()=>{});profiles.select(f.local,'voice-16');fs.appendFileSync(path.join(f.local,engines.get('voice-16').spec.source),'tamper');const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/integrity/);assert.deepEqual(snapshot(f),before);});
for(const kind of ['negative-header','conflated-header-fields','stale-generation-names','stale-generation-exports','NUL-in-mod-target'])test('preflight rejects '+kind+' even with a matching declared asset hash',()=>{
  const f=fixture(),spec=engines.get('voice-10').spec,file=path.join(f.local,spec.source),bytes=fs.readFileSync(file),start=spec.routes[0].replacement.offset,summary=start+16+bytes.readInt32LE(start+12);
  if(kind==='negative-header')bytes.writeInt32LE(-1,start+8);
  else if(kind==='conflated-header-fields')bytes.writeInt32LE(bytes.readInt32LE(start+8),summary+32);
  else if(kind==='stale-generation-names')bytes.writeInt32LE(bytes.readInt32LE(summary+4)-1,summary+72);
  else if(kind==='stale-generation-exports')bytes.writeInt32LE(bytes.readInt32LE(summary+12)-1,summary+68);
  else bytes[summary-1]=0;
  fs.writeFileSync(file,bytes);const before=fs.readFileSync(f.p.mapper);
  assert.throws(()=>legacy.forSpec(Object.assign({},spec,{sourceSha256:hash(bytes)})).readSource(f.local),/GPK header|summary offsets|generation counts|target mismatch/);assert(fs.readFileSync(f.p.mapper).equals(before));
});
for(const kind of ['missing-five-bulk-descriptors','invalid-ninth-bulk-pointer','foreign-object-context','invalid-wave-format'])test('native preflight rejects '+kind+' before resource writes',()=>{
  const f=fixture(),spec=engines.get('voice-10').spec,file=path.join(f.local,spec.source),bytes=fs.readFileSync(file),row=spec.routes[0].replacement;
  const verify=require('../lib/native-verify'),wave=verify(bytes,row.offset,row.offset+row.size).waves[0];assert.equal(row.offset,0);
  if(kind==='missing-five-bulk-descriptors')bytes.writeInt32LE(wave.serialSize-80,wave.sizeOffset);
  else if(kind==='invalid-ninth-bulk-pointer')bytes.writeInt32LE(0,wave.bulkPointers[8]);
  else if(kind==='foreign-object-context')bytes.writeInt32LE(1023,wave.serialOffset);
  else bytes.writeInt32LE(0,wave.properties.SampleRate.at);
  fs.writeFileSync(file,bytes);const before=snapshot(f);
  assert.throws(()=>legacy.forSpec(Object.assign({},spec,{sourceSha256:hash(bytes)})).readSource(f.local),/Invalid native sound package/);assert.deepEqual(snapshot(f),before);
});
test('foreign installed source hash is refused unchanged',()=>{const f=fixture();profiles.apply(f.local,f.game,()=>{});const value=state(f);value.sourceHash='f'.repeat(64);fs.writeFileSync(f.p.state,JSON.stringify(value));const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/could not be verified/);assert.deepEqual(snapshot(f),before);});
test('explicit valid selection recovers corrupt and retired preferences',()=>{const f=fixture(),file=path.join(f.local,'data/selection.json');fs.mkdirSync(path.dirname(file),{recursive:true});for(const value of ['broken',JSON.stringify({version:1,profile:'legacy-jp18'})]){fs.writeFileSync(file,value);assert.throws(()=>profiles.selection(f.local));profiles.select(f.local,'voice-10');assert.equal(profiles.selection(f.local),'voice-10');}assert.throws(()=>profiles.select(f.local,'../../escape'),/Unknown voice/);});
test('selective unrelated mapper changes survive switching and restoring',()=>{const f=fixture();profiles.apply(f.local,f.game,()=>{});const bytes=fs.readFileSync(f.p.mapper);fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(bytes),Buffer.from('new_ui?New.UI,New,10,20,|!','latin1')])));profiles.select(f.local,'voice-16');profiles.apply(f.local,f.game,()=>{});profiles.restore(f.local,f.game,()=>{});assert(mapper.parse(fs.readFileSync(f.p.mapper)).rows.has('New.UI'));});
test('prepared installations resume both before and after the mapper commit',()=>{
  for(const committed of [false,true]){const f=fixture();profiles.apply(f.local,f.game,()=>{});const value=state(f);value.status='prepared';value.userField={retained:true};fs.writeFileSync(f.p.state,JSON.stringify(value));if(!committed)fs.writeFileSync(f.p.mapper,f.bytes);profiles.select(f.local,'voice-16');profiles.apply(f.local,f.game,()=>{});active(f,'voice-16');assert.deepEqual(state(f).userField,{retained:true});}
});
test('foreign mapper change during a pending restore is rejected without writes',()=>{
  const f=fixture();profiles.apply(f.local,f.game,()=>{});const value=state(f);value.status='restoring';value.restoring={beforeHash:hash(fs.readFileSync(f.p.mapper)),afterHash:hash(f.bytes)};fs.writeFileSync(f.p.state,JSON.stringify(value));fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(f.p.mapper)),Buffer.from('foreign_ui?Foreign.UI,Foreign,1,2,|!','latin1')])));profiles.select(f.local,'voice-16');const before=snapshot(f);assert.throws(()=>profiles.apply(f.local,f.game,()=>{}),/pending voice restoration/);assert.deepEqual(snapshot(f),before);
});
test('fresh pending client requests guarded migration; attached client retains verified current profile',()=>{const f=fixture(),global=loadGlobal(f);active(f,'voice-10');global.chooseVoice('voice-16');assert.equal(global.inspectClient({arch:'x64',path:'fixture',protocolVersion:null}).installed,false);assert.equal(global.inspectClient({arch:'x64',path:'fixture',protocolVersion:376012}).installed,true);global.installClient(f.game,()=>{});active(f,'voice-16');global.destructor();assert(fs.readFileSync(f.p.mapper).equals(f.bytes));});
test('native Original returns to exact native routes and is ready without a custom GPK',()=>{const f=fixture();legacy.apply(f.local,f.game,()=>{});profiles.select(f.local,'voice-05');const global=loadGlobal(f);assert.equal(global.activeVoice,'Voice 05 - Original');assert(fs.readFileSync(f.p.mapper).equals(f.bytes));assert(!fs.existsSync(f.p.asset));active(f,'voice-05');global.destructor();});
for(const selective of [false,true])for(const point of ['pending-prefix','pending-commit','mapper-prefix','mapper-commit','asset-delete','final-prefix','final-commit'])test('real worker exit during '+point+(selective?' with unrelated changes':'')+' resumes without overwriting abandoned temps',()=>{
  const f=fixture();profiles.apply(f.local,f.game,()=>{});profiles.select(f.local,'voice-16');
  if(selective)fs.writeFileSync(f.p.mapper,mapper.encode(Buffer.concat([mapper.decode(fs.readFileSync(f.p.mapper)),Buffer.from('new_ui?New.UI,New,10,20,|!','latin1')])));
  const result=cp.spawnSync(process.execPath,[__filename],{env:Object.assign({},process.env,{ELIN_PROFILE_CRASH:JSON.stringify({local:f.local,game:f.game,point})}),encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(result.status,86,result.stderr);
  const files=[];for(const dir of [f.p.data,path.dirname(f.p.mapper)])for(const name of fs.readdirSync(dir))if(name.endsWith('.tmp')){const file=path.join(dir,name);files.push([file,hash(fs.readFileSync(file))]);}
  profiles.apply(f.local,f.game,()=>{});active(f,'voice-16');for(const [file,digest] of files)assert.equal(hash(fs.readFileSync(file)),digest);if(selective)assert(mapper.parse(fs.readFileSync(f.p.mapper)).rows.has('New.UI'));
});
test('Elin login maps all character slots to local slot 04 only on a verified client',()=>{
  let login,state;
  const messages=[],client={installed:true};
  const mod={majorPatchVersion:100,clientMod:client,globalMod:{installed:true,activeVoice:'Voice 10',reportPlayer:value=>{state=value;}},
    command:{add(){},remove(){},message:line=>messages.push(line)},hook:(name,v,opt,fn)=>{if(name==="S_LOGIN")login=fn;},unhook(){}};
  const network=new(require('../lib/network'))(mod);
  for(const slot of [15,...Array.from({length:23},(_,i)=>i)]){
    const e={templateId:11002,appearance:{voice:slot,skinColor:77,tattoos:16}};
    assert.equal(login(e),slot===4?undefined:true);
    assert.deepEqual(e.appearance,{voice:4,skinColor:77,tattoos:16});
    assert.equal(state.characterVoice,slot);assert.equal(state.clientVoice,4);
    assert.equal(state.localVoiceOverride,slot!==4);assert.equal(state.voiceMatchesPack,true);
    const packed={templateId:11002,appearance:0xa500010203040506n | (BigInt(slot)<<48n)};
    assert.equal(login(packed),slot===4?undefined:true);assert.equal(packed.appearance,0xa504010203040506n);
  }
  for(const slot of [23,249,255,256,-1,null]){
    const e={templateId:11002,appearance:{voice:slot}};
    messages.length=0;assert.equal(login(e),undefined);assert.equal(e.appearance.voice,slot);
    assert(!messages.some(line=>line.includes('active locally')));assert.equal(state.voiceMatchesPack,false);
  }
  client.installed=false;
  const e={templateId:11002,appearance:{voice:15}};
  assert.equal(login(e),undefined);assert.equal(e.appearance.voice,15);
  client.installed=true;e.templateId=10102;assert.equal(login(e),undefined);assert.equal(e.appearance.voice,15);
  network.destructor();
});
test('a later verified installation clears a prior deferred setup error, without writing game files',()=>{
  const f=fixture(),global=loadGlobal(f,()=>{throw Error('Game open');});
  const diagnostic=()=>JSON.parse(fs.readFileSync(path.join(f.local,'data/diagnostics.json')));
  assert.equal(diagnostic().error,'Game open');
  profiles.apply(f.local,f.game,()=>{});
  const before=snapshot(f);
  assert.equal(global.inspectClient({arch:'x64',path:'fixture',protocolVersion:376012}).installed,true);
  assert.equal(diagnostic().stage,'existing-installation-verified');
  assert(!Object.hasOwn(diagnostic(),'error'));assert.deepEqual(snapshot(f),before);
});
test('status rejects launcher resets without writing files and recovers after repair',()=>{
  const f=fixture(),global=loadGlobal(f),messages=[],packets=[];
  let command;
  const network=new(require('../lib/network'))({globalMod:global,clientMod:{game:f.game,installed:true},majorPatchVersion:100,
    hook(){},unhook(){},warn(){},toClient:(n,v,event)=>packets.push(event),
    command:{add:(_,fn)=>{command=fn;},remove(){},message:line=>messages.push(line)}});
  active(f,'voice-10');
  const verifiedMapper=fs.readFileSync(f.p.mapper);
  fs.writeFileSync(f.p.mapper,f.bytes);
  const before=snapshot(f),view=global.voiceStatus(f.game);
  assert.equal(view.active,null);assert.equal(view.pending,true);assert.equal(view.installationState,'recovering');
  assert.equal(profiles.inspect(f.local,f.game).alreadyInstalled,false);
  command('status');assert.match(messages.at(-1),/not verified/i);assert.doesNotMatch(messages.at(-1),/up to date/i);
  command('game');assert.match(packets.at(-1).body,/Active: Not verified/);
  assert.deepEqual(snapshot(f),before);
  fs.writeFileSync(f.p.mapper,verifiedMapper);active(f,'voice-10');
  command('status');assert.match(messages.at(-1),/Up to date/);
  fs.writeFileSync(engines.get('voice-10').paths(f.local,f.game).asset,'changed');
  profiles.select(f.local,'voice-16');
  const changed=snapshot(f);
  assert.throws(()=>profiles.status(f.local,f.game),/missing|changed/);
  command('status');assert.match(messages.at(-1),/not verified/i);
  command('game');assert.match(packets.at(-1).body,/Active: Not verified/);
  assert.match(packets.at(-1).body,/Selected: Voice 16/);
  assert.deepEqual(snapshot(f),changed);network.destructor();
});
test('native panel selection, status, local-only login overrides and cleanup',()=>{
  const f=fixture(),global=loadGlobal(f),messages=[],packets=[];let command,login,removed=false,unhooked=false;
  const network=new(require('../lib/network'))({globalMod:global,clientMod:{game:f.game,installed:true},majorPatchVersion:100,hook:(n,v,o,fn)=>{assert.equal(v,({S_LOGIN:14,S_RETURN_TO_LOBBY:1,S_UNICAST_TRANSFORM_DATA:6,S_USER_CHANGE_FACE_CUSTOM:2})[n]);if(n==='S_LOGIN')login=fn;return 7;},unhook:id=>{assert.equal(id,7);unhooked=true;},warn(){},toClient:(name,version,data)=>packets.push({name,version,data}),command:{add:(aliases,fn)=>{assert(aliases.includes('voice'));command=fn;},remove:()=>{removed=true;},message:text=>messages.push(text)}});
  const before=snapshot(f);command();assert.equal(packets[0].name,'S_ANNOUNCE_UPDATE_NOTIFICATION');assert.equal((packets[0].data.body.match(/admincommand:/g)||[]).length,7);assert(packets[0].data.body.includes('Voice 10 [Selected]'));
  command('select','voice-16');assert.deepEqual(snapshot(f),before);command('status');assert(messages.some(s=>s.includes('Active: Voice 10 | Selected: Voice 16')));
  const event={templateId:11002,appearance:{voice:0,skinColor:12}};assert.equal(login(event),true);assert.deepEqual(event.appearance,{voice:4,skinColor:12});assert.equal(messages[messages.length-1],'Voice 10 active locally.');
  global.activeVoice='Voice 16';login({templateId:11002,appearance:{voice:4}});assert.equal(messages[messages.length-1],'Voice 16 active locally.');
  const other={templateId:10102,appearance:{voice:0}};assert.equal(login(other),undefined);assert.equal(other.appearance.voice,0);
  network.destructor();assert(removed&&unhooked);global.destructor();
});
}finally{
  if(process.env.ELIN_PROFILE_REPORT)fs.writeFileSync(process.env.ELIN_PROFILE_REPORT,JSON.stringify({node:process.versions.node,results,liveGameWrites:false,livePlaybackVerified:false},null,2)+'\n');
  fs.rmSync(temp,{recursive:true,force:true});
}
process.exitCode=results.some(result=>!result.passed)?1:0;
