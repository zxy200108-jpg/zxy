import test from 'node:test';
import assert from 'node:assert/strict';
import {AvatarController} from '../public/avatar-controller.js';
import {SceneActions} from '../public/scene-actions.js';
function environment(){
 const saved={};for(const key of ['window','document','requestAnimationFrame','setTimeout','clearTimeout'])saved[key]=globalThis[key];
 const frames=[],timers=[],error={hidden:true,textContent:''};let draws=0,created=0,disposed=0,shouldThrow=false;
 globalThis.requestAnimationFrame=callback=>{frames.push(callback);return frames.length;};
 globalThis.setTimeout=callback=>{timers.push(callback);return timers.length;};globalThis.clearTimeout=()=>{};
 globalThis.document={getElementById:()=>error};
 globalThis.window={AvatarRenderers:{rig:async()=>{created++;return {start(){},dispose(){disposed++;},frame(){if(shouldThrow){shouldThrow=false;throw new Error('GPU context lost');}draws++;},speechStart(){},speechEnd(){},playEmotion(){},setPose(){},getPose(){return {yaw:0};}};}}};
 return {frames,timers,error,host:{dataset:{}},get draws(){return draws;},get created(){return created;},get disposed(){return disposed;},failNext(){shouldThrow=true;},restore(){for(const [key,value]of Object.entries(saved))globalThis[key]=value;}};
}
const state=mode=>({state:{running:true,mode,emotion:'happy'},playback:{text:''}});
test('跳舞隐藏角色时停止无用 GPU 绘制，结束后继续绘制',async()=>{
 const h=environment();try{const a=new AvatarController(h.host);await a.load();a.update(state('dancing'));h.frames.shift()(1000);assert.equal(h.draws,0);a.update(state('working'));h.frames.shift()(1100);assert.equal(h.draws,1);}finally{h.restore();}
});
test('角色渲染异常后保留动画调度并释放旧资源重建',async()=>{
 const h=environment();try{const a=new AvatarController(h.host);await a.load();a.update(state('working'));h.failNext();h.frames.shift()(1000);assert.equal(h.frames.length,1,'异常不应永久终止 RAF');assert.equal(h.timers.length,1);await h.timers.shift()();await Promise.resolve();assert.equal(h.created,2);assert.equal(h.disposed,1);h.frames.shift()(2000);assert.equal(h.draws,1);assert.equal(h.error.hidden,true);}finally{h.restore();}
});
test('舞蹈动作某帧报错后下一帧仍继续，不永久停在一张图',()=>{
 const h=environment();try{const a=Object.create(SceneActions.prototype);let calls=0;a.render=()=>{if(++calls===1)throw new Error('transient draw failure');};a.frame(1000);assert.equal(h.frames.length,1);h.frames.shift()(1100);assert.equal(calls,2);assert.equal(h.frames.length,1);}finally{h.restore();}
});
