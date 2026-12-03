import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {EventEmitter} from 'node:events';import {PassThrough} from 'node:stream';
import {CloudVoice,VOICE_ENDPOINT} from '../lib/cloud-voice.mjs';
import {GptSovitsLocal} from '../lib/gpt-sovits-local.mjs';
import {Engine} from '../lib/engine.mjs';
import {LLMClient} from '../lib/llm-client.mjs';
import {AvatarController} from '../public/avatar-controller.js';
import {PlatformEventRules} from '../lib/platform-event-rules.mjs';
const settings={voiceName:'zh-CN-XiaoxiaoNeural',speechRate:1,voicePitch:6};

test('本地合成失败且Edge离线时仍可使用已配置云端备用，严格试听不偷偷备用',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-gpt-fallback-')),audioDir=path.join(dataDir,'audio'),ref=path.join(dataDir,'ref.wav');await mkdir(audioDir);await writeFile(ref,Buffer.alloc(2048));let cloudCalls=0;const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(200)]);
 const s=new CloudVoice({dataDir,audioDir,edgeStatus:()=>({available:false,message:'Edge offline'}),edgeSpeech:()=>{throw new Error('Edge must not run');},fetcher:async url=>{if(url!==VOICE_ENDPOINT)throw new Error('local offline');cloudCalls++;return new Response(['data: '+JSON.stringify({code:0,data:mp3.toString('base64')}),'','data: '+JSON.stringify({code:20000000}),'',''].join(String.fromCharCode(10)));}});
 await s.configure({provider:'gpt-sovits',gptSovitsRefAudioPath:ref,gptSovitsFallback:'volcengine',apiKey:'test-only'});const r=await s.render({text:'你好'},settings);assert.equal(r.provider,'volcengine');assert.equal(r.fallback,true);assert.equal(cloudCalls,1);assert.equal(s.view().lastProvider,'volcengine');assert.equal(s.view().verified,false);assert.deepEqual(await readFile(path.join(audioDir,path.basename(r.url))),mp3);await assert.rejects(s.render({text:'严格试听'},settings,{strict:true,force:true}),/GPT-SoVITS/);assert.equal(cloudCalls,1);
});

test('本机GPT服务复用已运行服务；自启使用已有模型及选定端口，停止只清理自己进程树',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'fish-gpt-local-')),dataDir=path.join(root,'data');for(const rel of ['sovits_venv/Scripts/python.exe','sovits/GPT-SoVITS/api_v2.py','sovits/GPT-SoVITS/GPT_SoVITS/configs/tts_infer.yaml']){await mkdir(path.dirname(path.join(root,rel)),{recursive:true});await writeFile(path.join(root,rel),'fixture');}
 const calls=[];let child;const spawnProcess=(exe,args,opts)=>{calls.push({exe,args,opts});const c=new EventEmitter();c.pid=12345;c.stdout=new PassThrough();c.stderr=new PassThrough();c.kill=()=>queueMicrotask(()=>c.emit('close',0));if(exe==='taskkill.exe')queueMicrotask(()=>{child.emit('close',0);c.emit('close',0);});else child=c;return c;};
 const ready=new GptSovitsLocal({root,dataDir,spawnProcess,fetcher:async()=>new Response(JSON.stringify({paths:{'/tts':{post:{}}}}))});assert.equal((await ready.start()).running,true);await ready.stop();assert.equal(calls.length,0);
 const s=new GptSovitsLocal({root,dataDir,spawnProcess,platform:'win32',fetcher:async()=>{throw new Error('offline');}});await s.start('http://127.0.0.1:19880/tts');assert.equal(calls[0].exe,path.join(root,'sovits_venv/Scripts/python.exe'));assert.equal(calls[0].args[calls[0].args.indexOf('-p')+1],'19880');assert.equal(calls[0].opts.env.HF_HUB_OFFLINE,'1');assert.equal(calls[0].opts.env.TRANSFORMERS_OFFLINE,'1');await s.start();assert.equal(calls.length,1);await s.stop();assert.equal(calls[1].exe,'taskkill.exe');assert.deepEqual(calls[1].args,['/PID','12345','/T','/F']);assert.equal(s.view().managed,false);
});

