import test from 'node:test';import assert from 'node:assert/strict';import {LoungeAudio} from '../public/lounge-audio.js';
test('点歌音频和背景乐遵守暂停与播放权，说话压低歌曲，切换模式立即停止',()=>{
 const old={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};
 globalThis.setInterval=()=>1;globalThis.document={body:{append(){}}};globalThis.Audio=class{constructor(src){this.src=src;this.paused=true;this.currentTime=0;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}removeAttribute(){this.src='';}};
 try{const p=new LoungeAudio({report:async()=>{},onStatus(){}}),d={state:{running:true,broadcastMode:'lounge',mode:'working'},config:{loungeVolume:.6,bgmVolume:.2},lounge:{current:null}};
 p.update(d,false);assert.equal(p.bgm.paused,true);p.update(d,true);assert.equal(p.bgm.paused,false);
 d.lounge.current={id:1,url:'/api/lounge/audio/abc',offset:12};p.update(d,true);p.song.listeners.loadedmetadata();assert.equal(p.bgm.paused,true);assert.equal(p.song.paused,false);assert.equal(p.song.currentTime,12);
 p.update(d,true,true);assert.ok(p.song.volume<.2);p.update(d,true,false);assert.equal(p.song.volume,.6);
 d.state.mode='dancing';p.update(d,true);assert.equal(p.song.paused,true);d.state.mode='working';p.update(d,true);assert.equal(p.song.paused,false);
 d.state.broadcastMode='work';p.update(d,true);assert.equal(p.song.paused,true);assert.equal(p.bgm.paused,true);
 }finally{Object.assign(globalThis,old);}
});

test('空闲循环背景乐，回复期间压低后恢复，歌曲期间停止且曲终自动续播背景乐',()=>{
 const old={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};
 globalThis.setInterval=()=>1;globalThis.document={body:{append(){}}};globalThis.Audio=class{constructor(src){this.src=src;this.paused=true;this.currentTime=0;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}removeAttribute(){this.src='';}};
 try{const p=new LoungeAudio({report:async()=>{},onStatus(){}}),data={state:{running:true,broadcastMode:'lounge',mode:'working'},config:{bgmVolume:.3,loungeVolume:.7},lounge:{current:null}};
 p.update(data,true,false);assert.equal(p.bgm.loop,true);assert.equal(p.bgm.paused,false);assert.equal(p.bgm.volume,.3);p.bgm.currentTime=8;
 p.update(data,true,true);assert.equal(p.bgm.paused,false);assert.ok(p.bgm.volume<.06);p.update(data,true,false);assert.equal(p.bgm.volume,.3);
 data.lounge.current={id:1,url:'/song-a',offset:0};p.update(data,true);p.song.listeners.loadedmetadata();assert.equal(p.song.paused,false);assert.equal(p.bgm.paused,true);
 data.lounge.current={id:2,url:'/song-b',offset:0};p.update(data,true);p.song.listeners.loadedmetadata();assert.equal(p.bgm.paused,true);
 data.lounge.current=null;p.update(data,true);assert.equal(p.song.paused,true);assert.equal(p.bgm.paused,false);assert.equal(p.bgm.currentTime,8);
 p.stop();assert.equal(p.bgm.paused,true);
 }finally{Object.assign(globalThis,old);}
});

test('空闲背景乐可暂停与切换；点播歌曲期间切换不会叠加另一首背景乐',()=>{
 const old={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};
 globalThis.setInterval=()=>1;globalThis.document={body:{append(){}}};globalThis.Audio=class{constructor(src){this.src=src;this.paused=true;this.currentTime=0;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}load(){this.loads=(this.loads||0)+1;}removeAttribute(){this.src='';}};
 try{const p=new LoungeAudio({report:async()=>{},onStatus(){}}),data={state:{running:true,broadcastMode:'lounge',mode:'working'},config:{bgmVolume:.2,bgmEnabled:true,bgmTrack:'ambient'},lounge:{current:null}};
 p.update(data,true);assert.equal(p.bgm.src,'/media/lounge-idle-bgm.mp3');assert.equal(p.bgm.paused,false);
 data.config.bgmEnabled=false;p.update(data,true);assert.equal(p.bgm.paused,true);
 data.config.bgmTrack='room';p.update(data,true);assert.equal(p.bgm.src,'/media/lounge-bgm.wav');assert.equal(p.bgm.paused,true);
 data.config.bgmEnabled=true;p.update(data,true);assert.equal(p.bgm.paused,false);
 data.lounge.current={id:4,url:'/song',offset:0};p.update(data,true);p.song.listeners.loadedmetadata();assert.equal(p.song.paused,false);assert.equal(p.bgm.paused,true);
 data.config.bgmTrack='ambient';p.update(data,true);assert.equal(p.bgm.src,'/media/lounge-idle-bgm.mp3');assert.equal(p.bgm.paused,true);assert.equal(p.song.paused,false);
 }finally{Object.assign(globalThis,old);}
});

test('经审核的本地歌库可在零食铺和点歌场景轮播，角色说话压低音量，点播歌曲优先',()=>{
 const old={Audio:globalThis.Audio,document:globalThis.document,setInterval:globalThis.setInterval};
 globalThis.setInterval=()=>1;globalThis.document={body:{append(){}}};globalThis.Audio=class{constructor(src){this.src=src;this.paused=true;this.currentTime=0;this.duration=60;this.listeners={};}addEventListener(n,fn){this.listeners[n]=fn;}pause(){this.paused=true;}play(){this.paused=false;return Promise.resolve();}load(){this.loads=(this.loads||0)+1;}removeAttribute(){this.src='';}};
 try{const p=new LoungeAudio({report:async()=>{},onStatus(){}}),tracks=[{id:'song-a',title:'海浪',approved:true},{id:'song-b',title:'星空',approved:true},{id:'blocked',title:'未审核',approved:false}],data={state:{running:true,broadcastMode:'work',mode:'working'},config:{sceneTheme:'snack',bgmEnabled:true,bgmTrack:'local',bgmVolume:.35,loungeVolume:.7},lounge:{current:null,library:tracks}};
 p.update(data,true);assert.equal(p.bgm.src,'/api/lounge/audio/song-a');assert.equal(p.bgm.loop,false);assert.equal(p.bgm.paused,false);assert.equal(p.bgm.volume,.35);
 p.bgm.listeners.ended();assert.equal(p.bgm.src,'/api/lounge/audio/song-b');assert.equal(p.bgm.paused,false);data.state.broadcastMode='lounge';data.config.sceneTheme='office';data.lounge.current={id:9,url:'/api/lounge/audio/requested',offset:0};p.update(data,true);p.song.listeners.loadedmetadata();assert.equal(p.song.paused,false);assert.equal(p.bgm.paused,true);
 data.lounge.current=null;p.update(data,true,true);assert.equal(p.bgm.src,'/api/lounge/audio/song-b');assert.equal(p.bgm.paused,false);assert.ok(p.bgm.volume<.07);
 data.state.broadcastMode='work';data.config.sceneTheme='office';p.update(data,true);assert.equal(p.bgm.paused,true);
 }finally{Object.assign(globalThis,old);}
});
