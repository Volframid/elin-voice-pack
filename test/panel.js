'use strict';
const assert=require('assert').strict,fs=require('fs'),path=require('path'),vm=require('vm'),Module=require('module'),{EventEmitter}=require('events');
const channel='cem-elin-voice-panel-v1',file=path.resolve(__dirname,'../lib/panel.js'),tests=[];
function fixture(options={}){
  const ipc=new EventEmitter(),windows=[],warnings=[],selected=[];let fallback=0,failState=false;
  class Window extends EventEmitter{
    constructor(config){super();this.config=config;this.destroyed=false;this.minimized=false;this.shown=0;this.focused=0;this.raised=0;this.topmost=false;windows.push(this);this.webContents=new EventEmitter();if(!options.missingFrame)this.webContents.mainFrame={};this.messages=[];this.webContents.send=(...args)=>this.messages.push(args);this.webContents.setWindowOpenHandler=fn=>{this.openHandler=fn;};this.loaded=new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});}
    isDestroyed(){return this.destroyed;}isMinimized(){return this.minimized;}
    restore(){this.minimized=false;this.emit('restore');}setAlwaysOnTop(value){this.topmost=value;}
    show(){this.shown++;}focus(){this.focused++;}moveTop(){this.raised++;}
    minimize(){this.minimized=true;this.emit('minimize');}close(){this.destroy();}
    destroy(){if(!this.destroyed){this.destroyed=true;this.emit('closed');}}
    loadFile(target){this.target=target;return this.loaded;}
  }
  const module={exports:{}},native=Module.createRequire(file);
  const electron=options.missing?{}:{BrowserWindow:Window,ipcMain:ipc,screen:{getPrimaryDisplay:()=>({workAreaSize:{width:1280,height:720}})}};
  vm.runInThisContext(Module.wrap(fs.readFileSync(file,'utf8')),{filename:file})(module.exports,name=>name==='electron'?electron:native(name),module,file,path.dirname(file));
  const controller={state(){if(failState)throw Error('state fixture unavailable');return {voices:[{id:'voice-10',label:'Voice 10'},{id:'voice-16',label:'Voice 16'}]};},select(id){selected.push(id);if(options.rejectSelect)throw Error('save fixture rejected');},fallback(){fallback++;}};
  const panel=module.exports({warn:m=>warnings.push(m)},controller);
  const send=(window,type,value,sender=window.webContents,frame=window.webContents.mainFrame)=>ipc.emit(channel,{sender,senderFrame:frame},type,value);
  return {panel,windows,warnings,selected,ipc,send,get fallback(){return fallback;},failState(){failState=true;}};
}
async function test(name,fn){try{await fn();tests.push({name,passed:true});console.log('PASS '+name);}catch(error){tests.push({name,passed:false,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);}}
(async()=>{
await test('secure custom frame, primary-display bounds and explicit foreground presentation',()=>{const f=fixture();assert(f.panel.show());const w=f.windows[0];assert.equal(w.config.frame,false);assert.equal(w.config.height,680);assert.deepEqual(w.config.webPreferences.nodeIntegration,false);assert.equal(w.config.webPreferences.contextIsolation,true);assert.equal(w.config.webPreferences.sandbox,true);w.emit('ready-to-show');assert(w.topmost&&w.shown&&w.focused&&w.raised);assert.equal(f.ipc.listenerCount(channel),1);assert.equal(w.openHandler().action,'deny');let prevented=false;w.webContents.emit('will-navigate',{preventDefault(){prevented=true;}});assert(prevented);f.panel.close();assert.equal(f.ipc.listenerCount(channel),0);});
await test('only owning main frame can select a whitelisted voice',()=>{const f=fixture();f.panel.show();const w=f.windows[0];f.send(w,'select',{id:'voice-16'},{});f.send(w,'select',{id:'voice-16'},w.webContents,{});for(const senderFrame of [null,undefined])f.ipc.emit(channel,{sender:w.webContents,senderFrame},'select',{id:'voice-16'});assert.deepEqual(f.selected,[]);f.send(w,'select',{id:'../../anything'});assert.deepEqual(f.selected,[]);f.send(w,'select',{id:'voice-16'});assert.deepEqual(f.selected,['voice-16']);assert(f.warnings.length===1);f.panel.close();});
await test('focus raises only on open and releases after genuine interaction and blur',()=>{const f=fixture();f.panel.show();const w=f.windows[0];w.emit('ready-to-show');w.emit('blur');assert(w.topmost);f.send(w,'interacted',{presentation:999});w.emit('blur');assert(w.topmost);f.send(w,'interacted',{presentation:1});w.emit('blur');assert.equal(w.topmost,false);f.panel.show();assert(w.topmost);assert.equal(f.windows.length,1);f.send(w,'minimize');assert(w.minimized&&!w.topmost);f.panel.show();assert(!w.minimized&&w.topmost);f.panel.close();});
await test('state/save failures stay inside the panel and do not close the module',()=>{const f=fixture({rejectSelect:true});f.panel.show();const w=f.windows[0];f.send(w,'select',{id:'voice-10'});assert(w.messages.some(x=>x[1]==='notice'));f.failState();assert.doesNotThrow(()=>f.panel.update());w.emit('focus');assert(!w.destroyed);assert(f.warnings.length>=2);f.panel.close();});
await test('load failure cleans listener and invokes native fallback once',async()=>{const f=fixture();f.panel.show();const w=f.windows[0];w.reject(Error('load fixture rejected'));await Promise.resolve();await Promise.resolve();assert(w.destroyed);assert.equal(f.ipc.listenerCount(channel),0);assert.equal(f.fallback,1);f.panel.close();});
await test('late old-window failure cannot affect a reopened or disposed panel',async()=>{const f=fixture();f.panel.show();const old=f.windows[0];old.close();f.panel.show();const current=f.windows[1];old.reject(Error('old load aborted'));await Promise.resolve();await Promise.resolve();assert(!current.destroyed);assert.equal(f.fallback,0);assert.equal(f.ipc.listenerCount(channel),1);f.panel.close();current.reject(Error('closed load aborted'));await Promise.resolve();await Promise.resolve();assert.equal(f.fallback,0);assert.equal(f.ipc.listenerCount(channel),0);assert.equal(f.panel.show(),false);});
await test('missing Electron desktop support returns native-menu fallback signal',()=>{const f=fixture({missing:true});assert.equal(f.panel.show(),false);assert.equal(f.windows.length,0);f.panel.close();});
await test('runtime without main-frame identity closes partial window and removes listener',()=>{const f=fixture({missingFrame:true});assert.equal(f.panel.show(),false);assert(f.windows[0].destroyed);assert.equal(f.ipc.listenerCount(channel),0);assert.equal(f.warnings.length,1);f.panel.close();});
if(process.env.ELIN_PANEL_REPORT)fs.writeFileSync(process.env.ELIN_PANEL_REPORT,JSON.stringify({node:process.versions.node,tests,gameFilesChanged:false,preferencesChanged:false},null,2)+'\n');
process.exitCode=tests.some(t=>!t.passed)?1:0;
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
