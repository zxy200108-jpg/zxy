import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
test('服务接口、事件去重、播放器租约、原子存档及重启恢复',{timeout:30000},async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-shift-test-'));
 const port=24000+Math.floor(Math.random()*10000),base=`http://127.0.0.1:${port}`;
 let child;
 async function launch(){
   child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});
   await new Promise((resolve,reject)=>{
     let out='';const timeout=setTimeout(()=>reject(new Error('服务启动超时')),10000);
     child.once('error',error=>{clearTimeout(timeout);reject(error);});
     child.stdout.on('data',chunk=>{out+=chunk;if(out.includes('已启动')){clearTimeout(timeout);resolve();}});
     child.once('exit',code=>{clearTimeout(timeout);reject(new Error('服务退出 '+code));});
   });
 }
 async function request(endpoint,data){const response=await fetch(base+endpoint,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});return {status:response.status,body:await response.json()};}
 async function stop(){if(!child||child.exitCode!==null)return;const exited=new Promise(resolve=>child.once('exit',resolve));await request('/api/shutdown',{});await exited;}
 try{
   await launch();assert.equal((await request('/api/health')).body.ok,true);assert.equal((await fetch(base+'/')).status,200);
   await request('/api/config',{autoPatrol:false});await request('/api/command',{action:'start'});
   const event={type:'gift',gift:'heart',count:2,id:'persistent-test-1',name:'中文观众'};
   assert.equal((await request('/api/events',event)).status,200);assert.equal((await request('/api/events',event)).body.duplicate,true);
   let state=(await request('/api/state')).body;assert.equal(state.state.gifts,2);assert.ok(state.utterances.at(-1).text.includes('中文观众'));
   const first={id:'player-test-01'},second={id:'player-test-02'};
   assert.equal((await request('/api/player',first)).status,200);assert.equal((await request('/api/player',second)).status,409);
   await request('/api/player',{...first,action:'release'});assert.equal((await request('/api/player',second)).status,200);
   assert.equal((await request('/api/config',{workSeconds:-1})).status,400);
   assert.equal((await request('/api/douyin/connect',{})).status,400);
   const settings=await request('/api/douyin/settings',{room:'123456',cookie:'sessionid=private-test-cookie'});assert.equal(settings.status,200);assert.equal(settings.body.platform.hasCookie,true);
   assert.equal(JSON.stringify((await request('/api/state')).body).includes('private-test-cookie'),false);
   const raw={type:'gift',room:'test',id:'offline-rose-1',name:'小明',userId:'u1',giftName:'玫瑰',giftId:'rose',repeatCount:2};
   assert.equal((await request('/api/douyin/test',raw)).status,200);assert.equal((await request('/api/douyin/test',raw)).body.duplicate,true);
   assert.equal((await request('/api/health')).body.douyinConnected,false);
   const beforeGift=(await request('/api/state')).body.state.gifts;assert.equal(beforeGift,4);
   const blocked=await fetch(base+'/api/command',{method:'POST',headers:{'content-type':'application/json',origin:'https://example.org'},body:'{"action":"reset"}'});assert.equal(blocked.status,403);
   await request('/api/command',{action:'pause'});state=(await request('/api/state')).body;
   const progressBefore=state.state.progress;assert.equal((await request('/api/command',{action:'set-salary',value:4321})).status,200);
   assert.equal((await request('/api/state')).body.state.salary,4321);assert.equal((await request('/api/state')).body.state.progress,progressBefore);
   assert.equal((await request('/api/command',{action:'set-salary',value:-1})).status,400);assert.equal((await request('/api/voices')).body.voices.length,14);
   const beforeVoice=(await request('/api/state')).body.config.voiceName;const audition=await request('/api/voice-preview',{voiceName:'zh-TW-HsiaoYuNeural'});assert.equal(audition.status,200);assert.equal((await fetch(base+audition.body.url)).status,200);assert.equal((await request('/api/state')).body.config.voiceName,beforeVoice);
   await stop();const save=JSON.parse(await readFile(path.join(dataDir,'session.json'),'utf8'));assert.equal(save.state.gifts,4);
   await launch();const restored=(await request('/api/state')).body;assert.equal(restored.state.gifts,4);assert.equal(restored.state.running,false);assert.equal(restored.state.progress,state.state.progress);
   assert.equal((await request('/api/douyin/test',raw)).body.duplicate,true);
   assert.equal(restored.state.salary,4321);await request('/api/command',{action:'set-salary',value:0});assert.equal((await request('/api/state')).body.state.salary,0);
 }finally{await stop().catch(()=>child?.kill());}
});
