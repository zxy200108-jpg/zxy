import test from 'node:test';import assert from 'node:assert/strict';import {readFile,mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {LoungeAvatar} from '../lib/lounge-avatar.mjs';import {Engine,validateConfig} from '../lib/engine.mjs';import {chooseAvatar,avatarCommand} from '../public/lounge-avatar-policy.js';
const publicDir=fileURLToPath(new URL('../public',import.meta.url));
async function setup(){const engine=new Engine(),dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-avatar-'));const avatar=new LoungeAvatar({publicDir,dataDir,engine});await avatar.init();return {engine,avatar};}
test('44个原模型表情和8组动作均可点播，依赖造型引用真实文件，无漏项',async()=>{
 const {avatar}=await setup();assert.equal(avatar.items.filter(x=>x.kind==='expression').length,44);assert.equal(avatar.items.filter(x=>x.kind==='motion').length,8);
 const dir=path.join(publicDir,'avatar/live2d/ds-whale-girl'),m=JSON.parse(await readFile(path.join(dir,'c_0120.model3.json'),'utf8'));
 for(const e of m.FileReferences.Expressions){const data=JSON.parse(await readFile(path.join(dir,e.File),'utf8'));assert.ok(data.Parameters.length);const item=avatar.items.find(x=>x.id==='expression:'+e.Name);assert.ok(item);avatar.trigger(item.id);assert.ok(avatar.cue.expressions.includes(e.Name));}
 for(const [group,list]of Object.entries(m.FileReferences.Motions)){for(const motion of list)assert.ok(JSON.parse(await readFile(path.join(dir,motion.File),'utf8')).Curves.length);assert.ok(avatar.items.find(x=>x.motion===group));}
 assert.throws(()=>avatar.trigger('expression:不存在'));assert.throws(()=>validateConfig({loungeSubtitleTop:990}));assert.equal(validateConfig({loungeAvatarAuto:false}).loungeAvatarAuto,false);
});
test('完整表情弹幕和动作弹幕可识别；礼物、猫猫和吃饭联动且暂停冻结、切模式隐藏',async()=>{
 const {engine,avatar}=await setup();engine.setBroadcastMode('lounge');engine.start();assert.equal(avatar.handle({type:'comment',text:'表情 吐舌'}),true);assert.equal(avatar.cue.key,'吐舌');
 assert.equal(avatarCommand('动作 重锤出击',avatar.items).motion,'Hammer');assert.equal(avatarCommand('点歌 爱心眼',avatar.items),null);
 avatar.handle({type:'comment',text:'饿了，想吃饭'});assert.equal(avatar.cue.motion,'Ketchup');assert.ok(avatar.cue.expressions.includes('蛋包饭'));
 avatar.handle({type:'comment',text:'喵喵'});assert.equal(avatar.cue.key,'cat');avatar.handle({type:'gift',gift:'heart'});assert.equal(avatar.cue.key,'love');
 engine.pause();const remaining=avatar.cue.remaining;avatar.tick(2);assert.equal(avatar.cue.remaining,remaining);engine.start();avatar.tick(20);assert.equal(avatar.cue,null);
 avatar.trigger('preset:cat');engine.setBroadcastMode('work');assert.equal(avatar.view().cue,null);
});
test('空闲轮换覆盖整个目录；指定表情优先，不打断完整歌曲播放或更改队列',async()=>{
 const {avatar}=await setup(),data={state:{running:true,broadcastMode:'lounge',mode:'working',elapsed:0},config:{loungeAvatarAuto:true},loungeAvatar:{cue:null},playback:{text:''},lounge:{current:{id:1},queue:[{id:2}]}};
 const seen=new Set();for(let i=1;i<=avatar.items.length;i++){data.state.elapsed=i*24+1;seen.add(chooseAvatar(data,avatar.items).id);}assert.equal(seen.size,avatar.items.length);
 data.loungeAvatar.cue=avatar.trigger('preset:cat');assert.equal(chooseAvatar(data,avatar.items).key,'cat');assert.equal(data.lounge.current.id,1);assert.equal(data.lounge.queue.length,1);
 data.loungeAvatar.cue=null;data.config.loungeAvatarAuto=false;assert.equal(chooseAvatar(data,avatar.items).key,'normal');
});
test('运行时只从官方地址取回并缓存，失败不落盘，下次能重试；缓存不依赖外网',async()=>{
 const {engine,avatar}=await setup();let calls=0;const body=Buffer.from('/* Live2DCubismCore */'+ ' '.repeat(12000));avatar.fetcher=async url=>{assert.match(url,/^https:\/\/cubism\.live2d\.com\//);if(++calls===1)throw new Error('offline');return new Response(body);};
 await assert.rejects(()=>avatar.core(),/offline/);assert.deepEqual(await avatar.core(),body);assert.equal(calls,2);
 const cached=new LoungeAvatar({publicDir,dataDir:avatar.dataDir,engine,fetcher:()=>assert.fail('缓存命中不得联网')});assert.deepEqual(await cached.core(),body);
});