test('独立打工剧关闭后冻结工资巡查、禁用办公礼物与点赞加速；零食铺投喂仍独立',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.tick(3);e.patrol();e.configure({workGameEnabled:false});const progress=e.state.progress,salary=e.state.salary;e.tick(120);assert.equal(e.state.progress,progress);assert.equal(e.state.salary,salary);assert.equal(e.state.patrolVisit,null);assert.equal(e.slack(),false);assert.equal(e.patrol(),false);e.event({type:'like',count:100,name:'观众'});assert.equal(e.state.boostRemaining,0);for(const gift of ['beer','candy','sunglasses']){e.event({type:'gift',gift,name:'观众'});assert.equal(e.state.mode,'working');assert.equal(e.state.smash,null);assert.equal(e.state.hammer,null);}assert.ok(!e.utterances.some(x=>/摸鱼会白干/.test(x.text)));
 e.configure({sceneTheme:'snack'});e.event({type:'gift',gift:'sunglasses',name:'观众'});assert.equal(e.state.mode,'dancing');e.configure({workGameEnabled:true});assert.equal(e.state.mode,'dancing');e.configure({workGameEnabled:false});assert.equal(e.state.mode,'dancing');e.configure({sceneTheme:'office'});assert.equal(e.state.mode,'working');assert.equal(e.state.dance,null);e.configure({workGameEnabled:true});e.tick(1);assert.ok(e.state.progress>progress);
});

test('关闭打工剧后AI上下文明确停用工资巡查和办公技能',async()=>{
 const engine=new Engine();engine.configure({workGameEnabled:false});let request;const client=new LLMClient({env:{FISH_LLM_BASE_URL:'http://localhost:1234/v1',FISH_LLM_MODEL:'mock',FISH_LLM_API_KEY:'test-only'},fetcher:async(url,opts)=>{request=JSON.parse(opts.body);return new Response(JSON.stringify({choices:[{message:{content:'今天想聊些什么？'}}]}));}});await client.reply({text:'怎么玩',name:'观众'},engine);assert.match(request.messages[0].content,/打工互动剧已关闭/);assert.match(request.messages[0].content,/办公室陪伴聊天/);
});

test('办公室按原始回复情绪映射，零食铺保留礼物覆盖表情和说话情绪',()=>{
 const renderer={setDisplay(){},speechStart(){},speechEnd(){},playEmotion(x){this.emotion=x;},setPose(){},getPose(){return {yaw:0};}};const c=new AvatarController({dataset:{}});c.renderer=renderer;const mapping={replies:{love:'angry',happy:'smug'},events:{heart:'starry'}};const d={config:{sceneTheme:'office',workGameEnabled:false},state:{mode:'working',running:true,emotion:'happy',broadcastMode:'work'},playback:{text:'谢谢你',emotion:'love'},system:{avatarExpressions:{emotions:['neutral','angry','smug','starry'],mapping}}};c.update(d);assert.equal(renderer.emotion,'angry');d.config.sceneTheme='snack';d.state.lastEvent={id:1,type:'gift',gift:'heart'};d.playback.text='';c.update(d);c.applySnackMotion();assert.equal(renderer.emotion,'starry');c.eventEmotion=null;d.playback={text:'谢谢你',emotion:'love'};c.update(d);c.applySnackMotion();assert.equal(renderer.emotion,'angry');
});

test('平台事件冷却在零时间起点也生效，不重复感谢同一观众',()=>{
 let now=0;const rules=new PlatformEventRules({now:()=>now}),engine=new Engine();const event={type:'follow',userId:'u',name:'观众'};rules.handle(event,'douyin',engine,{});now=1;rules.handle(event,'douyin',engine,{});assert.equal(engine.utterances.length,1);
});
