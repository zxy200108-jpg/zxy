import test from 'node:test';
import assert from 'node:assert/strict';
import {smashPose,headPose,SMASH_HIT,HEAD_HIT} from '../public/action-timeline.js';
import {Engine} from '../lib/engine.mjs';
test('挥锤落点在显示器内；角色随挥锤前倾；恢复后放下锤子',()=>{
 const windup=smashPose(.4),hit=smashPose(SMASH_HIT);
 assert.ok(windup.head.x>350&&windup.head.y<620);
 assert.ok(hit.head.x>=24&&hit.head.x<=245);
 assert.ok(hit.head.y>=553&&hit.head.y<=706);
 assert.ok(hit.lean<0);assert.equal(hit.broken,true);
 assert.equal(smashPose(SMASH_HIT-.01).broken,false);
 assert.equal(smashPose(2).visible,false);assert.ok(Math.abs(smashPose(2).lean)<1e-8);
});
test('棒锤从右上方敲向头冠，接触帧保持后反弹，锤柄朝上避开脸',()=>{
 const before=headPose(0),hit=headPose(HEAD_HIT),hold=headPose(.9),after=headPose(1.3);
 assert.ok(before.x>hit.x&&before.y<hit.y);
 assert.equal(hit.x,363);assert.equal(hit.y,405);assert.equal(hit.angle,-120);
 assert.equal(hold.x,hit.x);assert.equal(hold.y,hit.y);assert.ok(after.y<hit.y);
 assert.equal(headPose(1.6).visible,false);
});
test('墨镜只触发一次，砸电脑后播放完整舞蹈，暂停冻结并保留工作进度',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.tick(11);
 const gift={type:'gift',gift:'sunglasses',id:'sunglasses-regression-1'};
 e.event(gift);const action=e.state.smash.id;assert.equal(e.state.mode,'repairing');
 assert.equal(e.utterances.at(-1).text,'我的胆子就是肥嘟嘟的');
 assert.equal(e.event(gift).duplicate,true);assert.equal(e.state.smash.id,action);
 e.tick(1);assert.ok(Math.abs(e.state.progress-11)<1e-7);
 e.pause();const frozen=structuredClone(e.state);e.tick(50);assert.deepEqual(e.state,frozen);
 e.start();e.tick(e.state.modeRemaining+.2);assert.equal(e.state.mode,'dancing');assert.equal(e.state.smash,null);assert.ok(e.state.dance);assert.ok(Math.abs(e.state.progress-11)<1e-7);
 e.pause();const dance=structuredClone(e.state);e.tick(50);assert.deepEqual(e.state,dance);
 const restored=new Engine({saved:e.serialize()});assert.equal(restored.state.mode,'dancing');assert.equal(restored.state.running,false);assert.deepEqual(restored.state.dance,e.state.dance);
 e.start();e.tick(e.state.modeRemaining+.2);assert.equal(e.state.mode,'working');assert.equal(e.state.dance,null);assert.ok(e.state.progress>11);
 assert.throws(()=>e.event({type:'gift',gift:'balloon'}));
});
