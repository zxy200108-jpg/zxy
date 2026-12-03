import test from 'node:test';
import assert from 'node:assert/strict';
import {Speaker} from '../public/shared.js';
import {ProgramRoom} from '../lib/program-room.mjs';
import {Engine} from '../lib/engine.mjs';
import {Safety} from '../lib/safety.mjs';

function speaker(){const s=Object.create(Speaker.prototype);Object.assign(s,{generation:4,busy:true,currentItem:{id:7,kind:'comment'},queue:[{id:8}],prepared:new Map(),audio:{pause(){}},syncMix(){},finish:null});return s;}
test('取消旧语音必须释放忙碌状态，后续弹幕和欢迎可以继续播放',()=>{const s=speaker();s.cancel(true);assert.equal(s.busy,false);assert.equal(s.currentItem,null);assert.equal(s.generation,5);assert.deepEqual(s.queue,[{id:8}]);});
test('节目表演结束后有待播节目时，演后感谢仍获得完整说话窗口',()=>{const e=new Engine({safety:new Safety()}),p=new ProgramRoom({safety:e.safety,dataDir:'unused'});e.program=p;e.configure({sceneTheme:'program'});e.start();e.utterances=[];p.enqueue('space','观众甲');p.enqueue('turn','观众乙');p.queueThanks('观众甲','鲜花',1);p.tick(.1,e);assert.ok(p.current);p.tick(10,e,{playerActive:false});assert.equal(p.current,null);assert.match(e.utterances.at(-1).text,/谢谢观众甲/);p.tick(.1,e,{playerActive:true});assert.equal(p.current,null,'不能在播放器开始合成感谢的下一帧立即抢回表演');p.tick(.1,e,{playerActive:true,speaking:true,speechPending:1});assert.equal(p.current,null);e.utterances.at(-1).spokenAt=Date.now();p.tick(.1,e,{playerActive:true,speaking:false,speechPending:0});assert.equal(p.current.programId,'turn');});
