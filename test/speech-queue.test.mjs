import test from 'node:test';import assert from 'node:assert/strict';import {collectSpeech,canRetrySpeech} from '../public/speech-queue.js';import {Speaker} from '../public/shared.js';
test('弹幕回复等待25秒和跨越舞蹈后仍可播，不受原15秒过期影响；容量丢弃公开计数',()=>{
 const now=Date.now(),seen=new Set(),items=Array.from({length:30},(_,i)=>({id:i+1,kind:'comment',priority:2,text:'回复'+i,at:new Date(now-25000).toISOString()}));
 let r=collectSpeech(items,[],seen,now);assert.equal(r.queue.length,30);assert.equal(r.expired,0);assert.equal(r.overflow,0);assert.equal(collectSpeech(items,r.queue,seen,now+15000).queue.length,30);
 r=collectSpeech(Array.from({length:80},(_,i)=>({...items[0],id:i+100})),[],new Set(),now);assert.equal(r.queue.length,64);assert.equal(r.overflow,16);
 assert.equal(collectSpeech(items,[],new Set(),now+180000).expired,30);
});
test('下一句音频只预取一次、遇到异常被捕获，取消时终止预取',async()=>{
 const original=globalThis.fetch;const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({url:'/audio/ready.mp3'})};};
 try{const s=Object.create(Speaker.prototype);s.prepared=new Map();s.generation=0;s.audio={pause(){}};s.syncMix=()=>{};s.prepareSpeech({id:1});s.prepareSpeech({id:1});assert.equal(calls.length,1);assert.equal((await s.prepared.get(1).promise).result.url,'/audio/ready.mp3');s.prepareSpeech({id:2});assert.equal(calls.length,2);s.cancel();assert.equal(s.prepared.size,0);assert.equal(calls[1].options.signal.aborted,true);}finally{globalThis.fetch=original;}
});

test('开启声音初始化期间收到的回复不被提前标记已处理',()=>{
 const s=Object.create(Speaker.prototype);Object.assign(s,{latest:null,enabled:false,enabling:true,music:{update(){}},effects:null,danceAudio:{dataset:{}},audio:{paused:true,ended:true},seen:new Set([1]),syncMix(){}});
 const data={state:{running:true,broadcastMode:'work',mode:'working'},config:{volume:.8},utterances:[{id:1},{id:2,kind:'comment'}]};s.update(data);assert.equal(s.seen.has(2),false);s.enabling=false;s.update(data);assert.equal(s.seen.has(2),true);
});

test('高优先级礼物插队时，预取槽满仍能准备当前台词，不导致取到undefined后跳过',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({url:'/ready.mp3'})});
 try{const s=Object.create(Speaker.prototype);s.prepared=new Map();s.prepareSpeech({id:1});const first=s.prepared.get(1);s.prepareSpeech({id:2});s.prepareSpeech({id:3},true);assert.equal(s.prepared.size,2);assert.ok(s.prepared.get(3));assert.equal(first.controller.signal.aborted,true);await s.prepared.get(3).promise;}finally{globalThis.fetch=original;}
});
test('切换音色取消旧声音与预取，当前台词重新排入且不丢失其他回复',()=>{
 const s=Object.create(Speaker.prototype),current={id:1,kind:'comment',at:new Date().toISOString()},next={id:2,kind:'gift',priority:3,at:new Date().toISOString()},controller=new AbortController();
 const old={state:{running:false,broadcastMode:'work',mode:'working'},config:{voiceName:'zh-CN-XiaoxiaoNeural',volume:.8},system:{voice:{cloud:{provider:'edge'}}},utterances:[current,next]};
 Object.assign(s,{latest:old,queue:[next],currentItem:current,prepared:new Map([[2,{controller}]]),generation:0,enabled:false,enabling:true,audio:{paused:false,ended:false,pause(){}},music:{update(){}},danceAudio:{dataset:{}},seen:new Set([1,2]),syncMix(){}});
 s.update({...old,config:{...old.config,voiceName:'zh-CN-XiaoyiNeural'}});
 assert.equal(controller.signal.aborted,true);assert.equal(s.prepared.size,0);assert.equal(s.currentItem,null);assert.deepEqual(s.queue.map(x=>x.id),[1,2]);assert.equal(s.generation,1);
 s.update({...s.latest,system:{voice:{cloud:{provider:'edge',message:'health changed'}}}});assert.equal(s.generation,1);
});

test('礼物感谢和弹幕语音联网失败最多重试两次，安全拦截与播放授权不盲目重试',()=>{
 assert.equal(canRetrySpeech({kind:'gift'},Error('网络超时')),true);assert.equal(canRetrySpeech({kind:'comment',speechRetries:1},Error('网络超时')),true);assert.equal(canRetrySpeech({kind:'gift',speechRetries:2},Error('网络超时')),false);assert.equal(canRetrySpeech({kind:'idle'},Error('网络超时')),false);assert.equal(canRetrySpeech({kind:'gift'},Error('台词已被拦截')),false);
});
