import test from 'node:test';
import assert from 'node:assert/strict';
import {DanceSound} from '../public/dance-sound.js';
function audio(){let count=0;const c={currentTime:0,destination:{},decodeAudioData:async()=>({duration:14.25}),createGain:()=>({gain:{},connect(){},disconnect(){}}),createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(at,offset){count++;this.offset=offset;}})};return {c,get count(){return count;}};}
test('整段舞蹈音乐持续14.25秒，状态刷新不反复跳播，暂停恢复及第二次动作正常',async()=>{
 const old=globalThis.fetch;globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)});
 try{const h=audio(),p=new DanceSound(h.c);await p.load();const d={state:{running:true,mode:'dancing',dance:{id:1,duration:14.25,remaining:14.25}},config:{volume:.8}};p.update(d);assert.equal(h.count,1);
 for(let i=1;i<=56;i++){h.c.currentTime=i*.25;d.state.dance.remaining=14.25-i*.25;p.update(d);assert.ok(p.source);assert.equal(h.count,1);}
 d.state.running=false;p.update(d);assert.equal(p.source,null);d.state.running=true;p.update(d);assert.equal(h.count,2);d.state.mode='working';p.update(d);assert.equal(p.source,null);d.state.mode='dancing';d.state.dance={id:2,duration:14.25,remaining:14.25};p.update(d);assert.equal(h.count,3);assert.equal(p.source.offset,0);
 }finally{globalThis.fetch=old;}
});
test('长舞蹈循环原声，中途开启声音按当前偏移，关闭后异步加载不误播放',async()=>{
 const h=audio(),p=new DanceSound(h.c);p.buffer={duration:14.25};const d={state:{running:true,mode:'dancing',dance:{id:1,duration:30,remaining:10}},config:{volume:.5}};p.update(d,false);assert.equal(h.count,0);p.update(d,true);assert.equal(p.source.loop,true);assert.equal(p.source.offset,5.75);p.update(d,false);assert.equal(p.source,null);
});
