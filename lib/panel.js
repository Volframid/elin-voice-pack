'use strict';
const path=require('path');
const channel='cem-elin-voice-panel-v1';

module.exports=function createPanel(mod,controller){
  let window=null,ipc=null,disposed=false,presentation=0,interacted=false;
  function alive(){return window&&!window.isDestroyed();}
  function update(){
    if(!alive())return;
    try{window.webContents.send(channel,'state',controller.state());}
    catch(error){mod.warn('Voice panel: '+error.message);if(alive())window.webContents.send(channel,'notice','Voice status could not be read. Please reopen the panel.');}
  }
  function release(target){if(target&&!target.isDestroyed())target.setAlwaysOnTop(false);}
  function present(target){
    if(disposed||!target||target.isDestroyed())return;
    presentation++;interacted=false;
    target.webContents.send(channel,'presentation',presentation);
    if(target.isMinimized())target.restore();
    target.setAlwaysOnTop(true,process.platform==='win32'?'pop-up-menu':'floating');
    target.show();if(typeof target.moveTop==='function')target.moveTop();target.focus();update();
  }
  function detach(target){
    if(window!==target)return;
    if(ipc)ipc.removeListener(channel,receive);
    ipc=null;window=null;interacted=false;
  }
  function unavailable(error,target){
    if(window!==target||disposed)return;
    mod.warn('Voice panel: '+error.message);
    if(target&&!target.isDestroyed())target.destroy();detach(target);
    if(!disposed&&controller.fallback)controller.fallback();
  }
  function receive(event,type,value){
    if(!alive()||event.sender!==window.webContents)return;
    if(!event.senderFrame||!window.webContents.mainFrame||event.senderFrame!==window.webContents.mainFrame)return;
    try{
      if(type==='init')return update();
      if(type==='close')return window.close();
      if(type==='minimize')return window.minimize();
      if(type==='interacted'){
        if(value&&value.presentation===presentation)interacted=true;
        return;
      }
      if(type==='select'){
        const state=controller.state();
        if(!value||typeof value.id!=='string'||!state.voices.some(voice=>voice.id===value.id))throw Error('Unknown voice selection.');
        controller.select(value.id);update();
      }
    }catch(error){
      mod.warn('Voice panel: '+error.message);
      if(alive())window.webContents.send(channel,'notice','Your selection could not be saved. Please try again.');
    }
  }
  function show(){
    if(disposed)return false;
    if(alive()){present(window);return true;}
    try{
      const electron=require('electron');
      if(typeof electron.BrowserWindow!=='function')return false;
      const area=electron.screen.getPrimaryDisplay().workAreaSize;
      const width=Math.min(1040,Math.max(600,area.width-40)),height=Math.min(780,Math.max(500,area.height-40));
      const target=new electron.BrowserWindow({title:'Elin Voice Pack',width,height,minWidth:Math.min(800,width),minHeight:Math.min(600,height),show:false,frame:false,backgroundColor:'#101217',autoHideMenuBar:true,
        webPreferences:{preload:path.join(__dirname,'../ui/preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,enableRemoteModule:false}});
      window=target;ipc=electron.ipcMain;ipc.on(channel,receive);
      if(!target.webContents.mainFrame)throw Error('Desktop panel requires a compatible Electron runtime.');
      target.webContents.on('will-navigate',event=>event.preventDefault());
      if(typeof target.webContents.setWindowOpenHandler==='function')target.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      else target.webContents.on('new-window',event=>event.preventDefault());
      target.once('ready-to-show',()=>{if(window===target)present(target);});
      target.on('focus',()=>{try{update();}catch(error){mod.warn('Voice panel: '+error.message);}});
      target.on('blur',()=>{if(interacted)release(target);});
      for(const event of ['hide','minimize'])target.on(event,()=>release(target));
      target.on('closed',()=>detach(target));
      target.loadFile(path.join(__dirname,'../ui/index.html')).catch(error=>unavailable(error,target));
      return true;
    }catch(error){
      mod.warn('Desktop voice panel unavailable: '+error.message);
      const target=window;if(target&&!target.isDestroyed())target.destroy();if(target)detach(target);
      return false;
    }
  }
  return {show,update,close(){disposed=true;const target=window;if(target&&!target.isDestroyed())target.close();if(target)detach(target);}};
};
