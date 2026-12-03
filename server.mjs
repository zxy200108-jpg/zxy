import {normalizeTimeline} from './public/word-subtitles.js';
import {DouyinAuth} from './lib/douyin-auth.mjs';
import {createHash} from 'node:crypto';
import {recoverReplyConfig} from './lib/config-recovery.mjs';
import http from 'node:http';
import { readFile, mkdir, stat, copyFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { Engine, validateConfig } from './lib/engine.mjs';
import voices from './voices.json' with { type: 'json' };
import { Storage, readSave } from './lib/storage.mjs';
import { Douyin } from './lib/douyin.mjs';
import {LivePlatforms} from './lib/live-platforms.mjs';
import { Replies } from './lib/replies.mjs';
import { Lounge } from './lib/lounge.mjs';
import { CloudVoice,validateVoiceSettings } from './lib/cloud-voice.mjs';
import { LoungeAvatar } from './lib/lounge-avatar.mjs';
import {Safety} from './lib/safety.mjs';
import {SnackRoom} from './lib/snack-room.mjs';
import {normalizePersona} from './lib/personas.mjs';
import {IdleChatter} from './lib/idle-chatter.mjs';
import {AvatarExpressionSettings} from './lib/avatar-expressions.mjs';
import {PlatformEventRules} from './lib/platform-event-rules.mjs';
import {GptSovitsLocal} from './lib/gpt-sovits-local.mjs';
import {ProgramRoom} from './lib/program-room.mjs';
import {ProgramAvatar} from './lib/program-avatar.mjs';
import {testProgramInteraction} from './lib/program-test.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const dataDir = path.resolve(process.env.FISH_DATA_DIR || path.join(root, 'data'));
const audioDir = path.join(dataDir, 'audio');
await mkdir(audioDir, { recursive: true });
await recoverReplyConfig(dataDir,process.env.FISH_PREVIOUS_DATA_DIR?[process.env.FISH_PREVIOUS_DATA_DIR]:[]);
const storage = new Storage(path.join(dataDir, 'session.json'));
let saved;
let recoveryWarning = '';
try {
  saved = await readSave(storage.filename);
  if (saved?.config?.title === '深海打工日记') saved.config.title = '肥鱼打工日记';
}
catch (error) {
  recoveryWarning = `存档读取失败：${error.message}`;
  await copyFile(storage.filename, storage.filename + `.invalid-${Date.now()}`).catch(() => {});
}
const safety=new Safety({dataDir});await safety.init();
let engine;
try { engine = new Engine({ saved,safety }); }
catch (error) {
  recoveryWarning = `存档配置无效：${error.message}`;
  await copyFile(storage.filename, storage.filename + `.invalid-${Date.now()}`).catch(() => {});
  engine = new Engine({safety});
}
if(!saved&&process.env.FISH_DEFAULT_PROGRAM==='1'){engine.config.sceneTheme='program';engine.state.broadcastMode='work';}
if (recoveryWarning) engine.log('error', '旧存档已保留备份', recoveryWarning);
for(const key of ['title','characterName','flowerNames'])if(safety.check(engine.config[key]).blocked)engine.config[key]=({title:'肥鱼打工日记',characterName:'小澜',flowerNames:'鲜花,玫瑰'})[key];
engine.state.subtitle=safety.output(engine.state.subtitle,{stage:'restore'});
for(const item of engine.skillQueue)item.name=safety.cleanName(item.name);
for(const key of ['gesture','patrolVisit','lastEvent'])if(engine.state[key]){engine.state[key].name=safety.cleanName(engine.state[key].name);if(engine.state[key].text&&safety.check(engine.state[key].text).blocked)engine.state[key].text='已拦截内容';}
const snack=new SnackRoom({saved:saved?.snack,safety});engine.snack=snack;
const program=new ProgramRoom({saved:saved?.program,safety,dataDir});await program.init();engine.program=program;
const programAvatar=await new ProgramAvatar({dataDir}).init();
const port = Number(process.env.PORT || 4318);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT 应为 1024～65535 的整数');
const peers = new Set();
let player = { id: '', until: 0 };
let playback = { text: '', emotion: 'focus', until: 0, level: 0 };
const safeAudio=new Map();
let subtitlePreviewUntil=0;
let persistenceError = '';
let closing = false;
let voiceInfo = { available: false, checking: true, message: '正在检测神经网络语音' };
const cloudVoice=new CloudVoice({dataDir,audioDir,edgeSpeech:neuralSpeech,edgeStatus:()=>voiceInfo});
await cloudVoice.init();
const gptLocal=new GptSovitsLocal({dataDir,root:process.env.FISH_GPT_SOVITS_ROOT||path.join(path.dirname(root),'voice')});
await gptLocal.init();
const renderVoice=cloudVoice.render.bind(cloudVoice);
cloudVoice.render=async(item,...args)=>{if(safety.check(item.text,{stage:'tts',record:true}).blocked)throw new Error('台词命中播出屏蔽规则，已停止合成');const result=await renderVoice(item,...args);if(safety.check(item.text,{stage:'tts',record:true}).blocked)throw new Error('台词已被新增规则拦截');safeAudio.set(result.url,safety.revision);while(safeAudio.size>500)safeAudio.delete(safeAudio.keys().next().value);return result;};
const programAudioWarmups=new Set();
const replies = new Replies(engine,{dataDir,onReply:async(item)=>{if(program.active(engine)&&player.until>Date.now()&&programAudioWarmups.size<2&&(item?.kind==='comment'||item?.kind==='superchat')){programAudioWarmups.add(item.id);getAudio(item).catch(error=>{item.speechPreparationError=String(error.message).slice(0,120);}).finally(()=>programAudioWarmups.delete(item.id));}await persist();broadcast();}});
await replies.init();
const idle=new IdleChatter({dataDir});await idle.init();idle.aiEnabled=Boolean(replies.client.config.enabled);
const avatarExpressions=new AvatarExpressionSettings({dataDir});await avatarExpressions.init();
const eventRules=new PlatformEventRules({dataDir});await eventRules.init();
function resetIdle(reason){idle.reset(reason);engine.utterances=engine.utterances.filter(item=>item.kind!=='idle');}
const lounge=new Lounge({dataDir,engine,safety,saved:saved?.lounge,onChange:()=>{persist().then(()=>broadcast());}});
await lounge.init();
const loungeAvatar=new LoungeAvatar({publicDir,dataDir,engine,mapping:()=>avatarExpressions.mapping.lounge});await loungeAvatar.init();
function afterModeChange(previous){
 if(previous===engine.state.broadcastMode)return;
 program.stop('切换场景，节目队列已清空');
 loungeAvatar.cue=null;
 lounge.stop('已切换到'+(engine.state.broadcastMode==='lounge'?'海底聊天点歌':'打工模式'));
 playback.until=0;replies.resetConversation();
}
let receiving=Promise.resolve(),eventTransactionActive=false;
function receiveEvent(event){const task=receiving.catch(()=>{}).then(()=>applyEventTransaction(event));receiving=task;return task;}
async function applyEventTransaction(event){const checkpoint={engine:structuredClone(engine.serialize()),utterances:structuredClone(engine.utterances),logs:structuredClone(engine.logs),sequence:engine.sequence,snack:structuredClone(snack.serialize()),program:structuredClone(program.serialize()),programQueue:structuredClone(program.queue),programCurrent:structuredClone(program.current),programMedia:program.media,programDelivery:structuredClone(program.delivery),programIdle:program.idle?structuredClone(program.idle):null,programLastGift:program.lastGift?structuredClone(program.lastGift):null,programHeartEffect:program.heartEffect?structuredClone(program.heartEffect):null,programLastHeart:program.lastHeartEffect?structuredClone(program.lastHeartEffect):null,programHeartEvents:[...(program.heartEvents||[])],eventRuleTimes:new Map(eventRules.last),templateIndices:new Map(eventRules.templateIndices),fanTriggers:new Map(program.fanTriggers),playback:structuredClone(playback),snackCue:snack.cue?structuredClone(snack.cue):null,snackCard:snack.card?structuredClone(snack.card):null};eventTransactionActive=true;engine.eventCommit=new Promise(resolve=>engine.releaseEventCommit=resolve);const enqueue=replies.enqueue,deferred=[];replies.enqueue=e=>{deferred.push(e);return true;};let success=false;try{const result=await applyReceivedEvent(event);success=true;return result;}catch(error){const restored=new Engine({saved:checkpoint.engine,safety});Object.assign(engine,{state:restored.state,config:restored.config,skillQueue:restored.skillQueue,recentEventIds:restored.recentEventIds,utterances:checkpoint.utterances,logs:checkpoint.logs,sequence:checkpoint.sequence});const restoredSnack=new SnackRoom({saved:checkpoint.snack,safety}),restoredProgram=new ProgramRoom({saved:checkpoint.program,safety,dataDir});Object.assign(snack,restoredSnack);Object.assign(program,restoredProgram,{queue:checkpoint.programQueue,current:checkpoint.programCurrent,media:checkpoint.programMedia,delivery:checkpoint.programDelivery,idle:checkpoint.programIdle,lastGift:checkpoint.programLastGift,heartEffect:checkpoint.programHeartEffect,lastHeartEffect:checkpoint.programLastHeart,heartEvents:checkpoint.programHeartEvents,fanTriggers:checkpoint.fanTriggers});eventRules.last=checkpoint.eventRuleTimes;eventRules.templateIndices=checkpoint.templateIndices;playback=checkpoint.playback;snack.cue=checkpoint.snackCue;snack.card=checkpoint.snackCard;throw error;}finally{eventTransactionActive=false;replies.enqueue=enqueue;engine.releaseEventCommit?.();engine.eventCommit=null;engine.releaseEventCommit=null;if(success)for(const e of deferred)enqueue.call(replies,e);broadcast();}}
async function applyReceivedEvent(event) {
  event={...event,name:safety.cleanName(event.name)};
  if(['room_stats','live_end'].includes(event.type)){replies.attention.observe(event);if(event.type==='live_end'&&event.source!=='test'){replies.resetConversation();engine.utterances=[];program.stop('平台已下播');lounge.stop('平台已下播');engine.state.running=false;playback.until=0;idle.reset('平台已下播');engine.log('system','平台已下播','已暂停节目、语音与自动接话');await persist(true);}broadcast();return {duplicate:false};}
  const previous=engine.state.broadcastMode;
  const result=engine.event({...event,managedReply:event.type==='comment'});
  if(result.blocked){replies.histories.delete(event.userId||event.name||'anonymous');return result;}
  if(!result.duplicate){replies.attention.observe(event);try{const memoryResult=await replies.memory.observe(event);if(memoryResult.forgotten){replies.attention.forget(event.userId);replies.resetConversation();engine.utterances=engine.utterances.filter(x=>x.kind!=='comment'&&x.kind!=='superchat');playback.until=0;engine.say('好，我已经删除你的聊天记忆，之后也不会继续记录。','happy',3);await persist(true);broadcast();return {...result,forgotten:true};}}catch(error){replies.memory.error='观众记忆保存失败：'+error.message;engine.log('error','观众记忆未保存',error.message);}if(['comment','gift','enter','follow','member','superchat'].includes(event.type))resetIdle('收到互动，优先接话');afterModeChange(previous);const avatarHandled=loungeAvatar.handle(event);let replyHandled=false;if(event.type==='comment'&&!(engine.config.sceneTheme==='snack'&&engine.state.broadcastMode!=='lounge')){const match=/^(?:换|切换)(?:人设)?[\s：:]*(.+)$/.exec(event.text.trim()),selected=match&&normalizePersona(match[1]);if(selected){await replies.configure({persona:selected});engine.utterances=[];playback.until=0;engine.say('已切换为'+selected+'，继续陪你聊。','happy',3);replyHandled=true;}}const performed=program.active(engine)&&program.items.some(x=>x.enabled!==false&&((event.type==='follow'&&x.trigger==='follow')||(event.type==='member'&&x.trigger==='fanclub')));const platformHandled=performed||eventRules.handle(event,platform.provider,engine,replies);const handled=replyHandled||platformHandled||snack.handle(event,engine)||avatarHandled||lounge.handle(event);if(event.type==='comment'&&!handled)replies.enqueue(event);}
  if(!result.duplicate){program.handle(event,engine);if(event.type==='comment'&&program.active(engine))program.lastReply={name:event.name,text:event.text};await persist(true);broadcast();}
  return result;
}
const platform = new LivePlatforms({root,dataDir,handle:receiveEvent,onChange:()=>broadcast(),onSwitch:()=>{replies.attention.reset();replies.resetConversation();engine.utterances=[];playback.until=0;}});
await platform.init().catch(()=>{platform.state.state='error';platform.state.message='抖音设置读取失败，请检查本地配置文件';broadcast();});
var douyinAuth=new DouyinAuth({root,dataDir,onChange:()=>broadcast(),onCookie:async cookie=>{const reconnect=platform.provider==='douyin'&&['connected','connecting','reconnecting'].includes(platform.state.state);await platform.dy.configure({cookie});if(reconnect)await platform.dy.connectReady();}});
if(!platform.hasGiftProfiles&&saved?.config?.flowerNames){platform.profiles.douyin.switchNames=saved.config.flowerNames.split(/[,，]/).filter(Boolean);await platform.save();}
if(platform.switchNames?.length)engine.config.flowerNames=platform.switchNames.join(',');
engine.giftBindings=()=>({map:platform.profile.map,switchNames:platform.switchNames,provider:platform.provider});

function neuralSpeech(payload) {
  return new Promise((resolve, reject) => {
    const executable = process.env.FISH_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const child = spawn(executable, [path.join(root, 'lib', 'tts.py')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', settled = false;
    const finish = (err, result) => { if (settled) return; settled = true; clearTimeout(timeout); err ? reject(err) : resolve(result); };
    const timeout = setTimeout(() => { child.kill(); finish(new Error('在线语音生成超时，请检查网络')); }, payload.interactive?25000:35000);
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', error => finish(error));
    child.stdin.on('error', error => finish(error));
    child.on('close', code => {
      if (code !== 0) return finish(new Error(stderr.trim() || '神经网络语音不可用，请运行 setup-audio.cmd'));
      try { finish(null, JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || 'null')); }
      catch { finish(new Error('本地语音输出格式无效')); }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

neuralSpeech({ action: 'check' }).then(() => {
  voiceInfo = { available: true, checking: false, message: 'Edge 神经网络女声 · 需联网', provider: 'edge-neural' };
}).catch(error => { voiceInfo = { available: false, checking: false, message: error.code === 'ENOENT' ? '语音依赖未安装，请运行 setup-audio.cmd' : error.message }; });

function snapshot() { return { ...engine.view(), snack:snack.view(), program:program.view(), programAvatar:programAvatar.view(), lounge:lounge.view(), loungeAvatar:loungeAvatar.view(), playback: playback.until > Date.now() ? playback : { text: '', emotion: 'focus', until: 0, level: 0 }, system: { app: 'fish-shift-workbench', version: '0.7.4', build: '20261111-programfix1', connection: 'local', subtitlePreview:Date.now()<subtitlePreviewUntil,douyinConnected: platform.state.state==='connected', douyin:{...platform.view(),login:douyinAuth?.view()}, replies:replies.view(), idle:idle.view(), avatarExpressions:avatarExpressions.view(), eventRules:eventRules.view(), voice: cloudVoice.health(), persistenceError, playerActive: player.until > Date.now(),systemSpeechFallback:{active:false,message:''} } }; }
function safeSnapshot(){
 const scrub=(value,key='')=>Array.isArray(value)?value.map(x=>scrub(x,key)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,scrub(v,k)])):typeof value==='string'&&['text','name','viewer','subtitle','title','detail','characterName','message','lastError','error','heart','beer','candy','sunglasses','switch'].includes(key)?safety.output(value,{stage:'public-view',record:false}):value;
 return {...scrub(snapshot()),safety:safety.view()};
}
function broadcast() {
  const payload = `data: ${JSON.stringify(safeSnapshot())}\n\n`;
  if(eventTransactionActive)return;for (const peer of peers) {
    if (peer.destroyed || peer.writableLength > 256 * 1024) { peers.delete(peer); peer.destroy(); }
    else peer.write(payload);
  }
}
async function persist(strict=false) {
  if(eventTransactionActive&&!strict)return;
  try { await storage.save({...engine.serialize(),snack:snack.serialize(),program:program.serialize(),lounge:lounge.serialize()}); persistenceError = ''; }
  catch (error) { persistenceError = error.message; console.error('存档失败：', error.message);if(strict)throw error; }
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
async function body(req,limit=16384) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('请使用 application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if(size>limit)throw Error('请求超过 '+Math.ceil(limit/1024)+'KB');
    chunks.push(chunk);
  }
  const content = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(content); } catch { throw new Error('JSON 格式不正确'); }
}
async function getAudio(item, settings = engine.config) {
  if(safety.check(item.text,{stage:'tts',record:true}).blocked)throw new Error('台词命中播出屏蔽规则，已停止合成');
  const started=Date.now();const result=await cloudVoice.render(item,{...settings});
  if(program.active(engine)){item.speechTiming={...(item.speechTiming||{}),ttsMs:item.speechTiming?.ttsMs??Date.now()-started,readyAt:item.speechTiming?.readyAt??Date.now(),cached:result.cached===true};}
  if(safety.check(item.text,{stage:'tts',record:true}).blocked)throw new Error('台词已被新增规则拦截');
  safeAudio.set(result.url,safety.revision);return result;
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.webm': 'video/webm', '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ico': 'image/x-icon' };
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    // 仅接受本机 Host；拒绝第三方网页跨源控制本地工作台。
    const expected = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    if (!expected.has(req.headers.host)) return json(res, 403, { error: 'Host 不匹配' });
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if(eventTransactionActive&&(req.method==='POST'||['/api/state','/api/speech','/api/playback'].includes(url.pathname)))await receiving;
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, safeSnapshot());
    if(req.method==='GET'&&url.pathname==='/api/program')return json(res,200,program.view());
    if(req.method==='GET'&&url.pathname==='/api/program/avatar')return json(res,200,programAvatar.view());
    if(['GET','HEAD'].includes(req.method)&&url.pathname==='/api/program/avatar/model.vrm'){
      if(!programAvatar.model)return json(res,404,{error:'尚未导入 VRM 模型'});const info=await stat(programAvatar.filename);res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':info.size,'Cache-Control':'no-cache'});if(req.method==='HEAD')return res.end();const stream=createReadStream(programAvatar.filename);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
    }
    if(['GET','HEAD'].includes(req.method)&&url.pathname.startsWith('/api/program/media/')){
      const media=await program.mediaFile(url.pathname.slice('/api/program/media/'.length));let start=0,end=media.size-1;const range=req.headers.range;
      if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+media.size});return res.end();}if(!m[1])start=Math.max(0,media.size-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=media.size){res.writeHead(416,{'Content-Range':'bytes */'+media.size});return res.end();}}
      res.writeHead(range?206:200,{'Content-Type':path.extname(media.filename)==='.webm'?'video/webm':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':'no-store',...(range?{'Content-Range':`bytes ${start}-${end}/${media.size}`}:{})});if(req.method==='HEAD')return res.end();const stream=createReadStream(media.filename,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
    }
    if(req.method==='GET'&&url.pathname==='/api/safety')return json(res,200,safety.settings());
    if(req.method==='GET'&&url.pathname==='/api/avatar/expressions')return json(res,200,avatarExpressions.view());
    if(req.method==='GET'&&url.pathname==='/api/event-rules')return json(res,200,eventRules.view());
    if(req.method==='GET'&&url.pathname==='/api/gpt-sovits/references')return json(res,200,{references:await gptLocal.references().catch(()=>[]),service:gptLocal.view()});
    if(req.method==='GET'&&url.pathname==='/api/gpt-sovits/voices'){const library=await gptLocal.library(),chosen=await gptLocal.selected().catch(()=>null);return json(res,200,{...library,settings:chosen?gptLocal.voiceSettings(chosen):{}});}
    if(req.method==='GET'&&url.pathname==='/api/gpt-sovits/service')return json(res,200,{ok:true,service:await gptLocal.check(cloudVoice.config.gptSovitsUrl)});
    if(req.method==='GET'&&url.pathname==='/api/gpt-sovits/cache')return json(res,200,{ok:true,cache:await cloudVoice.cacheStats()});
    if(req.method==='GET'&&url.pathname==='/api/gpt-sovits/reference'){
      const ref=await gptLocal.getRefAudio(url.searchParams.get('profile')||'',url.searchParams.get('ref')||''),info=await stat(ref.filename);
      res.writeHead(200,{'Content-Type':mime[path.extname(ref.filename).toLowerCase()]||'audio/wav','Content-Length':info.size,'Cache-Control':'no-store'});return createReadStream(ref.filename).pipe(res);
    }
    if(req.method==='GET'&&url.pathname==='/api/safety/songs'){
      await lounge.refresh();const items=[];for(const song of lounge.library){const track=lounge.tracks.get(song.id);items.push({id:song.id,title:song.title,blocked:Boolean(song.blocked),approved:Boolean(track.safetyApproved),...safety.reviewInfo(track)});}return json(res,200,{items});
    }
    if(req.method==='GET'&&url.pathname==='/api/lounge/avatar/catalog')return json(res,200,{items:loungeAvatar.items});
    if(req.method==='GET'&&url.pathname==='/api/lounge/avatar/core.js'){
      const bytes=await loungeAvatar.core();res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-cache','Content-Length':bytes.length});return res.end(bytes);
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, ...snapshot().system });
    if (req.method === 'GET' && url.pathname === '/api/douyin') return json(res, 200, platform.view());
    if(req.method==='GET'&&url.pathname==='/api/viewer-memory')return json(res,200,{settings:replies.memory.view(),viewers:replies.memory.list()});
    if(req.method==='GET'&&url.pathname==='/api/room-attention')return json(res,200,replies.attention.view());
    if(req.method==='GET'&&url.pathname==='/api/idle')return json(res,200,idle.view());
    if (req.method === 'GET' && url.pathname === '/api/llm') return json(res,200,replies.view());
    if (req.method === 'GET' && url.pathname === '/api/voices') return json(res, 200, {voices});
    if (req.method === 'GET' && url.pathname === '/api/cloud-voice') return json(res,200,cloudVoice.view());
    if(req.method==='GET'&&url.pathname==='/api/interactions/status'){const gifts=engine.utterances.filter(x=>x.kind==='gift'),repliesList=engine.utterances.filter(x=>x.kind==='comment');return json(res,200,{capture:platform.view(),replies:replies.view().delivery,program:program.view().delivery,speech:{giftCreated:gifts.length,giftPlayed:gifts.filter(x=>x.spokenAt&&!x.deliveryFailed).length,giftFailed:gifts.filter(x=>x.deliveryFailed).length,commentCreated:repliesList.length,commentPlayed:repliesList.filter(x=>x.spokenAt&&!x.deliveryFailed).length,playerActive:player.until>Date.now()},window:'当前会话最近96条语音；接收计数为当前进程累计'});}
    if(req.method==='GET'&&url.pathname==='/api/diagnostics'){
      const state=snapshot(),dy=state.system.douyin,voice=state.system.voice,repliesView=state.system.replies;
      res.setHeader('Content-Disposition','attachment; filename="fish-diagnostics.json"');
      return json(res,200,{at:new Date().toISOString(),version:state.system.version,build:state.system.build,platform:process.platform,arch:process.arch,node:process.version,running:engine.state.running,broadcastMode:engine.state.broadcastMode,playerActive:state.system.playerActive,
       douyin:{state:dy.state,dependency:dy.dependency,networkMode:dy.networkMode,transport:dy.transport,received:dy.received,duplicates:dy.duplicates,reconnects:dy.reconnects,lastEventAt:dy.lastEventAt,lastHeartbeatAt:dy.lastHeartbeatAt,giftDiagnostics:dy.giftDiagnostics,roomIdentity:dy.roomIdentity||null,recovery:dy.recovery||null,eventCapabilities:dy.eventCapabilities||[]},
       replies:{enabled:repliesView.enabled,hasKey:repliesView.hasKey,verified:repliesView.verified,delivery:repliesView.delivery?Object.fromEntries(Object.entries(repliesView.delivery).filter(([key])=>!['message','recent'].includes(key))):{}},
       voice:{provider:voice.provider,selectedVoice:engine.config.voiceName,available:voice.available,checking:voice.checking,cloudConfigured:voice.cloud?.configured,cloudVerified:voice.cloud?.verified},persistenceHealthy:!persistenceError});
    }
    if (req.method==='GET'&&url.pathname==='/api/lounge')return json(res,200,lounge.view());
    if (req.method==='GET'&&url.pathname.startsWith('/api/lounge/audio/')){
      const id=url.pathname.slice('/api/lounge/audio/'.length),track=lounge.tracks.get(id);if(!track)return json(res,404,{error:'歌曲不存在'});
      if(!await safety.approved(track)){track.safetyApproved=false;lounge.enforceSafety();broadcast();return json(res,403,{error:'该音频未通过播出审核，已停止播放'});}
      const s=await stat(track.filename),range=req.headers.range;let start=0,end=s.size-1;
      if(range){const m=range.match(/^bytes=(\d*)-(\d*)$/);if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end();}
       if(!m[1])start=Math.max(0,s.size-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
       if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=s.size){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end();}}
      res.writeHead(range?206:200,{'Content-Type':mime[path.extname(track.filename).toLowerCase()]||'audio/mpeg','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${s.size}`}:{})});
      const stream=createReadStream(track.filename,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/export') {
      res.setHeader('Content-Disposition', 'attachment; filename="fish-shift-session.json"');
      return json(res, 200, engine.serialize());
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`retry: 1500\ndata: ${JSON.stringify(safeSnapshot())}\n\n`);
      peers.add(res);
      req.on('close', () => peers.delete(res));
      return;
    }
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && ![...expected].some(host => origin === `http://${host}`)) return json(res, 403, { error: '跨源请求已拒绝' });
      if(url.pathname==='/api/program/avatar/upload'){await programAvatar.upload(req,url.searchParams.get('name'));broadcast();return json(res,200,programAvatar.view());}
      if(url.pathname==='/api/program/upload'){const item=await program.upload(req,url.searchParams.get('name'));broadcast();return json(res,200,{ok:true,item});}
      if(url.pathname==='/api/lounge/upload'){
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>30*1024*1024)throw new Error('单文件不能超过30MB');chunks.push(chunk);}
        await lounge.importFile(url.searchParams.get('name'),Buffer.concat(chunks));return json(res,200,{ok:true,library:lounge.library});
      }
      if(url.pathname==='/api/gpt-sovits/upload'){
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>50*1024*1024)throw new Error('参考文件不能超过50MB');chunks.push(chunk);}
        const header=value=>{try{return decodeURIComponent(String(value||''));}catch{throw new Error('上传字段编码错误');}};
        const useNow=req.headers['x-voice-use-now']==='true',result=await gptLocal.upload({bytes:Buffer.concat(chunks),filename:header(req.headers['x-voice-filename']),name:header(req.headers['x-voice-name']),promptText:header(req.headers['x-voice-text']),language:header(req.headers['x-voice-language']),startSeconds:req.headers['x-voice-start'],durationSeconds:req.headers['x-voice-duration'],activate:useNow});
        if(useNow){await gptLocal.start(cloudVoice.config.gptSovitsUrl);const settings=gptLocal.voiceSettings(result.selected);await cloudVoice.configure({...settings,provider:'gpt-sovits'});}
        broadcast();return json(res,200,{ok:true,profileId:result.profileId,refId:result.refId,duration:result.duration,message:useNow?'新音色已保存并启用，GPT-SoVITS 正在启动。':'音色已保存在本机音色库。'});
      }
      const input = await body(req,url.pathname==='/api/event-rules'?96*1024:16384);
      if(url.pathname==='/api/viewer-memory/settings'){await replies.memory.configure(input);broadcast();return json(res,200,{ok:true,settings:replies.memory.view()});}
      if(url.pathname==='/api/viewer-memory/forget'){await replies.memory.forget(input.key);replies.attention.forget(input.key.slice(input.key.indexOf(':')+1));replies.resetConversation();engine.utterances=engine.utterances.filter(x=>x.kind!=='comment'&&x.kind!=='superchat');playback.until=0;await persist(true);broadcast();return json(res,200,{ok:true});}
      if(url.pathname==='/api/douyin/recover'){await platform.dy.recoverPending();broadcast();return json(res,200,{ok:true,recovery:platform.dy.inbox.view()});}
      if(url.pathname==='/api/program/avatar/motion'){await programAvatar.command(String(input.action||''));broadcast();return json(res,200,programAvatar.view());}
      if(url.pathname==='/api/program/avatar/settings'){await programAvatar.configure(input);broadcast();return json(res,200,programAvatar.view());}
      if(url.pathname==='/api/program/test')return json(res,200,await testProgramInteraction(input,{program,engine,platform}));
      if(url.pathname==='/api/program/settings'){program.configure(input);await persist();broadcast();return json(res,200,{ok:true,program:program.view()});}
      if(url.pathname==='/api/program/control'){
        if(input.action==='activate'){const previous=engine.state.broadcastMode;engine.configure({sceneTheme:'program'});engine.setBroadcastMode('work');afterModeChange(previous);playback.until=0;replies.resetConversation();resetIdle('进入节目单场景');}
        else if(input.action==='play'){if(!program.active(engine))throw new Error('请先进入节目单场景');program.enqueue(input.id,'场控','manual');}
        else if(input.action==='skip'){program.current=null;}else if(input.action==='stop')program.stop();else throw new Error('节目控制无效');await persist();broadcast();return json(res,200,{ok:true,program:program.view()});
      }
      if(url.pathname==='/api/program/progress'){if(player.id!==input.playerId||player.until<Date.now())return json(res,409,{error:'音频播放权已过期'});if(program.active(engine)&&engine.state.running)program.report(input);broadcast();return json(res,200,{ok:true});}
      if(url.pathname==='/api/gpt-sovits/cache'){
        if(player.until>Date.now()||playback.until>Date.now())return json(res,409,{error:'语音正在播放，请停止播放后再清理合成缓存'});
        const cache=await cloudVoice.clearCache();broadcast();return json(res,200,{ok:true,cache});
      }else if(url.pathname==='/api/safety/settings'){
        await safety.configure(input);replies.resetConversation();engine.utterances=[];playback.until=0;safeAudio.clear();await lounge.refresh();lounge.enforceSafety();broadcast();return json(res,200,{ok:true,safety:safety.settings()});
      }else if(url.pathname==='/api/safety/approve'||url.pathname==='/api/safety/revoke'){
        const track=lounge.tracks.get(input.id);if(!track)throw new Error('歌曲不存在，请刷新歌库');if(url.pathname.endsWith('/approve'))await safety.approve(track,input);else await safety.revoke(track);await lounge.refresh();lounge.enforceSafety();broadcast();return json(res,200,{ok:true});
      }else if(url.pathname==='/api/lounge/avatar/status'){
        loungeAvatar.report(input);return json(res,200,{ok:true});
      }else if(url.pathname==='/api/lounge/avatar'){
        if(input.action==='reset')loungeAvatar.trigger('preset:normal');
        else loungeAvatar.trigger(input.id);
        broadcast();return json(res,200,{ok:true,...loungeAvatar.view()});
      }else if(url.pathname==='/api/snack/settings'){
        snack.configure(input);resetIdle('场景人设已更新');replies.resetConversation();await persist();broadcast();return json(res,200,{ok:true,snack:snack.view()});
      }else if(url.pathname==='/api/idle/settings'){
        const settings=await idle.configure(input);resetIdle(settings.enabled?'已开启冷场接话':'主动聊天已关闭');broadcast();return json(res,200,{ok:true,settings:idle.view()});
      }else if(url.pathname==='/api/persona/template'){
        const templates=await replies.client.personaSettings.configure(input);replies.resetConversation();resetIdle('人设话术已更新');broadcast();return json(res,200,{ok:true,templates});
      }else if(url.pathname==='/api/persona/settings'){
        if(typeof input.persona!=='string')throw new Error('请选择人设话术');await replies.configure({persona:input.persona});resetIdle('回复人设已切换');if(!(engine.config.sceneTheme==='snack'&&engine.state.broadcastMode!=='lounge')){engine.utterances=[];playback.until=0;}await persist();broadcast();return json(res,200,{ok:true,persona:replies.client.config.persona});
      }else if(url.pathname==='/api/snack/draw'){
        snack.draw('场控');await persist();broadcast();return json(res,200,{ok:true,snack:snack.view()});
      }else if(url.pathname==='/api/avatar/expressions'){
        const settings=await avatarExpressions.configure(input.mapping||input);broadcast();return json(res,200,{ok:true,...settings});
      }else if(url.pathname==='/api/event-rules'){
        if(input.provider!==platform.provider)throw new Error('请先切换到要编辑的平台');for(const row of Object.values(input.rules||{}))if(typeof row.template==='string'&&safety.check(row.template,{stage:'event-template'}).blocked)throw new Error('感谢模板命中播出屏蔽规则');const settings=await eventRules.configure(input.provider,input.rules);broadcast();return json(res,200,{ok:true,...settings});
      }else if(url.pathname==='/api/gpt-sovits/service'){
        if(input.action==='start')return json(res,200,{ok:true,service:await gptLocal.start(cloudVoice.config.gptSovitsUrl)});if(input.action==='stop')return json(res,200,{ok:true,service:await gptLocal.stop()});if(input.action==='check')return json(res,200,{ok:true,service:await gptLocal.check(cloudVoice.config.gptSovitsUrl)});throw new Error('GPT-SoVITS 引擎操作无效');
      }else if(url.pathname==='/api/gpt-sovits/profile'){
        const selected=await gptLocal.updateProfile(input.profile,input.ref,input.params||{}, {activate:input.activate!==false}),settings=gptLocal.voiceSettings(selected);
        if(input.activate!==false){const configured=await cloudVoice.configure({...settings,provider:'gpt-sovits'});broadcast();return json(res,200,{ok:true,profile:selected.profile.id,ref:selected.ref.id,settings:configured});}
        return json(res,200,{ok:true,profile:selected.profile.id,ref:selected.ref.id,settings:await gptLocal.library()});
      }else if(url.pathname==='/api/gpt-sovits/preview'){
        const text=input.text??'大家好呀，我是大肥鱼，今天也在这儿陪你聊天。';if(typeof text!=='string'||!text.trim()||text.length>200)throw new Error('试听台词需要1～200字');if(safety.check(text,{stage:'voice-test',record:true}).blocked)throw new Error('试听台词命中直播屏蔽规则，未合成');
        const selected=await gptLocal.selected(input.profile,input.ref),settings=gptLocal.voiceSettings(selected,input.params||selected.profile.params),configOverrides=validateVoiceSettings({...settings,provider:'gpt-sovits'},cloudVoice.config);
        const result=await cloudVoice.render({text,emotion:'happy'},engine.config,{strict:true,provider:'gpt-sovits',force:true,configOverrides});broadcast();return json(res,200,{ok:true,...result});
      }else if(url.pathname==='/api/cloud-voice/settings'){
        const settings=await cloudVoice.configure(input);broadcast();return json(res,200,{ok:true,settings});
      }else if(url.pathname==='/api/cloud-voice/test'){
        const text=input.text??'哎呀，今天本鱼的声音终于不用打卡上班了！来海底坐坐，咱们边摸鱼边聊天。';
        if(safety.check(text,{stage:'voice-test',record:true}).blocked)throw new Error('试听文本命中直播屏蔽规则，未合成');
        if(typeof text!=='string'||!text.trim()||text.length>200)throw new Error('试听文本需要1～200字');
        try{const configOverrides=input.provider==='gpt-sovits'&&input.gptSettings?validateVoiceSettings({...input.gptSettings,provider:'gpt-sovits'},cloudVoice.config):undefined;const result=await cloudVoice.render({text,emotion:input.emotion||'happy'},engine.config,{strict:true,provider:input.provider==='gpt-sovits'?'gpt-sovits':'volcengine',force:true,configOverrides});broadcast();return json(res,200,{ok:true,...result});}
        catch(error){broadcast();throw error;}
      }else if (url.pathname === '/api/broadcast-mode') {
        const previous=engine.state.broadcastMode;engine.setBroadcastMode(input.mode);afterModeChange(previous);await persist();broadcast();return json(res,200,{ok:true,mode:engine.state.broadcastMode});
      } else if(url.pathname==='/api/lounge/refresh'){await lounge.refresh();broadcast();return json(res,200,{ok:true,library:lounge.library});
      } else if(url.pathname==='/api/lounge/control'){
        if(input.action==='stop')lounge.stop();else if(input.action==='next')lounge.next();else if(input.action==='request'){
          if(safety.autoReview)await lounge.refresh();const query=String(input.query||'').trim();if(!query||query.length>100)throw new Error('歌名需要1至100字');lounge.handle({type:'comment',name:'场控',userId:'controller',controller:true,text:'点歌 '+query});
        }else throw new Error('点歌控制无效');await persist();broadcast();return json(res,200,{ok:true});
      } else if(url.pathname==='/api/lounge/progress'){
        if(player.id!==input.playerId||player.until<Date.now())return json(res,409,{error:'音频播放权已过期'});
        if(engine.state.broadcastMode==='lounge'&&engine.state.running&&engine.state.mode!=='dancing')lounge.report(input);
        return json(res,200,{ok:true});
      } else if (url.pathname === '/api/llm/profiles') {
        const settings=await replies.manageProfile(input);resetIdle('大模型配置已切换');engine.utterances=[];playback.until=0;await persist();broadcast();return json(res,200,{ok:true,settings});
      } else if (url.pathname === '/api/llm/settings') {
        const settings=await replies.configure(input);resetIdle('回复配置已更新');broadcast();return json(res,200,{ok:true,settings});
      } else if(url.pathname === '/api/llm/test') {
        const result=await replies.test(input);broadcast();return json(res,200,{ok:true,...result});
      } else if(url.pathname === '/api/llm/models') {
        return json(res,200,{models:await replies.client.models()});
      } else if (url.pathname === '/api/douyin/settings') {
        if(input.giftMap&&Object.values(input.giftMap).flat().some(value=>safety.check(value,{stage:'gift-settings',record:true}).blocked))throw new Error('礼物名称命中播出屏蔽规则');
        const result=await platform.configure(input);engine.config.flowerNames=platform.switchNames.join(',');broadcast();return json(res,200,{ok:true,platform:result});
      } else if(url.pathname === '/api/douyin/login') {
        if(['browser','dom'].includes(platform.dy.config.captureMode)){if(!platform.dy.focusCollector())await platform.dy.connectReady();return json(res,200,{ok:true,login:{state:platform.dy.view().authStatus==='session-present'?'ready':'waiting',message:platform.dy.view().authStatus==='session-present'?'采集窗口已登录，无需重复扫码':'请在刚打开的采集窗口完成一次扫码；浏览器与文字模式共用登录'}});}return json(res,200,{ok:true,login:douyinAuth.start()});
      } else if(url.pathname === '/api/douyin/connect') {
        return json(res,200,{ok:true,platform:await platform.connectReady()});
      } else if(url.pathname === '/api/douyin/disconnect') {
        platform.disconnect();return json(res,200,{ok:true});
      } else if(url.pathname === '/api/douyin/check') {
        await platform.check();return json(res,200,{ok:true,platform:platform.view()});
      } else if(url.pathname === '/api/douyin/test') {
        return json(res,200,{ok:true,...await platform.ingest(input,'test')});
      } else if (url.pathname === '/api/player') {
        if (typeof input.id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.id)) throw new Error('播放器 ID 无效');
        if (input.action === 'release') {
          if (player.id === input.id) { player = { id: '', until: 0 }; playback.until = 0; }
          return json(res, 200, { ok: true });
        }
        if (player.until > Date.now() && player.id !== input.id) return json(res, 409, { error: '另一个页面正在播放语音，请先在该页关闭语音' });
        if(input.speechPending!==undefined&&(!Number.isInteger(input.speechPending)||input.speechPending<0||input.speechPending>65))throw new Error('语音队列数量无效');
        player = { id: input.id, until: Date.now() + 10000,speechPending:input.speechPending??(player.id===input.id?player.speechPending||0:0) };
        return json(res, 200, { ok: true });
      } else if (url.pathname === '/api/meter') {
        if (player.id !== input.playerId || player.until < Date.now()) return json(res, 409, { error: '音频播放权已过期' });
        if (typeof input.level !== 'number' || !Number.isFinite(input.level)) throw new Error('音量数据无效');
        playback.level = Math.max(0, Math.min(1, input.level));playback.sampledAt=Date.now();broadcast();
        return json(res, 200, { ok: true });
      } else if (url.pathname === '/api/speech/ack') {
        if(player.id!==input.playerId||player.until<Date.now())return json(res,409,{error:'音频播放权已过期'});const item=engine.utterances.find(x=>x.id===input.id);if(item){item.spokenAt=Date.now();if(input.failed){item.deliveryFailed=true;engine.log('audio-error','本句语音未播出',item.viewer||item.kind||'语音');}replies.confirmSpeech(item);}await persist(true);broadcast();return json(res,200,{ok:true});
      } else if (url.pathname === '/api/playback') {
        if (player.id !== input.playerId || player.until < Date.now()) return json(res, 409, { error: '语音播放权已过期' });
        const item = engine.utterances.find(item => item.id === input.id);
        if (input.id === null) playback.until = 0;
        else {
          if (!item) throw new Error('这条台词已过期');
          if(safety.check(item.text,{stage:'playback',record:true}).blocked)throw new Error('这条台词已被播出防护拦截');
          const duration = Number(input.duration);
          if (!Number.isFinite(duration) || duration <= 0 || duration > 120) throw new Error('音频时长无效');
          if(program.active(engine)){item.playbackStartedAt=Date.now();item.speechTiming={...(item.speechTiming||{}),generatedToPlaybackMs:Math.max(0,Date.now()-Date.parse(item.at)),receivedToPlaybackMs:item.conversation?.receivedAt?Math.max(0,Date.now()-item.conversation.receivedAt):null};const row=replies.recent.find(x=>x.id===item.id);if(row)row.speechTiming={...item.speechTiming};}
          const offset=Math.min(duration,Math.max(0,Number(input.offset)||0));playback = { id:item.id,text:item.text,emotion:item.emotion,timeline:normalizeTimeline(item.text,input.timeline),startedAt:Date.now()-offset*1000,until:Date.now()+(duration-offset)*1000,level:0 };
        }
        broadcast();
        return json(res, 200, { ok: true });
      } else if (url.pathname === '/api/command') {
        resetIdle('场控操作后重新等待');
        if (input.action === 'preview-subtitle')subtitlePreviewUntil=Date.now()+12000;
        else if (input.action === 'start') engine.start();
        else if (input.action === 'pause') { engine.pause(); playback.until = 0; }
        else if (input.action === 'set-salary') engine.setSalary(input.value);
        else if (input.action === 'slack') engine.slack('场控');
        else if (input.action === 'patrol') engine.patrol();
        else if (input.action === 'return') {
          engine.state.mode = 'working'; engine.state.modeRemaining = 0; engine.state.emotion = 'focus';
          engine.state.gesture = null; engine.state.hammer = null; engine.state.smash = null;if(program.active(engine))program.stop('场控恢复待机');
          engine.state.dance = null;
          engine.skillQueue=[];
          engine.log('system', '场控叫回工作', '已结束当前动作');
        } else if (input.action === 'reset') {
          await storage.backup({...engine.serialize(),snack:snack.serialize(),program:program.serialize(),lounge:lounge.serialize()});replies.resetConversation();playback.until=0;player.speechPending=0;eventRules.last.clear();lounge.stop('已开启新的一场');engine.reset();snack.reset();program.reset();
        } else throw new Error('未知控制动作');
      } else if (url.pathname === '/api/events') {
        const result = await receiveEvent(input);
        if (result.duplicate) return json(res, 200, { ok: true, duplicate: true });
        if(result.blocked){broadcast();return json(res,200,{ok:true,blocked:true});}if(result.forgotten)return json(res,200,{ok:true,forgotten:true});
      } else if (url.pathname === '/api/config') {if(input.bgmTrack==='local'&&!lounge.library.some(x=>x.approved&&!x.blocked))throw new Error('请先导入本地音乐，在歌曲播出审核中试听并确认直播使用权限');const previousTheme=engine.config.sceneTheme;engine.configure(input);resetIdle('场景配置已更新');if(previousTheme!==engine.config.sceneTheme){program.stop('场景已切换');playback.until=0;replies.resetConversation();}if(input.flowerNames!==undefined)await platform.setSwitchNames(input.flowerNames);}
      else if (url.pathname === '/api/voice-preview') {
        const settings=input.voiceName?validateConfig({voiceName:input.voiceName,voicePitch:0,speechRate:0},engine.config):engine.config;
        if(input.voiceName){
          const sample=path.join(publicDir,'voice-samples',settings.voiceName+'.mp3');
          if((await stat(sample).catch(()=>null))?.size>1000)return json(res,200,{url:'/voice-samples/'+settings.voiceName+'.mp3'});
        }
        const item={text:'你好呀，我是小肥鱼。谢谢小明送来的爱心，给你比心！今天也要开心打工，早点下班。',emotion:'happy'};
        const audio=input.voiceName?await cloudVoice.render(item,settings,{provider:'edge'}):await getAudio(item,settings);
        return json(res, 200, audio);
      } else if (url.pathname === '/api/speech') {
        const item = engine.utterances.find(item => item.id === input.id);
        if (!item) throw new Error('这条台词已过期');
        const audio = await getAudio(item);
        return json(res, 200, audio);
      } else if (url.pathname === '/api/shutdown') {
        json(res, 200, { ok: true });
        setImmediate(() => shutdown());
        return;
      } else return json(res, 404, { error: '接口不存在' });
      await persist();
      broadcast();
      return json(res, 200, { ok: true });
    }
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: '不支持此方法' });
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: '接口不存在' });
    const isAudio = url.pathname.startsWith('/audio/');
    if(isAudio&&safeAudio.get(url.pathname)!==safety.revision)return json(res,403,{error:'音频尚未通过本次播出检查'});
    const base = isAudio ? audioDir : publicDir;
    const relative = isAudio ? decodeURIComponent(url.pathname.slice('/audio/'.length)) : decodeURIComponent(url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    const filename = path.resolve(base, relative);
    if (!filename.startsWith(base + path.sep) || relative.includes('\0')) return json(res, 403, { error: '路径无效' });
    const info = await stat(filename);
    if (!info.isFile()) return json(res, 404, { error: '文件不存在' });
    let start=0,end=info.size-1,status=200;const headers={'Content-Type':mime[path.extname(filename)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-cache','Accept-Ranges':'bytes'};
    if(req.headers.range){const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);if(!match||(!match[1]&&!match[2])){res.writeHead(416,{'Content-Range':'bytes */'+info.size});return res.end();}if(!match[1])start=Math.max(0,info.size-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=info.size){res.writeHead(416,{'Content-Range':'bytes */'+info.size});return res.end();}status=206;headers['Content-Length']=end-start+1;headers['Content-Range']='bytes '+start+'-'+end+'/'+info.size;}
    res.writeHead(status,headers);if(req.method==='HEAD')return res.end();const stream=createReadStream(filename,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  } catch (error) {
    if (!res.headersSent) json(res, error.code === 'ENOENT' ? 404 : 400, { error: error.code === 'ENOENT' ? '文件不存在' : error.message });
    else res.destroy();
  }
});

