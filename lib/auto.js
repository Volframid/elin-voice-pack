'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process');
function resolveGame(input){
  if(typeof input!=='string'||!path.isAbsolute(input))throw Error('Toolbox did not provide an absolute client path.');
  const roots=[input,path.dirname(input),path.dirname(path.dirname(input))].map(p=>path.resolve(p));
  const matches=[...new Set(roots)].filter(p=>fs.existsSync(path.join(p,'Binaries/TERA.exe'))&&fs.existsSync(path.join(p,'S1Game/CookedPC/CompositePackageMapper.dat')));
  if(matches.length!==1)throw Error('The Toolbox client path does not identify one TERA installation.');
  return matches[0];
}
function read(root){
  const file=path.join(root,'data/clients.json');let clients=[];
  if(fs.existsSync(file)){
    if(fs.statSync(file).size>65536)throw Error('Invalid remembered client list.');
    const value=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!value||value.version!==1||!Array.isArray(value.clients)||value.clients.length>16||value.clients.some(p=>typeof p!=='string'||!path.isAbsolute(p)))throw Error('Invalid remembered client list.');
    clients=value.clients;
  }
  const legacy=path.join(root,'data/client.json');
  if(fs.existsSync(legacy)){
    const value=JSON.parse(fs.readFileSync(legacy,'utf8'));
    if(!value||typeof value.gameRoot!=='string'||!path.isAbsolute(value.gameRoot))throw Error('Invalid previous client preference.');
    clients=clients.concat(value.gameRoot);
  }
  const unique=new Map();for(const p of clients)unique.set(path.resolve(p).toLowerCase(),path.resolve(p));
  if(unique.size>16)throw Error('Too many remembered clients.');return [...unique.values()];
}
function remember(root,game){
  const clients=read(root);if(clients.some(p=>p.toLowerCase()===game.toLowerCase()))return;
  if(clients.length>=16)throw Error('Remembered client limit reached.');clients.push(game);
  const directory=path.join(root,'data');fs.mkdirSync(directory,{recursive:true});
  const file=path.join(directory,'clients.json'),temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify({version:1,clients},null,2)+'\n',{flag:'wx'});
  try{fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
const FRESH_GUARD=[
  "$ErrorActionPreference='Stop'",
  "$games=@(Get-CimInstance Win32_Process -Filter \"Name='TERA.exe'\")",
  "if($games.Count -ne 1){throw 'Another TERA client is running or the fresh client exited.'}",
  "$game=$games[0]",
  "if($game.ProcessId -ne [int]$env:CEM_VOICE_PID -or !$game.ExecutablePath){throw 'Client process identity mismatch.'}",
  "$exe=[System.IO.Path]::GetFullPath($game.ExecutablePath)",
  "$bin=[System.IO.Path]::GetFullPath($env:CEM_VOICE_BIN).TrimEnd([char]92)+[char]92",
  "$root=[System.IO.Path]::GetFullPath($env:CEM_VOICE_ROOT).TrimEnd([char]92)+[char]92+'Binaries'+[char]92",
  "if(!$exe.StartsWith($bin,[System.StringComparison]::OrdinalIgnoreCase) -or !$exe.StartsWith($root,[System.StringComparison]::OrdinalIgnoreCase)){throw 'Client path mismatch.'}",
  "$f=[System.IO.File]::Open($env:CEM_VOICE_MAP,[System.IO.FileMode]::Open,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None)",
  "$f.Dispose()"
].join(';');
function guardFresh(game,context,spawn=cp.spawnSync){
  if(process.platform!=='win32'||!context||!Number.isSafeInteger(context.pid)||context.pid<1||typeof context.bin!=='string'||!path.isAbsolute(context.bin)||typeof context.isReady!=='function'||context.isReady())throw Error('No verified fresh-client installation window.');
  const result=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',FRESH_GUARD],{encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:131072,
    env:Object.assign({},process.env,{CEM_VOICE_PID:String(context.pid),CEM_VOICE_BIN:context.bin,CEM_VOICE_ROOT:game,CEM_VOICE_MAP:path.join(game,'S1Game/CookedPC/CompositePackageMapper.dat')})});
  if(result.error||result.status!==0||context.isReady())throw Error('Fresh-client verification failed; automatic voice setup deferred.');
}
// A launcher can publish a new mapper after Toolbox has already started.
// Watch only until first client detection. Coalesce patch writes, never poll
// during play, and stop before our own repair so we cannot fight the updater.
function watchPatch(game,check,onError){
  const dir=path.join(game,'S1Game','CookedPC');
  let timer=null,stopped=false;
  const stop=()=>{
    if(stopped)return;
    stopped=true;clearTimeout(timer);watcher.close();
  };
  const watcher=fs.watch(dir,{persistent:false},(_event,name)=>{
    if(stopped || (!timer && String(name).toLowerCase()!=='compositepackagemapper.dat'))return;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(stopped)return;
      stop();
      try{check();}catch(error){onError(error);}
    },5000);
    timer.unref();
  });
  watcher.on('error',error=>{if(!stopped){stop();onError(error);}});
  return stop;
}
module.exports={resolveGame,read,remember,guardFresh,watchPatch};
