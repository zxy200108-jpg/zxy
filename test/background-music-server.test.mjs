import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
function tone(){const frames=8000,b=Buffer.alloc(44+frames*2);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*330/8000)*5000),44+i*2);return b;}
test('本地背景音乐使用自动检查通过的歌库歌曲，海底与零食铺共用音量/曲目配置',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-bgm-local-')),port=40000+Math.floor(Math.random()*5000),base='http://127.0.0.1:'+port,child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
 const request=async(route,data)=>{const r=await fetch(base+route,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:r.status,value:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});
  assert.equal((await request('/api/config',{bgmTrack:'local'})).status,400);
  const title='纯净合成测试音',audio=tone(),lyrics='[00:00]海边晚风轻轻吹来，月光温柔照着回家路。';
  let r=await fetch(base+'/api/lounge/upload?name='+encodeURIComponent(title+'.wav'),{method:'POST',headers:{'content-type':'application/octet-stream'},body:audio});assert.equal(r.status,200);
  r=await fetch(base+'/api/lounge/upload?name='+encodeURIComponent(title+'.lrc'),{method:'POST',headers:{'content-type':'application/octet-stream'},body:lyrics});assert.equal(r.status,200);
  const review=(await request('/api/safety/songs')).value.items.find(x=>x.title===title);assert.ok(review);assert.equal(review.approved,true);
  await request('/api/safety/approve',{id:review.id,reviewed:true,rightsConfirmed:true});
  const state=(await request('/api/state')).value;assert.equal(state.lounge.library.find(x=>x.id===review.id).approved,true);
  assert.equal((await request('/api/config',{sceneTheme:'snack',bgmTrack:'local',bgmEnabled:true,bgmVolume:.31})).status,200);
  assert.equal((await request('/api/state')).value.config.bgmVolume,.31);
  r=await fetch(base+'/api/lounge/audio/'+review.id,{headers:{Range:'bytes=0-43'}});assert.equal(r.status,206);assert.equal((await r.arrayBuffer()).byteLength,44);
  await request('/api/config',{sceneTheme:'office',bgmTrack:'local',bgmEnabled:false,bgmVolume:.54});const restored=(await request('/api/state')).value.config;assert.equal(restored.bgmTrack,'local');assert.equal(restored.bgmEnabled,false);assert.equal(restored.bgmVolume,.54);
 }finally{await request('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
