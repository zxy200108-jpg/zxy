import test from 'node:test';import assert from 'node:assert/strict';
import {programMedia} from '../public/program-policy.js';
import {ProgramPlayer} from '../public/program-player.js';
test('四个礼物舞蹈使用原片抠背景透明视频并保留原声和原时长',()=>{
 for(const [motion,seconds]of [['space',9.166667],['turn',18],['arrival',10],['sway',13.083333]]){
  const m=programMedia({motion});assert.match(m.url,new RegExp('/'+motion+'-transparent\.webm\?'));assert.equal(m.transparent,true);assert.equal(m.audio,true);assert.equal(m.crop,true);assert.equal(m.seconds,seconds);
 }
 assert.equal(programMedia({motion:'space',mediaId:'custom.webm'}).transparent,undefined);
});
test('当前形象透明节目更换时从零播放，切场景关闭视频及原声',()=>{
 const old=globalThis.document,video={id:'program-performance-player',dataset:{},paused:true,ended:false,readyState:4,duration:18,currentTime:0,addEventListener(){},load(){},pause(){this.paused=true;},play(){this.paused=false;return Promise.resolve();}};globalThis.document={getElementById:()=>video,createElement:()=>({load(){}})};
 try{const player=new ProgramPlayer(),d={config:{sceneTheme:'program'},state:{running:true,broadcastMode:'work'},program:{volume:.8,current:{id:1,motion:'turn',offset:0}}};player.update(d,true);assert.equal(video.dataset.transparent,'true');assert.equal(video.muted,false);assert.match(video.src,/turn-transparent.webm/);d.program.current={id:2,motion:'arrival',offset:0};player.update(d,true);assert.equal(video.currentTime,0);assert.match(video.src,/arrival-transparent.webm/);d.config.sceneTheme='snack';player.update(d,true);assert.equal(video.hidden,true);assert.equal(video.muted,true);assert.equal(video.paused,true);}finally{globalThis.document=old;}
});
