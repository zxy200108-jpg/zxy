import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('真实HTTP突发弹幕均经抖音映射进入回复，不再静默丢弃；网络模式持久化',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'reply-burst-')),port=48000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
 const req=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});return {code:r.status,value:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.once('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});
  assert.equal((await req('/api/douyin')).value.networkMode,'auto');assert.equal((await req('/api/douyin/settings',{networkMode:'direct'})).code,200);assert.equal((await req('/api/douyin')).value.networkMode,'direct');assert.equal((await req('/api/douyin/settings',{networkMode:'bad'})).code,400);
  await req('/api/command',{action:'start'});
  assert.equal((await req('/api/state')).value.config.subtitleTop,650);await req('/api/config',{subtitleTop:630});await req('/api/command',{action:'preview-subtitle'});const preview=(await req('/api/state')).value;assert.equal(preview.config.subtitleTop,630);assert.equal(preview.system.subtitlePreview,true);
  const burst=Array.from({length:20},(_,i)=>req('/api/douyin/test',{id:'burst-'+i,room:'test',type:'comment',name:'观众'+i,userId:'u'+i,text:'你叫什么名字'+i}));
  const results=await Promise.all(burst);assert.ok(results.every(r=>r.code===200));
  let state;for(let i=0;i<30;i++){state=(await req('/api/state')).value;if(state.system.replies.delivery.replied===20)break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(state.system.replies.delivery.received,20);assert.equal(state.system.replies.delivery.replied,20);assert.equal(state.system.replies.delivery.overloaded,0);assert.equal(state.utterances.filter(x=>x.kind==='comment').length,20);assert.equal(state.system.douyin.received,20);assert.equal(state.system.douyinConnected,false);
  const diagnostics=(await req('/api/diagnostics')).value;assert.equal(diagnostics.replies.delivery.replied,20);assert.equal(diagnostics.douyin.networkMode,'direct');assert.equal(JSON.stringify(diagnostics).includes('观众'),false);assert.equal(JSON.stringify(diagnostics).includes('你叫什么名字'),false);assert.equal(diagnostics.douyin.room,undefined);
 }finally{await req('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
