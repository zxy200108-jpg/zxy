import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('真实HTTP链路：鲜花切换、导入点歌歌词、媒体Range、租约报告和切回停歌',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'dual-api-')),port=40000+Math.floor(Math.random()*5000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
 const request=async(route,data)=>{const r=await fetch(base+route,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:r.status,value:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});
  await request('/api/command',{action:'start'});await request('/api/config',{autoPatrol:false});
  assert.equal((await request('/api/config',{bgmTrack:'local'})).status,400);
  const raw={type:'gift',id:'flower-1',room:'123',userId:'u1',name:'观众甲',giftName:'玫瑰',giftId:'rose',combo:true,groupId:'group1',repeatCount:1};await request('/api/douyin/test',raw);assert.equal((await request('/api/state')).value.state.broadcastMode,'lounge');assert.equal((await request('/api/douyin/test',raw)).value.duplicate,true);
  await request('/api/douyin/test',{...raw,id:'flower-2',repeatCount:10});assert.equal((await request('/api/state')).value.state.broadcastMode,'lounge');
  const fixture=await readFile(path.join(root,'public/media/lounge-bgm.wav'));let r=await fetch(base+'/api/lounge/upload?name='+encodeURIComponent('海底.wav'),{method:'POST',body:fixture});assert.equal(r.status,200);
  r=await fetch(base+'/api/lounge/upload?name='+encodeURIComponent('海底.lrc'),{method:'POST',body:'[00:01]同步歌词'});assert.equal(r.status,200);
  const review=(await request('/api/safety/songs')).value.items.find(x=>x.title==='海底');assert.equal((await request('/api/safety/approve',{id:review.id,reviewed:true,rightsConfirmed:true})).status,200);
  assert.equal((await request('/api/config',{bgmTrack:'local',bgmEnabled:true,bgmVolume:.27})).status,200);assert.equal((await request('/api/state')).value.config.bgmTrack,'local');
  await request('/api/events',{type:'comment',text:'点歌海底',name:'观众甲',id:'song1'});let s=(await request('/api/state')).value,c=s.lounge.current;assert.equal(c.title,'海底');assert.equal(c.lyrics[0].text,'同步歌词');
  r=await fetch(base+c.url,{headers:{Range:'bytes=0-43'}});assert.equal(r.status,206);assert.equal((await r.arrayBuffer()).byteLength,44);assert.ok(r.headers.get('content-range').startsWith('bytes 0-43/'));
  assert.equal((await fetch(base+c.url,{headers:{Range:'bytes=0-43'}})).status,206);
  r=await fetch(base+c.url,{headers:{Range:'bytes=999999999-'}});assert.equal(r.status,416);
  assert.equal((await request('/api/lounge/progress',{playerId:'wrong',id:c.id,offset:1,duration:24})).status,409);
  await request('/api/player',{id:'dual-player-01'});await request('/api/lounge/progress',{playerId:'dual-player-01',id:c.id,offset:1,duration:24});assert.equal((await request('/api/state')).value.lounge.current.offset,1);
  await request('/api/broadcast-mode',{mode:'work'});s=(await request('/api/state')).value;assert.equal(s.state.broadcastMode,'work');assert.equal(s.lounge.current,null);assert.equal(s.lounge.queue.length,0);
  r=await fetch(base+'/api/lounge/upload?name=bad.exe',{method:'POST',body:'x'});assert.equal(r.status,400);
 }finally{await request('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
