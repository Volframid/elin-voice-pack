'use strict';
const path=require('path'),{spawnSync}=require('child_process');
module.exports=function assertGameClosed() {
  const result=spawnSync(path.join(process.env.SystemRoot||'C:/Windows','System32','tasklist.exe'),['/FI','IMAGENAME eq TERA.exe','/FO','CSV','/NH'],{windowsHide:true,encoding:'utf8',timeout:10000});
  if(result.error || result.status!==0) throw Error('Cannot verify that TERA is closed; no installation changes were made.');
  if(/"TERA\.exe"/i.test(result.stdout)) throw Error('Close TERA completely before installing or restoring the voice pack.');
};
