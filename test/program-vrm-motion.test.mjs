import test from 'node:test';
import assert from 'node:assert/strict';
import {programMotion} from '../public/program-vrm-motion.js';
import {PROGRAM_AVATAR_ACTIONS,PROGRAM_IDLE_SEQUENCE} from '../public/program-motion-options.js';
test('自然待机以看观众为主，动作切换回正且全部数值有限',()=>{
  const seen=new Set();
  for(let t=0;t<150;t+=.125){const m=programMotion(t);seen.add(m.action);for(const n of [...Object.values(m.bones).flat(),m.rootZ,m.rootY,m.bodyY,m.bodyX])assert.ok(Number.isFinite(n));assert.ok(Math.abs(m.bodyX)<.12);assert.ok(Math.abs(m.bodyY)<.21);}
  for(const action of PROGRAM_IDLE_SEQUENCE)assert.ok(seen.has(action));
  for(let t=0;t<=150;t+=7.5){const m=programMotion(t);assert.equal(m.weight,0);assert.equal(Math.abs(m.rootZ),0);assert.equal(Math.abs(m.rootY),0);}
});
test('动作有闭眼和眨单眼表情，翻滚飞天有全身位移并能恢复',()=>{
  assert.ok(programMotion(3,{override:'sleep',overrideTime:3}).blink>.95);
  assert.ok(programMotion(3,{override:'wink',overrideTime:3}).blinkLeft>.95);
  const roll=programMotion(3,{override:'roll',overrideTime:3}),fly=programMotion(3,{override:'fly',overrideTime:3});assert.equal(roll.action,'roll');assert.ok(Math.abs(roll.rootZ)>1&&Math.abs(roll.rootZ)<Math.PI*2);assert.equal(fly.action,'fly');assert.ok(fly.bodyY>.015&&fly.bodyY<.06);
  const m=programMotion(60,{speaking:true,level:.7});assert.equal(m.action,'talk');assert.equal(m.rootZ,0);assert.equal(m.rootY,0);
});
test('弹幕和礼物优先响应，手动动作可试播且关闭自动动作后保持待机',()=>{
  assert.equal(programMotion(2,{reaction:'gift',age:1,override:'fly',overrideTime:2}).action,'thanks');
  assert.equal(programMotion(2,{speaking:true,override:'sleep',overrideTime:2}).action,'talk');
  for(const action of Object.keys(PROGRAM_AVATAR_ACTIONS).filter(x=>x!=='auto'))assert.equal(programMotion(2,{override:action,overrideTime:2}).action,action);
  assert.equal(programMotion(52,{autoMotion:false}).action,'look');
});
