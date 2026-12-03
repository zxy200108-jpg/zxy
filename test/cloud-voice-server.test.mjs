import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('云端语音HTTP配置与旧存档兼容，密钥不出现在公开状态或导出，未配置测试明确失败',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-cloud-api-')),port=45000+Math.floor(Math.random()*5000),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
 const request=async(route,data)=>{const r=await fetch(base+route,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:r.status,body:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});
  assert.equal((await request('/api/cloud-voice')).body.provider,'edge');
  const failed=await request('/api/cloud-voice/test',{text:'测试云端'});assert.equal(failed.status,400);assert.match(failed.body.error,/API Key/);
  assert.equal((await request('/api/cloud-voice/settings',{provider:'volcengine'})).status,400);
  assert.equal((await request('/api/cloud-voice/settings',{apiKey:'private-voice-secret',provider:'edge'})).status,200);
  for(const route of ['/api/health','/api/state','/api/export','/api/cloud-voice'])assert.equal(JSON.stringify((await request(route)).body).includes('private-voice-secret'),false);
  assert.equal(JSON.parse(await readFile(path.join(dataDir,'cloud-voice-settings.json'),'utf8')).apiKey,'private-voice-secret');
  assert.equal((await request('/api/cloud-voice/settings',{provider:'volcengine'})).status,200);assert.equal((await request('/api/health')).body.voice.provider,'volcengine');
  await request('/api/cloud-voice/settings',{provider:'edge'});assert.equal((await request('/api/health')).body.voice.provider,'edge-neural');
  assert.equal((await request('/api/cloud-voice/settings',{provider:'edge',clearKey:true})).body.settings.hasKey,false);
 }finally{await request('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
test('合成缓存接口显示占用、播放时拒绝清理并只清除生成音频',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-cache-api-')),audioDir=path.join(dataDir,'audio'),port=45000+Math.floor(Math.random()*5000),base='http://127.0.0.1:'+port;await import('node:fs/promises').then(({mkdir,writeFile})=>mkdir(audioDir,{recursive:true}).then(()=>Promise.all([writeFile(path.join(audioDir,'speech-test.wav'),Buffer.alloc(128)),writeFile(path.join(audioDir,'reference.wav'),'keep me')])));
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});const request=async(route,data)=>{const r=await fetch(base+route,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:r.status,body:await r.json()};};
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(timer);resolve();}});});assert.deepEqual((await request('/api/gpt-sovits/cache')).body.cache,{count:1,bytes:128});const id='cache-test-player-1234';assert.equal((await request('/api/player',{id})).status,200);assert.equal((await request('/api/gpt-sovits/cache',{})).status,409);await request('/api/player',{id,action:'release'});const cleared=await request('/api/gpt-sovits/cache',{});assert.equal(cleared.status,200);assert.equal(cleared.body.cache.removedCount,1);assert.equal(cleared.body.cache.removedBytes,128);assert.equal((await readFile(path.join(audioDir,'reference.wav'),'utf8')),'keep me');}
 finally{await request('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
});
