import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('HTTP场控逐个点播完整52个表情动作，弹幕触发、去重、配置与切模式均走真实服务',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'avatar-api-')),port=46000+Math.floor(Math.random()*3000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
 const request=async(route,data)=>{const r=await fetch(base+route,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:r.status,value:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});
  await request('/api/broadcast-mode',{mode:'lounge'});await request('/api/config',{loungeAvatarAuto:false,loungeSubtitleTop:855});const catalog=(await request('/api/lounge/avatar/catalog')).value.items;assert.equal(catalog.filter(x=>x.kind!=='preset').length,52);
  let serial=0;for(const item of catalog){const r=await request('/api/lounge/avatar',{id:item.id});assert.equal(r.status,200);assert.equal(r.value.cue.itemId,item.id);assert.ok(r.value.cue.id>serial);serial=r.value.cue.id;}
  assert.equal((await request('/api/lounge/avatar',{id:'invalid'})).status,400);
  const comment={type:'comment',id:'avatar-command-1',text:'表情 爱心眼',name:'观众甲'};await request('/api/events',comment);let s=(await request('/api/state')).value;assert.equal(s.loungeAvatar.cue.key,'love');const first=s.loungeAvatar.cue.id;await request('/api/events',comment);s=(await request('/api/state')).value;assert.equal(s.loungeAvatar.cue.id,first);
  await request('/api/events',{...comment,id:'avatar-command-2',text:'动作 挤番茄酱'});s=(await request('/api/state')).value;assert.equal(s.loungeAvatar.cue.motion,'Ketchup');assert.ok(s.loungeAvatar.cue.expressions.includes('蛋包饭'));
  assert.equal(s.config.loungeAvatarAuto,false);assert.equal(s.config.loungeSubtitleTop,855);
  await request('/api/broadcast-mode',{mode:'work'});assert.equal((await request('/api/state')).value.loungeAvatar.cue,null);
 }finally{await request('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
