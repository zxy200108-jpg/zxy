import test from 'node:test';import assert from 'node:assert/strict';import {Engine,validateConfig} from '../lib/engine.mjs';
test('旧存档默认使用上移字幕，位置调整和模式切换后持久化，拒绝越界',()=>{
 const e=new Engine({saved:{version:1,config:{},state:{salary:200,progress:17}}});assert.equal(e.config.subtitleTop,650);e.configure({subtitleTop:610});e.setBroadcastMode('lounge');const copy=new Engine({saved:e.serialize()});assert.equal(copy.config.subtitleTop,610);assert.equal(copy.state.salary,200);assert.equal(copy.state.progress,17);copy.setBroadcastMode('work');assert.equal(copy.config.subtitleTop,610);assert.throws(()=>validateConfig({subtitleTop:100}));assert.throws(()=>validateConfig({subtitleTop:950}));
});
