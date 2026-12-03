import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Engine,validateConfig} from '../lib/engine.mjs';
import {DouyinEvents} from '../lib/douyin-events.mjs';
import {Lounge,parseLyrics,songCommand} from '../lib/lounge.mjs';
test('手动切换冻结工资和巡查，保留工作进度，重启恢复模式且保持暂停',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.tick(7);const {salary,progress,focusSeconds,patrolRemaining}=e.state;
 e.setBroadcastMode('lounge');e.tick(120);assert.deepEqual([e.state.salary,e.state.progress,e.state.focusSeconds,e.state.patrolRemaining],[salary,progress,focusSeconds,patrolRemaining]);
 const restored=new Engine({saved:e.serialize()});assert.equal(restored.state.broadcastMode,'lounge');assert.equal(restored.state.running,false);
 e.setBroadcastMode('work');e.tick(1);assert.ok(e.state.progress>progress);assert.throws(()=>e.setBroadcastMode('invalid'));
});
test('鲜花连击和重复消息不反复切换，冷却结束才可切回，禁用后普通感谢',()=>{
 const e=new Engine(),events=new DouyinEvents();e.start();const raw={type:'gift',room:'123',userId:'u1',name:'观众',giftId:'rose',giftName:'玫瑰',combo:true,groupId:'g1',id:'1',repeatCount:1};
 e.event(events.normalize(raw));assert.equal(e.state.broadcastMode,'lounge');assert.equal(events.normalize(raw),null);
 e.tick(20);e.event(events.normalize({...raw,id:'2',repeatCount:10}));assert.equal(e.state.broadcastMode,'lounge');assert.equal(e.state.gifts,10);
 e.event(events.normalize({...raw,id:'3',groupId:'g2'}));assert.equal(e.state.broadcastMode,'work');
 e.event(events.normalize({...raw,id:'4',groupId:'g3'}));assert.equal(e.state.broadcastMode,'work');
 e.configure({flowerSwitchEnabled:false});e.event(events.normalize({...raw,id:'5',groupId:'g4'}));assert.ok(e.utterances.at(-1).text.includes('谢谢'));assert.equal(e.state.broadcastMode,'work');
 assert.throws(()=>validateConfig({flowerNames:''}));assert.throws(()=>validateConfig({switchCooldown:0}));
});
test('聊天模式保留棒棒糖抗议和墨镜舞蹈，切换清理旧动作及语音',()=>{
 const e=new Engine();e.start();e.setBroadcastMode('lounge');e.event({type:'gift',gift:'candy',name:'甲'});assert.equal(e.utterances.at(-1).text,'讨厌！别敲我了！');e.tick(8);e.event({type:'gift',gift:'sunglasses',name:'乙'});e.tick(3);assert.equal(e.state.mode,'dancing');e.setBroadcastMode('work');assert.equal(e.state.dance,null);assert.equal(e.state.mode,'working');assert.equal(e.utterances.length,1);
});
test('点歌命令识别与多时间戳歌词解析',()=>{
 for(const text of ['点歌苹果','点歌 苹果','唱首苹果','唱个 苹果'])assert.equal(songCommand(text).query,'苹果');assert.equal(songCommand('随机点歌').action,'random');assert.equal(songCommand('别唱了').action,'stop');assert.equal(songCommand('我想唱首歌'),null);
 assert.deepEqual(parseLyrics('[offset:500]\n[00:01.2][00:05]第一句\n[00:02]第二句'),[{time:1.7,text:'第一句'},{time:2.5,text:'第二句'},{time:5.5,text:'第一句'}]);
});
test('真实本地歌库导入、歌词匹配、整首播放后依次切歌、重启续播',async()=>{
 let now=100000;const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-dual-')),e=new Engine();e.start();e.setBroadcastMode('lounge');const l=new Lounge({dataDir,engine:e,now:()=>now});await l.init();
 await l.importFile('苹果.wav',Buffer.from('RIFF fixture'));await l.importFile('苹果.lrc',Buffer.from('[00:01]苹果歌词'));await l.importFile('海浪.wav',Buffer.from('RIFF fixture two'));
 assert.equal(l.library.length,2);assert.equal(l.handle({type:'comment',text:'点歌苹果',name:'甲',userId:'a'}),true);assert.equal(l.view().current.title,'苹果');assert.equal(l.view().current.lyrics[0].text,'苹果歌词');
 l.handle({type:'comment',text:'点歌海浪',name:'乙',userId:'b'});const first=l.current.id;
 assert.equal(l.report({id:first,offset:99,duration:120}),false);
 for(let i=1;i<=30;i++){now+=1000;l.report({id:first,offset:i,duration:120});}
 assert.equal(l.view().current.title,'苹果');assert.equal(l.current.offset,30);assert.equal(l.queue[0].offset,0);const restored=new Lounge({dataDir,engine:e,saved:l.serialize()});await restored.init();assert.equal(restored.current.offset,30);
 for(let i=31;i<=120;i++){now+=1000;l.report({id:first,offset:i,duration:120,ended:i===120});}
 assert.equal(l.view().current.title,'海浪');assert.equal(l.queue.length,0);assert.equal(l.report({id:first,offset:120,duration:120,ended:true}),false);
 await assert.rejects(()=>l.importFile('../escape.mp3',Buffer.from('x')));await assert.rejects(()=>l.importFile('bad.exe',Buffer.from('x')));
});
test('在线点歌失败不假装播放，异步搜索结果在切换后作废',async()=>{
 const e=new Engine();e.start();e.setBroadcastMode('lounge');const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-online-'));const l=new Lounge({dataDir,engine:e});await l.init();
 l.online=async()=>{throw new Error('source unavailable');};l.handle({type:'comment',text:'点歌不存在',name:'甲'});await new Promise(r=>setImmediate(r));assert.match(l.message,/失败/);assert.equal(l.current,null);
 let resolve;l.online=()=>new Promise(r=>resolve=r);l.handle({type:'comment',text:'点歌海底',name:'乙'});l.stop();e.setBroadcastMode('work');resolve({id:'remote',title:'海底'});await new Promise(r=>setImmediate(r));assert.equal(l.current,null);
});
test('进场欢迎走接入去重链且限频，聊天模式小心心送祝福',async()=>{
 const events=new DouyinEvents(),e=new Engine();e.start();e.setBroadcastMode('lounge');const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-enter-')),l=new Lounge({dataDir,engine:e});await l.init();
 const raw={type:'enter',id:'enter1',room:'123',userId:'u1',name:'小明'};const event=events.normalize(raw);e.event(event);l.handle(event);assert.ok(e.utterances.at(-1).text.includes('小明'));assert.equal(events.normalize(raw),null);const count=e.utterances.length;l.handle({...event,name:'小红'});assert.equal(e.utterances.length,count);
 e.event({type:'gift',gift:'heart',name:'小明'});assert.match(e.utterances.at(-1).text,/愿你/);
});
