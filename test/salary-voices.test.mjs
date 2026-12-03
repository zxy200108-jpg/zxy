import test from 'node:test';
import assert from 'node:assert/strict';
import voices from '../voices.json' with {type:'json'};
import {Engine,validateConfig} from '../lib/engine.mjs';
test('工资修改与清零保留进度、统计和技能，存档恢复生效',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.tick(15);e.event({type:'gift',gift:'heart',name:'观众'});const before=structuredClone(e.state);
 e.setSalary(1234);assert.equal(e.state.salary,1234);for(const key of ['progress','cycles','elapsed','running','mode','gifts'])assert.equal(e.state[key],before[key]);assert.deepEqual(e.state.gesture,before.gesture);
 const restored=new Engine({saved:e.serialize()});assert.equal(restored.state.salary,1234);assert.equal(restored.state.progress,before.progress);
 e.setSalary(0);assert.equal(e.state.salary,0);assert.equal(e.state.progress,before.progress);
 for(const value of [-1,1.2,'100',NaN,1000001])assert.throws(()=>e.setSalary(value));assert.equal(e.state.salary,0);
});
test('14 种真实音色均通过配置校验',()=>{
 assert.equal(voices.length,14);assert.equal(new Set(voices.map(v=>v.id)).size,14);for(const voice of voices)assert.equal(validateConfig({voiceName:voice.id}).voiceName,voice.id);assert.throws(()=>validateConfig({voiceName:'missing-voice'}));
});
