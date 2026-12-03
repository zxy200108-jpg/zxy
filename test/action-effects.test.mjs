import test from 'node:test';
import assert from 'node:assert/strict';
import {ActionEffects} from '../public/action-effects.js';
import {headHitSamples} from '../public/head-hit-sound.js';
function fixture(){
 const timers=new Map(),calls=[];let next=0;
 const head={play:()=>calls.push('head'),stop:()=>{}},smash={play:()=>calls.push('smash')};
 const effects=new ActionEffects({head,smash,setTimer:(fn,ms)=>{const id=++next;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)});
 const data={state:{running:true,mode:'stunned',hammer:{id:7,duration:5.65,remaining:5.65}},config:{volume:.8}};
 return {effects,data,timers,calls,fire(){const jobs=[...timers.values()];timers.clear();for(const job of jobs)job.fn();}};
}
test('敲头音效对齐接触时刻，重复状态广播不重复播放',()=>{
 const f=fixture();f.effects.update(f.data,true);assert.equal(f.timers.size,1);assert.ok(Math.abs([...f.timers.values()][0].ms-650)<1e-7);
 f.effects.update(f.data,true);assert.equal(f.timers.size,1);f.fire();assert.deepEqual(f.calls,['head']);f.effects.update(f.data,true);assert.equal(f.timers.size,0);
});
test('落锤前暂停取消音效，恢复后按剩余时间触发；关闭声音不播放',()=>{
 const f=fixture();f.effects.update(f.data,true);f.data.state.running=false;f.effects.update(f.data,true);assert.equal(f.timers.size,0);
 f.data.state.running=true;f.data.state.hammer.remaining-=.3;f.effects.update(f.data,true);assert.ok(Math.abs([...f.timers.values()][0].ms-350)<1e-7);f.fire();assert.deepEqual(f.calls,['head']);
 const muted=fixture();muted.effects.update(muted.data,false);assert.equal(muted.timers.size,0);
});
test('敲头与砸电脑使用不同音效，动作取消后不会响起遗留音效',()=>{
 const f=fixture();f.effects.update(f.data,true);f.data.state.mode='repairing';f.data.state.smash={id:8,duration:6.8,remaining:6.8};f.effects.update(f.data,true);assert.equal(f.timers.size,1);f.fire();assert.deepEqual(f.calls,['smash']);
 const canceled=fixture();canceled.effects.update(canceled.data,true);canceled.data.state.mode='working';canceled.effects.update(canceled.data,true);assert.equal(canceled.timers.size,0);
});
test('音效包含撞击和后续眩晕颤音，采样有限且无削波',()=>{
 const rate=22050,s=headHitSamples(rate);assert.equal(s.length,Math.ceil(rate*2.8));let peak=0;for(const x of s){assert.ok(Number.isFinite(x));peak=Math.max(peak,Math.abs(x));}assert.ok(peak>.2&&peak<1);
 let early=0,late=0;for(let i=0;i<rate*.12;i++)early+=s[i]*s[i];for(let i=rate;i<rate*2;i++)late+=s[i]*s[i];assert.ok(early>0&&late>0);
});
