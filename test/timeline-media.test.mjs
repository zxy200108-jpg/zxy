import test from 'node:test';
import assert from 'node:assert/strict';
import {TimelineMedia} from '../public/timeline-media.js';
function media(){return {paused:true,currentTime:0,volume:0,duration:14.25,readyState:2,ended:false,plays:0,pauses:0,addEventListener(){},play(){this.paused=false;this.plays++;return Promise.resolve();},pause(){this.paused=true;this.pauses++;}};}
test('舞蹈从服务器时间开始，暂停冻结，重连跟随偏移，动作结束归零',async()=>{
 const e=media(),p=new TimelineMedia(e);const data={state:{running:true,mode:'dancing',dance:{id:1,duration:14.25,remaining:12.25}},config:{volume:.8}};
 p.update(data);assert.ok(Math.abs(e.currentTime-2)<.05);assert.equal(e.paused,false);assert.equal(e.volume,.8);
 data.state.running=false;data.state.dance.remaining=10;p.update(data);assert.ok(Math.abs(e.currentTime-4.25)<.05);assert.equal(e.paused,true);
 await Promise.resolve();await Promise.resolve();data.state.running=true;p.update(data);assert.equal(e.paused,false);
 data.state.mode='working';data.state.dance=null;p.update(data);assert.equal(e.paused,true);assert.equal(e.currentTime,0);
});
test('静音预览不取得原声播放权，开启声音可在舞蹈中途同步',()=>{
 const e=media(),p=new TimelineMedia(e);const data={state:{running:true,mode:'dancing',dance:{id:2,duration:14.25,remaining:8}},config:{volume:.6}};
 p.update(data,false);assert.equal(e.plays,0);p.update(data,true);assert.equal(e.plays,1);assert.ok(Math.abs(e.currentTime-6.25)<.05);p.update(data,false);assert.equal(e.paused,true);
});
