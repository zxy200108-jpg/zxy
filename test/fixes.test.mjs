import test from 'node:test';
import assert from 'node:assert/strict';
import {roomNumber} from '../lib/douyin-events.mjs';
import {DanceFrames} from '../public/dance-frames.js';
test('手机分享文字和 Markdown 链接保留正确网址',()=>{
 const link='https://v.douyin.com/q3Ku011aez0/';
 assert.equal(roomNumber('[直播间]('+link+')'),link);
 assert.equal(roomNumber('打开抖音看直播 '+link+' 复制链接'),link);
});
test('透明舞蹈按时间绘帧，暂停相同时间不重绘，跨图集连续显示',async()=>{
 const oldFetch=globalThis.fetch,oldImage=globalThis.Image;let draws=0;
 globalThis.fetch=async()=>({ok:true,json:async()=>({width:480,height:360,columns:4,perSheet:16,fps:27,frames:48,sheets:['a','b','c']})});
 globalThis.Image=class{set src(v){queueMicrotask(()=>this.onload());}};
 try{const canvas={getContext:()=>({clearRect(){},drawImage(){draws++;}})};const player=new DanceFrames(canvas);await player.loading;assert.equal(player.render(.2,true),true);const before=draws;player.render(.2,true);assert.equal(draws,before);assert.equal(player.render(.8,true),true);assert.equal(player.render(0,false),false);assert.equal(player.render(0,true),true);}finally{globalThis.fetch=oldFetch;globalThis.Image=oldImage;}
});
