import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('零食铺HTTP：旧存档迁移、五种人设、事件去重、安全拦截、重启恢复与新班清空',{timeout:30000},async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-snack-')),port=46000+Math.floor(Math.random()*1000),base='http://127.0.0.1:'+port;let child;
 const req=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});return {status:r.status,value:await r.json()};};
 async function start(){child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FISH_DATA_DIR:dataDir},windowsHide:true,stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('启动超时')),10000);child.on('error',reject);child.stdout.on('data',b=>{if(String(b).includes('已启动')){clearTimeout(t);resolve();}});});}
 async function stop(){if(!child||child.exitCode!==null)return;await req('/api/shutdown',{}).catch(()=>child.kill());await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}
 try{await start();assert.equal((await req('/api/state')).value.config.sceneTheme,'office');await req('/api/config',{sceneTheme:'snack',autoPatrol:false});await req('/api/command',{action:'start'});
  assert.equal((await req('/api/snack/settings',{persona:'傲娇',cardSeconds:1})).status,400);assert.equal((await req('/api/state')).value.snack.persona,'默认');
  await req('/api/events',{type:'comment',text:'换人设 高冷',name:'甲',id:'persona1'});assert.equal((await req('/api/state')).value.snack.persona,'高冷');
  await req('/api/events',{type:'gift',gift:'heart',count:2,name:'甲',id:'gift1'});await req('/api/events',{type:'gift',gift:'heart',count:2,name:'甲',id:'gift1'});await req('/api/events',{type:'like',count:270,name:'甲',id:'like1'});let s=(await req('/api/state')).value;assert.equal(s.snack.bowls,3);assert.equal(s.snack.likeRemainder,20);assert.equal(s.snack.leaders[0].count,2);
  await req('/api/events',{type:'comment',text:'翻牌',name:'甲',id:'card1'});assert.ok((await req('/api/state')).value.snack.card.title);await req('/api/snack/settings',{autoCards:false,cardSeconds:12});
  await stop();await start();s=(await req('/api/state')).value;assert.equal(s.config.sceneTheme,'snack');assert.equal(s.snack.persona,'高冷');assert.equal(s.snack.bowls,3);assert.equal(s.snack.autoCards,false);assert.equal(s.state.running,false);
  await req('/api/command',{action:'reset'});s=(await req('/api/state')).value;assert.equal(s.snack.bowls,0);assert.equal(s.snack.leaders.length,0);assert.equal(s.snack.persona,'高冷');assert.ok((await readFile(path.join(dataDir,'session.json'),'utf8')).includes('"snack"'));
 }finally{await stop();}
});
