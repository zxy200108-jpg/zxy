import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {Safety} from '../lib/safety.mjs';
import {Engine} from '../lib/engine.mjs';
import {SnackRoom} from '../lib/snack-room.mjs';
import {IdleChatter} from '../lib/idle-chatter.mjs';
import {LLMClient} from '../lib/llm-client.mjs';
import {Lounge} from '../lib/lounge.mjs';
const advance=(idle,ctx,n=5)=>{let result;for(let i=0;i<n;i++)result=idle.tick(1,ctx)||result;return result;};
test('自动审核默认开启：有歌词立即通过并缓存；换词重查、屏蔽、无词及主动撤销不放行',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-auto-')),s=new Safety({dataDir});await s.init();
 const filename=path.join(dataDir,'song.wav');await writeFile(filename,Buffer.from('RIFF test sound'));
 const track={title:'海边小曲',filename,lyrics:[{time:0,text:'今天海风轻轻吹过'}]};
 assert.equal(s.view().autoReview,true);assert.equal(await s.approved(track),true);assert.equal(s.view().reviewStats.automatic,1);
 assert.equal(await s.approved(track),true);assert.equal(s.view().reviewStats.cacheHits,1);
 track.lyrics=[{time:0,text:'江青'}];assert.equal(await s.approved(track),false);track.lyrics=[{time:0,text:'今天海风轻轻吹过'}];
 await s.revoke(track);assert.equal(await s.approved(track),false);
 await s.approve(track,{reviewed:true,rightsConfirmed:true});assert.equal(await s.approved(track),true);
 await s.configure({blockedTerms:['海边小曲']});assert.equal(await s.approved(track),false);
 assert.equal(await s.approved({...track,title:'没有歌词',lyrics:[]}),false);
 const saved=new Safety({dataDir});await saved.init();assert.equal(saved.view().autoReview,true);assert.equal(await saved.approved(track),false);
});
test('本地歌曲带LRC导入后自动入可播歌库；人工模式保留且设置持久化',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-auto-library-')),safety=new Safety({dataDir}),engine=new Engine({safety}),room=new Lounge({dataDir,engine,safety});await room.init();
 await room.importFile('海边小曲.lrc',Buffer.from('[00:00]今天海风轻轻吹过'));await room.importFile('海边小曲.wav',Buffer.from('RIFF test safe sound'));
 assert.equal(room.library[0].approved,true);room.enqueue(room.tracks.get(room.library[0].id),'甲');assert.ok(room.current);
 await safety.configure({autoReview:false});const saved=new Safety({dataDir});await saved.init();assert.equal(saved.autoReview,false);
});
test('冷场最短5秒，四场景真实调用AI并沿用当前人设和安全检查',async()=>{
 for(const scene of ['office','snack','lounge','program']){
  const safety=new Safety(),engine=new Engine({safety});engine.snack=new SnackRoom({safety});engine.state.running=true;engine.config.autoPatrol=false;engine.config.sceneTheme=scene==='lounge'?'office':scene;engine.state.broadcastMode=scene==='lounge'?'lounge':'work';
  let payload;const client=new LLMClient({env:{},safety,fetcher:async(url,input)=>{payload=JSON.parse(input.body);return Response.json({choices:[{message:{content:'今天你最想吃哪种小点心？本鱼想听听。'}}]});}});
  await client.configure({enabled:true,apiKey:'test-only'});const replies={client,pending:0,generation:0},idle=new IdleChatter({rng:()=>0});await idle.configure({minSeconds:5,maxSeconds:5});
  const ctx={engine,replies,playerActive:true};assert.equal(advance(idle,ctx,4),undefined);const result=await advance(idle,ctx,1);
  assert.equal(result.kind,'idle');assert.equal(result.source,'ai');assert.equal(idle.aiGenerated,1);
  assert.ok(payload.messages[0].content.includes('主动找话题'));assert.ok(payload.messages[0].content.includes('当前唯一回复人设'));
  assert.equal(JSON.parse(payload.messages.at(-1).content).当前场景,scene);
 }
});
test('AI慢请求只发一次，观众到来或切换后取消过期主动回复',async()=>{
 const safety=new Safety(),engine=new Engine({safety});engine.state.running=true;engine.config.autoPatrol=false;let resolve,calls=0;
 const replies={generation:0,pending:0,client:{config:{enabled:true},proactive:()=>{calls++;return new Promise(r=>resolve=r);}}};
 const idle=new IdleChatter({rng:()=>0});await idle.configure({minSeconds:5,maxSeconds:5});const ctx={engine,replies,playerActive:true};
 const job=advance(idle,ctx);advance(idle,ctx,10);assert.equal(calls,1);idle.reset('收到观众弹幕');resolve('迟到的主动聊天');await job;assert.equal(engine.utterances.length,0);assert.equal(idle.cancelled,1);
});
test('AI失败自动使用本地话术，暂停和歌曲播放不生成主动聊天',async()=>{
 const engine=new Engine({safety:new Safety()});engine.state.running=true;const idle=new IdleChatter({rng:()=>0});await idle.configure({minSeconds:5,maxSeconds:5});
 const ctx={engine,playerActive:true,replies:{pending:0,generation:0,client:{config:{enabled:true},proactive:async()=>{throw Error('服务暂不可用');}}}};
 assert.equal((await advance(idle,ctx)).source,'fallback');assert.equal(idle.fallbacks,1);
 const count=engine.utterances.length;advance(idle,{...ctx,musicBusy:true},20);assert.equal(engine.utterances.length,count);
 engine.state.running=false;advance(idle,ctx,20);assert.equal(engine.utterances.length,count);
});
test('本地点歌无LRC时自动取同名歌词并通过，在线重复请求合并及复用结果',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-auto-lookup-')),safety=new Safety({dataDir}),engine=new Engine({safety});engine.state.broadcastMode='lounge';let calls=0;
 const fetcher=async url=>{calls++;if(String(url).includes('/search/'))return Response.json({result:{songs:[{id:123,name:'海边小曲'}]}});if(String(url).includes('/lyric'))return Response.json({lrc:{lyric:'[00:00]今天海风轻轻吹过'}});return new Response(Buffer.alloc(3000,1),{headers:{'content-type':'audio/mpeg'}});};
 const room=new Lounge({dataDir,engine,safety,fetcher});await room.init();await room.importFile('海边小曲.wav',Buffer.from('RIFF test local lookup'));
 assert.equal(room.library[0].approved,false);const reviewed=await room.reviewLocal(room.tracks.get(room.library[0].id));assert.equal(reviewed.safetyApproved,true);assert.equal(room.library[0].approved,true);assert.equal(calls,2);
 const result=await Promise.all([room.online('海边小曲'),room.online('海边小曲')]);assert.equal(result[0],result[1]);assert.equal(calls,5);await room.online('海边小曲');assert.equal(calls,5);
});