let last = performance.now();
const tick = setInterval(() => {
  if(eventTransactionActive)return;
  const now = performance.now();
  // 电脑休眠或进程挂起后不追赶离线工资；单帧最多推进一秒。
  engine.tick(Math.min(1, Math.max(0, (now - last) / 1000)));
  const previousProgram=program.current?.id;program.tick(Math.min(1,Math.max(0,(now-last)/1000)),engine,{speaking:playback.until>Date.now(),playerActive:player.until>Date.now(),speechPending:Math.max(player.speechPending||0,engine.utterances.filter(x=>['comment','superchat'].includes(x.kind)&&!x.spokenAt&&!x.deliveryFailed&&Date.now()-Date.parse(x.at)<45000).length)});
  if(program.current?.id!==previousProgram)playback.until=0;
  loungeAvatar.tick(Math.min(1,Math.max(0,(now-last)/1000)));
  idle.tick(Math.min(1,Math.max(0,(now-last)/1000)),{engine,replies,playerActive:player.until>Date.now(),playbackBusy:playback.until>Date.now(),speechPending:player.speechPending||0,musicBusy:engine.state.broadcastMode==='lounge'&&Boolean(lounge.current)||program.active(engine)&&Boolean(program.current)});
  last = now;
}, 100);
const stream = setInterval(broadcast, 250);
const save = setInterval(() => { persist(); }, 2000);
let recoveringEvents=false;const recoveryTimer=setInterval(()=>{if(recoveringEvents||eventTransactionActive||platform.provider!=='douyin'||!platform.dy.inbox.items.size)return;recoveringEvents=true;platform.dy.recoverPending().catch(error=>engine.log('error','事件恢复暂未成功',error.message)).finally(()=>recoveringEvents=false);},15000);
async function shutdown() {
  if (closing) return;
  closing = true;
  await douyinAuth.stop();
  await platform.stop();
  await gptLocal.stop();
  idle.reset('工作台正在退出');clearInterval(tick); clearInterval(stream); clearInterval(save);clearInterval(recoveryTimer);
  await persist();
  for (const peer of peers) peer.end();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('error', error => { console.error(`工作台启动失败：${error.message}`); process.exit(1); });
server.listen(port, '127.0.0.1', () => {
  if(platform.provider==='douyin')platform.dy.recoverPending().catch(error=>engine.log('error','事件恢复失败',error.message));
  console.log(`摸鱼事务所已启动：http://127.0.0.1:${port}`);
  console.log(`OBS 画面：http://127.0.0.1:${port}/scene.html`);
  console.log('按 Ctrl+C 停止。存档目录：', dataDir);
});
