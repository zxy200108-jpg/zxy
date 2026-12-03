import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {Lounge} from '../lib/lounge.mjs';import {Engine} from '../lib/engine.mjs';import {LoungeAudio} from '../public/lounge-audio.js';
test('有第二首排队时，首曲超过30秒仍完整播放到结束，不回队尾；旧结束事件不跳下一首',async()=>{
 let now=100000;const dir=await mkdtemp(path.join(os.tmpdir(),'fish-full-song-')),e=new Engine();e.setBroadcastMode('lounge');const l=new Lounge({dataDir:dir,engine:e,now:()=>now});await l.init();
 const a={id:'a',title:'第一首',filename:'a.wav',lyrics:[]},b={id:'b',title:'第二首',filename:'b.wav',lyrics:[]};l.enqueue(a,'甲');l.enqueue(b,'乙');const first=l.current.id;
 for(let i=1;i<=94;i++){now+=1000;l.report({id:first,offset:i,duration:95});assert.equal(l.current.trackId,'a','自然结束前不应轮播其他歌曲');assert.equal(l.queue.length,1);}
 now+=1000;l.report({id:first,offset:95,duration:95,ended:true});assert.equal(l.current.trackId,'b');assert.equal(l.current.offset,0);assert.equal(l.queue.length,0);
 assert.equal(l.report({id:first,offset:95,duration:95,ended:true}),false);assert.equal(l.current.trackId,'b');
});
test('ended事件在普通进度上报尚未完成时到达，结束事件最终仍发出且不会误结束新歌曲',async()=>{
 const saved={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};const pending=[],calls=[];
 globalThis.Audio=class{constructor(){this.paused=true;this.currentTime=0;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}removeAttribute(){}};globalThis.document={body:{append(){}}};globalThis.setInterval=()=>1;
 try{const p=new LoungeAudio({report:input=>{calls.push(input);return new Promise(resolve=>pending.push(resolve));},onStatus(){}});p.id=1;p.enabled=true;p.started=true;p.latest={state:{running:true,broadcastMode:'lounge',mode:'working'},config:{},lounge:{current:{id:1}}};p.song.currentTime=59;
 const first=p.send();p.song.currentTime=60;p.song.listeners.ended();assert.equal(calls.length,1);pending.shift()();await first;await Promise.resolve();assert.equal(calls.length,2);assert.equal(calls[1].ended,true);assert.equal(calls[1].id,1);pending.shift()();await Promise.resolve();
 }finally{Object.assign(globalThis,saved);}
});

test('当前音频加载失败保留歌曲和队列，恢复后继续同一首，手动下一首仍可用',async()=>{
 let now=100000;const dir=await mkdtemp(path.join(os.tmpdir(),'fish-song-recovery-')),e=new Engine();e.setBroadcastMode('lounge');const l=new Lounge({dataDir:dir,engine:e,now:()=>now});await l.init();
 l.enqueue({id:'a',title:'第一首',lyrics:[]},'甲');l.enqueue({id:'b',title:'第二首',lyrics:[]},'乙');const id=l.current.id;
 l.report({id,offset:2,duration:100});l.report({id,error:'加载超时'});
 assert.equal(l.current.id,id);assert.equal(l.current.offset,2);assert.equal(l.view().queue[0].title,'第二首');assert.match(l.view().current.error,/加载超时/);
 now+=1000;l.report({id,offset:3,duration:100});assert.equal(l.view().current.error,'');assert.equal(l.current.id,id);
 l.next();assert.equal(l.view().current.title,'第二首');assert.equal(l.queue.length,0);
});

test('自然结束同步遇到网络失败，保留结束事件并在恢复后重试，不从头重播',async()=>{
 const old={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};let attempts=0;
 globalThis.Audio=class{constructor(){this.paused=true;this.currentTime=60;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){assert.fail('已结束的歌曲不得重新播放');}removeAttribute(){}};
 globalThis.document={body:{append(){}}};globalThis.setInterval=()=>1;
 try{const p=new LoungeAudio({report:async payload=>{assert.equal(payload.ended,true);if(++attempts===1)throw new Error('网络中断');},onStatus(){}});p.id=1;p.enabled=true;p.started=true;p.finishedId=1;p.latest={state:{running:true,broadcastMode:'lounge',mode:'working'},config:{},lounge:{current:{id:1}}};
 await p.send({ended:true});assert.equal(p.pendingTerminal.ended,true);p.sync();await Promise.resolve();await Promise.resolve();assert.equal(attempts,2);assert.equal(p.pendingTerminal,null);assert.equal(p.finishedId,1);
 }finally{Object.assign(globalThis,old);}
});
