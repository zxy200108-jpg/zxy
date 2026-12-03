import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../lib/engine.mjs';
test('棒棒糖先感谢再触发敲头，重复与连击不重复说，排队在实际动作时说',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.event({type:'gift',gift:'candy',name:'小明',id:'candy-1'});assert.equal(e.utterances.at(-1).text,'讨厌！别敲我了！');assert.ok(e.utterances.some(x=>x.text.includes('谢谢小明')));const before=e.utterances.length;e.event({type:'gift',gift:'candy',name:'小明',id:'candy-1'});e.event({type:'gift',gift:'candy',name:'小明',id:'candy-2',triggerSkill:false,count:2});assert.equal(e.utterances.length,before+1);
 const q=new Engine();q.configure({autoPatrol:false});q.start();q.event({type:'gift',gift:'sunglasses',name:'小红',id:'s'});q.tick(q.state.modeRemaining+.1);q.event({type:'gift',gift:'candy',name:'小明',id:'queued'});assert.ok(!q.utterances.some(x=>x.text==='讨厌！别敲我了！'));q.tick(q.state.modeRemaining+.1);assert.equal(q.state.mode,'stunned');assert.equal(q.utterances.at(-1).text,'讨厌！别敲我了！');
});
