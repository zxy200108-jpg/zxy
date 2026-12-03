import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, validateConfig } from '../lib/engine.mjs';
const create = () => { const e = new Engine({ rng: () => .5 }); e.configure({ autoPatrol: false }); return e; };
test('工作 60 秒仅结算一轮，暂停冻结所有倒计时', () => {
  const e=create();e.start();e.tick(60);assert.equal(e.state.salary,100);assert.equal(e.state.cycles,1);
  e.event({type:'like',count:10});e.pause();const before=structuredClone(e.state);e.tick(1000);assert.deepEqual(e.state,before);
});
test('加速到期后恢复正常，不累加倍率或延长到无限', () => {
  const e=create();e.start();e.event({type:'like',count:100});e.tick(20);assert.ok(Math.abs(e.state.progress-30)<1e-7);assert.equal(e.state.boostRemaining,0);e.tick(30);assert.equal(e.state.salary,100);
});
test('摸鱼清空本轮；被抓扣薪最低为零；动作结束回到工作', () => {
  const e=create();e.start();e.tick(60);e.tick(20);e.slack('测试');assert.equal(e.state.progress,0);assert.equal(e.state.wasted,1);e.patrol();assert.equal(e.state.salary,0);assert.equal(e.state.caught,1);assert.equal(e.state.mode,'caught');e.tick(4);assert.equal(e.state.mode,'working');
});
test('礼物不打断工作，重复事件不计两次，台词队列有界', () => {
  const e=create();e.start();e.tick(9);const event={type:'gift',gift:'heart',name:'小明',id:'gift-1',count:3};e.event(event);assert.equal(e.event(event).duplicate,true);assert.equal(e.state.gifts,3);assert.equal(e.state.mode,'working');assert.ok(Math.abs(e.state.progress-9)<1e-7);for(let i=0;i<200;i++)e.event({type:'gift',gift:'thanks'});assert.equal(e.utterances.length,96);
});
test('达标庆祝后继续工作，不在每次结算反复庆祝', () => {
  const e=create();e.configure({target:100});e.start();e.tick(60);assert.equal(e.state.mode,'celebrating');e.tick(6);assert.equal(e.state.mode,'working');e.tick(60);assert.equal(e.state.salary,200);assert.equal(e.state.mode,'working');
});
test('重启存档恢复进度并暂停，修改工作时长保留完成比例', () => {
  const e=create();e.start();e.tick(30);e.configure({workSeconds:120});assert.ok(Math.abs(e.state.progress-60)<1e-7);const loaded=new Engine({saved:e.serialize()});assert.equal(loaded.state.running,false);assert.equal(loaded.state.progress,e.state.progress);assert.equal(loaded.config.workSeconds,120);
});
test('配置与事件校验拒绝无效参数且不修改状态', () => {
  assert.throws(()=>validateConfig({patrolMinSeconds:99,patrolMaxSeconds:10}));assert.throws(()=>validateConfig({workSeconds:0}));assert.throws(()=>validateConfig({unknown:true}));const e=create();assert.throws(()=>e.event({type:'like',count:-1}));assert.equal(e.state.likes,0);assert.throws(()=>e.event({type:'comment',text:''}));
});
test('打工互动剧可独立关闭：不再涨工资/自动查岗/弹幕摸鱼，零食铺设置独立保留',()=>{
 const e=create();e.start();e.tick(30);const salary=e.state.salary,progress=e.state.progress;e.configure({workGameEnabled:false,sceneTheme:'snack'});assert.equal(e.config.workGameEnabled,false);assert.equal(e.config.sceneTheme,'snack');e.tick(180);assert.equal(e.state.salary,salary);assert.equal(e.slack('测试'),false);assert.equal(e.patrol(),false);assert.equal(e.state.patrolVisit,null);
 const saved=e.serialize();const restored=new Engine({saved});assert.equal(restored.config.workGameEnabled,false);assert.equal(restored.config.sceneTheme,'snack');
});
test('关闭打工剧后巡查和打工礼物不再执行玩法，闲聊礼物感谢仍正常',()=>{
 const e=create();e.configure({workGameEnabled:false});e.start();e.event({type:'gift',gift:'beer',name:'观众'});e.event({type:'gift',gift:'candy',name:'观众'});e.event({type:'gift',gift:'sunglasses',name:'观众'});assert.equal(e.state.patrolVisit,null);assert.equal(e.state.mode,'working');assert.equal(e.state.hammer,null);assert.equal(e.state.smash,null);assert.equal(e.state.gifts,3);
});
test('爱心触发有界比心动作，工作继续，暂停冻结手势计时',()=>{
  const e=create();e.start();e.tick(10);e.event({type:'gift',gift:'heart'});assert.equal(e.state.gesture.type,'heart');assert.equal(e.state.mode,'working');e.tick(2);assert.ok(Math.abs(e.state.progress-12)<1e-7);e.pause();const remaining=e.state.gesture.remaining;e.tick(8);assert.equal(e.state.gesture.remaining,remaining);e.start();e.tick(3);assert.equal(e.state.gesture,null);
});
test('啤酒、手动与自动巡查都显示领导；重复啤酒只触发一次扣薪',()=>{
  const e=create();e.start();e.tick(60);e.slack();const gift={type:'gift',gift:'beer',id:'beer-1'};e.event(gift);assert.equal(e.state.patrolVisit.caught,true);assert.equal(e.state.salary,0);assert.equal(e.state.caught,1);const id=e.state.patrolVisit.id;e.event(gift);assert.equal(e.state.patrolVisit.id,id);assert.equal(e.state.caught,1);e.tick(7);assert.equal(e.state.patrolVisit,null);e.patrol();assert.equal(e.state.patrolVisit.caught,false);e.tick(7);e.configure({autoPatrol:true,patrolMinSeconds:5,patrolMaxSeconds:5});e.tick(5);assert.ok(e.state.patrolVisit);
});
test('棒棒糖触发棒锤与眩晕，保留进度并停止工资，结束后自动恢复',()=>{
  const e=create();e.start();e.tick(11);e.event({type:'gift',gift:'candy',id:'candy-1'});const progress=e.state.progress;assert.equal(e.state.mode,'stunned');assert.ok(e.state.hammer);assert.equal(e.state.emotion,'dizzy');e.tick(4);assert.equal(e.state.progress,progress);assert.equal(e.state.salary,0);e.pause();const time=e.state.modeRemaining;e.tick(20);assert.equal(e.state.modeRemaining,time);e.start();e.tick(time+.1);assert.equal(e.state.mode,'working');assert.equal(e.state.hammer,null);assert.ok(e.state.progress>progress);
});
