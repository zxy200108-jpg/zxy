import test from 'node:test';
import assert from 'node:assert/strict';
import {programMotion} from '../public/program-vrm-motion.js';
import {PROGRAM_IDLE_SEQUENCE} from '../public/program-motion-options.js';
const at=(a,t)=>programMotion(t,{override:a,overrideTime:t});
test('可爱待机自动包含小跑转圈翻滚，跑步左右腿交替且不挤压头身',()=>{
 for(const a of ['run','spin','roll','hop','paw'])assert.ok(PROGRAM_IDLE_SEQUENCE.includes(a));
 const a=at('run',2),b=at('run',2+Math.PI/7.4);
 assert.ok(a.bones.leftUpperLeg[0]*a.bones.rightUpperLeg[0]<0);
 assert.ok(a.bones.leftUpperLeg[0]*b.bones.leftUpperLeg[0]<0);
 assert.equal(a.scale,1);
});
test('转圈翻滚只完成一圈并停稳，不在收势时倒转，动作开始结束回到自然大小',()=>{
 for(const [a,key,sign]of [['spin','rootY',1],['roll','rootZ',-1]]){
  let previous=0;
  for(let t=0;t<7.5;t+=.025){const m=at(a,t),angle=m[key]*sign;assert.ok(angle>=previous-1e-7);assert.ok(angle<=Math.PI*2+.00001);assert.ok(m.scale>=.75&&m.scale<=1);previous=angle;}
  assert.ok(Math.abs(at(a,7.49)[key])-Math.PI*2<.00001);
  assert.ok(Math.abs(at(a,.001).scale-1)<.001);
  assert.ok(Math.abs(at(a,7.499).scale-1)<.001);
 }
});
test('礼物视频播放时不被待机动作替代，动作不改四段透明视频的原声映射',async()=>{
 const {programMedia}=await import('../public/program-policy.js');
 for(const a of ['space','turn','arrival','sway']){const m=programMedia({motion:a});assert.ok(m.url.includes(a+'-transparent.webm'));assert.ok(m.audio);assert.ok(m.transparent);}
 assert.equal(programMotion(3,{override:'roll',overrideTime:3,speaking:true}).action,'talk');
});
