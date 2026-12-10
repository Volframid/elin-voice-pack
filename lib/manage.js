'use strict';
const fs=require('fs'),path=require('path'),install=require('./profiles'),guard=require('./process-guard'),auto=require('./auto');
const root=path.resolve(__dirname,'..');
try{
  const action=process.argv[2]||'status';
  if(!['status','restore'].includes(action))throw Error('Supported maintenance actions: status, restore. Game folders are detected automatically by Toolbox.');
  const clients=auto.read(root);
  if(!clients.length)console.log('No TERA client detected yet. Start Toolbox before launching the game; detection and setup are automatic.');
  for(const game of clients){
    const p=install.paths(root,game);
    if(action==='restore')console.log(JSON.stringify({game,result:install.restore(root,game,guard)},null,2));
    else console.log(JSON.stringify({game,voice:install.status(root,game),installation:fs.existsSync(p.state)?JSON.parse(fs.readFileSync(p.state,'utf8')):null},null,2));
  }
}catch(error){console.error(error.message);process.exitCode=1;}
