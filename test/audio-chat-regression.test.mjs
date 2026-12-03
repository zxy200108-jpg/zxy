import test from 'node:test';
import assert from 'node:assert/strict';
import {Speaker} from '../public/shared.js';
import {DanceSound} from '../public/dance-sound.js';
function node(){return {dataset:{},hidden:false,paused:true,ended:false,readyState:4,currentTime:0,duration:2,pause(){this.paused=true;},play(){this.paused=false;return Promise.resolve();},addEventListener(){}};}
function environment(){const saved={};for(const key of ['document','Audio','addEventListener','setInterval','clearInterval'])saved[key]=globalThis[key];globalThis.document={body:{append(){}},createElement:()=>node()};globalThis.Audio=class{constructor(){Object.assign(this,node());}};globalThis.addEventListener=()=>{};globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};return ()=>{for(const [key,value]of Object.entries(saved))globalThis[key]=value;};}
function state(){return {state:{running:true,mode:'working',speed:1},config:{keyboardVolume:1,keyboardEnabled:true,volume:.8,musicVolume:.7},utterances:[],playback:{text:'已结束却仍留在服务器的字幕'},system:{}};}

test('观众接话撤下冷场语音，已排入的旧闲聊同时从播放器移除',()=>{
 const restore=environment();try{const s=new Speaker(()=>{}),d=state();let cancelled=0;s.cancel=keep=>{cancelled++;assert.equal(keep,true);};s.pump=()=>{};s.queue=[{id:1,kind:'idle'},{id:2,kind:'comment'}];s.currentItem={id:1,kind:'idle'};d.utterances=[{id:2,kind:'comment'}];s.update(d);assert.equal(cancelled,1);assert.deepEqual(s.queue.map(x=>x.id),[2]);}finally{restore();}
});

test('人设切换立即取消旧语音与预取队列，不继续播放上一套话术',()=>{
 const restore=environment();try{const s=new Speaker(()=>{}),d=state();let cancelled=0;s.cancel=()=>cancelled++;s.pump=()=>{};s.latest={...d,system:{replies:{persona:'小鱼娘'}}};d.system={replies:{persona:'温柔姐姐'}};s.update(d);assert.equal(cancelled,1);s.update(d);assert.equal(cancelled,1);}finally{restore();}
});
test('连续聊天结束后不受陈旧字幕影响，键盘响度恢复；之后舞蹈上下文可恢复',async()=>{
 const restore=environment();try{const s=new Speaker(()=>{});s.enabled=true;s.context={state:'running',currentTime:0,resumes:0,resume(){this.state='running';this.resumes++;return Promise.resolve();}};s.keyboard={duck:false,update(d){this.duck=Boolean(d.playback.text);},stop(){}};s.pump=()=>{};s.dancePlayer={update(){},buffer:{duration:14.25},source:null};const d=state();
 for(let i=0;i<20;i++){s.audio.paused=false;s.update(d);assert.equal(s.keyboard.duck,true);s.audio.paused=true;s.update(d);assert.equal(s.keyboard.duck,false,'讲话结束后应恢复键盘，不应受服务器字幕残留影响');}
 s.context.state='suspended';d.state.mode='dancing';d.state.dance={id:99,duration:14.25,remaining:14.25};s.update(d);await Promise.resolve();assert.ok(s.context.resumes>0,'舞蹈前必须恢复挂起的音频上下文');
 }finally{restore();}
});
test('舞蹈使用独立音乐音量，人声音量为零仍有音乐',()=>{const c={state:'running',currentTime:0,destination:{},createGain:()=>({gain:{},connect(){},disconnect(){}}),createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(){}})};const p=new DanceSound(c);p.buffer={duration:14.25};const d=state();d.config.volume=0;d.state.mode='dancing';d.state.dance={id:1,duration:14.25,remaining:10};p.update(d,true);assert.equal(p.gain.gain.value,.7);});

test('演出室先停止聊天与背景音乐再开始节目，避免开头声音重叠',()=>{const restore=environment();try{const speaker=new Speaker(()=>{}),order=[];speaker.enabled=true;speaker.busy=true;speaker.audio.paused=false;speaker.cancel=()=>{order.push('speech-stop');speaker.audio.paused=true;speaker.busy=false;};speaker.programPlayer={update(){order.push('program-start');}};speaker.music={stop(){order.push('music-stop');},update(){}};speaker.pump=()=>{};const d=state();d.config.sceneTheme='program';d.state.broadcastMode='work';d.program={current:{id:1},queue:[]};speaker.update(d);assert.ok(order.indexOf('speech-stop')<order.indexOf('program-start'));assert.ok(order.indexOf('music-stop')<order.indexOf('program-start'));}finally{restore();}});
