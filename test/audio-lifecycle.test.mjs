import test from 'node:test';
import assert from 'node:assert/strict';
import {Speaker} from '../public/shared.js';

test('自动开启被浏览器挂起后，点击开启声音仍重新请求解锁且复用初始化任务',async()=>{
 let resumes=0,finish;const s=Object.create(Speaker.prototype);
 s.context={state:'suspended',resume(){resumes++;return Promise.resolve();}};
 s.enablePromise=new Promise(resolve=>{finish=resolve;});s.enableAudio=()=>assert.fail('不得重复创建初始化任务');
 const pending=s.enable();assert.equal(resumes,1);finish('ready');assert.equal(await pending,'ready');
});
import {KeyboardSound} from '../public/keyboard.js';
test('语音等待可取消并清理监听，连续20轮不会遗留结束事件',async()=>{
 for(let i=0;i<20;i++){const audio=new EventTarget(),s=Object.create(Speaker.prototype);s.audio=audio;const waiting=s.waitAudio('ended',1000);s.finish();assert.equal(await waiting,false);assert.equal(s.finish,null);const next=s.waitAudio('ended',1000);audio.dispatchEvent(new Event('ended'));assert.equal(await next,true);assert.equal(s.finish,null);}
});
test('讲话时默认保留键盘响度，结束后立即恢复；自定义压低比例可调整',()=>{
 const oldSet=globalThis.setTimeout;globalThis.setTimeout=()=>1;try{const values=[],context={state:'running',currentTime:0,destination:{},createBiquadFilter:()=>({frequency:{},Q:{},connect(){}}),createBufferSource:()=>({playbackRate:{},connect(){},start(){},stop(){}}),createGain:()=>({gain:{setValueAtTime(v){if(v>0)values.push(v);},linearRampToValueAtTime(){}},connect(){}})};const k=new KeyboardSound(context);k.buffer={duration:1};k.segments=[[0,.1]];const d={config:{keyboardVolume:1,keyboardEnabled:true,keyboardSpeechLevel:1},state:{mode:'working',running:true,speed:1},playback:{text:'残留字幕'}};k.update(d,true,true);assert.equal(k.duck,true);assert.ok(values[0]>=.52);d.config.keyboardSpeechLevel=.5;k.update(d,true,true);k.key();assert.ok(values.at(-1)>=.26&&values.at(-1)<=.375);k.update(d,true,false);k.key();assert.ok(values.at(-1)>=.52);k.stop();}finally{globalThis.setTimeout=oldSet;}
});
