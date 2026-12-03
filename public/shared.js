import { KeyboardSound } from './keyboard.js';
import { ImpactSound } from './impact-sound.js';
import { HeadHitSound } from './head-hit-sound.js';
import { ActionEffects } from './action-effects.js?v=20261028-head2';
import { DanceSound } from './dance-sound.js';
import { LoungeAudio } from './lounge-audio.js?v=20261111-programfix1';
import {collectSpeech,speechSettingsKey,canRetrySpeech} from './speech-queue.js?v=20261111-programfix1';
import {ProgramPlayer} from './program-player.js?v=20261111-programfix1';
export const $ = id => document.getElementById(id);
export const number = value => Math.round(value).toLocaleString('zh-CN');
export const modes = { working: '专注工作', slacking: '偷偷摸鱼', caught: '摸鱼被抓', celebrating: '目标达成', stunned: '晕乎乎的', repairing: '挥锤砸电脑', dancing: '快乐跳舞中' };
export async function post(url, data, options={}) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal:options.signal||AbortSignal.timeout(35000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `请求失败 ${response.status}`);
  return result;
}
export function connect(onState, onConnection) {
  const stream = new EventSource('/api/events');
  stream.onopen = () => onConnection(true);
  stream.onerror = () => onConnection(false);
  stream.onmessage = event => {
    try { onState(JSON.parse(event.data)); }
    catch (error) { console.error('场景状态更新失败', error); }
  };
  return stream;
}

// 服务端租约确保多个浏览器与 OBS 只允许一个有声播放器。
export class Speaker {
  constructor(onStatus) {
    this.onStatus = onStatus;
    this.id = crypto.randomUUID();
    this.enabled = false;
    this.enabling=false;this.enablePromise=null;
    this.music=new LoungeAudio({report:input=>post('/api/lounge/progress',{...input,playerId:this.id}),onStatus:message=>this.onStatus(this.enabled,message)});
    this.programPlayer=null;
    this.queue = [];
    this.prepared=new Map();this.urgentStreak=0;this.speechDropped=0;this.speechPlayed=0;this.speechFailed=0;this.lastSpeechError='';
    this.seen = new Set();
    this.audio = new Audio();this.audio.id='character-speech';this.audio.hidden=true;document.body.append(this.audio);this.currentItem=null;
    this.danceAudio=document.createElement('output');this.danceAudio.id='dance-audio';this.danceAudio.hidden=true;document.body.append(this.danceAudio);
    this.dancePlayer=null;this.leaseFailures=0;this.connectionLostAt=0;this.resumePending=null;this.lastResumeAt=0;
    this.latest = null;
    this.busy = false;
    this.generation = 0;
    this.heartbeatBusy = false;
    for(const event of ['playing','pause','ended','error','emptied','waiting'])this.audio.addEventListener(event,()=>{this.syncMix();if(event!=='playing'&&this.enabled&&!this.previewing)post('/api/meter',{playerId:this.id,level:0}).catch(()=>{});});
    this.audio.preload = 'auto';
    this.context = null;
    this.keyboard = null;
    this.previewing = false;
    this.lastSmashId = null;
    this.meterBusy = false;
    this.healthTimer=setInterval(()=>{if(this.enabled&&this.latest?.state.running){this.ensureContext();this.syncMix();this.dancePlayer?.update(this.latest,true);}},1000);
    this.meterTimer = setInterval(async()=>{
      if(!this.enabled||!this.analyser||this.audio.paused||this.audio.ended||this.audio.readyState<3||this.previewing||this.meterBusy)return;
      this.analyser.getFloatTimeDomainData(this.samples);
      const rms=Math.sqrt(this.samples.reduce((sum,value)=>sum+value*value,0)/this.samples.length);
      this.meterBusy=true;
      try{await post('/api/meter',{playerId:this.id,level:Math.min(1,rms*4)});}catch{}finally{this.meterBusy=false;}
    },100);
    this.timer = setInterval(async () => {
      if (!this.enabled || this.heartbeatBusy) return;
      this.heartbeatBusy = true;
      try { await post('/api/player', { id: this.id,speechPending:this.needsGesture?0:Math.min(65,this.queue.length+(this.busy?1:0)) });this.leaseFailures=0; }
      catch (error) { if(error.message.includes('另一个页面')||++this.leaseFailures>=5)this.disable(error.message); }
      finally { this.heartbeatBusy = false; }
    }, 3000);
    addEventListener('pagehide', () => {
      if (this.enabled) navigator.sendBeacon('/api/player', new Blob([JSON.stringify({ id: this.id, action: 'release' })], { type: 'application/json' }));
    });
  }
  update(state) {
    if(this.latest&&speechSettingsKey(this.latest)!==speechSettingsKey(state)){
      const interrupted=this.currentItem;
      if(interrupted&&!interrupted.spokenAt&&!this.queue.some(x=>x.id===interrupted.id))this.queue.unshift(interrupted);
      this.cancel(true);
    }
    const personaKey=d=>d?.config?.sceneTheme==='snack'&&d?.state?.broadcastMode!=='lounge'?'snack:'+d?.snack?.persona:'reply:'+d?.system?.replies?.persona;
    if(this.latest&&personaKey(this.latest)!==personaKey(state)){this.cancel();this.seen.clear();}
    if(this.latest?.system?.replies?.activeProfileId!==state.system?.replies?.activeProfileId&&this.latest){this.cancel();this.seen.clear();}
    if(this.latest?.safety&&state.safety&&this.latest.safety.revision!==state.safety.revision){this.cancel();this.seen.clear();}
    if(this.latest?.system?.douyin?.provider&&state.system?.douyin?.provider&&this.latest.system.douyin.provider!==state.system.douyin.provider){this.cancel();this.seen.clear();}
    if(this.latest&&(this.latest.state.broadcastMode!==state.state.broadcastMode||this.latest.config?.sceneTheme!==state.config?.sceneTheme)){this.cancel();this.seen.clear();}
    const ids=new Set(state.utterances.map(item=>item.id));this.queue=(this.queue||[]).filter(item=>ids.has(item.id));
    if(this.currentItem&&!ids.has(this.currentItem.id))this.cancel(true);
    this.latest = state;
    if(state.config?.sceneTheme==='program'&&!this.programPlayer)this.programPlayer=new ProgramPlayer({report:input=>post('/api/program/progress',{...input,playerId:this.id}),onStatus:message=>this.onStatus(this.enabled,message)});
    if(state.config?.sceneTheme==='program'&&state.state.broadcastMode!=='lounge'&&state.program?.current){
      const interrupted=this.currentItem;if(interrupted&&interrupted.kind!=='idle'&&!this.queue.some(item=>item.id===interrupted.id))this.queue.unshift(interrupted);
      if(this.busy||!this.audio.paused){this.cancel(true);post('/api/playback',{id:null,playerId:this.id}).catch(()=>{});}this.music.stop();this.dancePlayer?.stop();
    }
    this.programPlayer?.update(state,this.enabled);
    this.music.update(state,this.enabled,Boolean(!this.audio.paused&&!this.audio.ended));
    if(this.enabled&&state.state.running)this.ensureContext();
    this.effects?.update(state,this.enabled);
    this.dancePlayer?.update(state,this.enabled);this.danceAudio.dataset.playing=String(Boolean(this.dancePlayer?.source&&this.context?.state==='running'));this.danceAudio.dataset.offset=String(this.dancePlayer?.source?this.dancePlayer.offset+this.context.currentTime-this.dancePlayer.started:0);this.danceAudio.dataset.duration=String(this.dancePlayer?.buffer?.duration||0);
    this.audio.volume = state.config.volume;
    this.syncMix();
    if (!this.enabled) {if(!this.enabling)this.seen=new Set(state.utterances.filter(item=>item.spokenAt||!item.at).map(item=>item.id));return;}
    if (!state.state.running) {const interrupted=this.currentItem;if(interrupted&&!this.queue.some(x=>x.id===interrupted.id))this.queue.unshift(interrupted);if(!this.previewing)this.cancel(true);this.seen=new Set(state.utterances.filter(x=>x.spokenAt||this.queue.some(y=>y.id===x.id)).map(x=>x.id));return;}
    const now=Date.now();
    const collected=collectSpeech(state.utterances,this.queue,this.seen,now);this.queue=collected.queue;this.speechDropped+=collected.expired+collected.overflow;
    const needed=new Set([this.currentItem?.id,...this.queue.map(item=>item.id)]);for(const [id,job]of this.prepared)if(!needed.has(id)){job.controller.abort();this.prepared.delete(id);}
    this.danceAudio.dataset.speechPending=String(this.queue.length+(this.busy?1:0));this.danceAudio.dataset.speechDropped=String(this.speechDropped);
    if(collected.overflow)this.onStatus(true,'语音排队达到64条，超出 '+collected.overflow+' 条未排入；请减少刷屏');
    const urgent=this.queue.find(x=>x.kind==='comment'||x.kind==='gift'||x.priority>=3);if(this.currentItem?.kind==='welcome'&&urgent){this.cancel(true);post('/api/playback',{id:null,playerId:this.id}).catch(()=>{});}
    if(this.seen.size>200)this.seen=new Set(state.utterances.map(item=>item.id));
    if(state.state.mode==='dancing'){
      if(this.danceAction!==state.state.dance?.id){
        this.danceAction=state.state.dance?.id;
        if(this.currentItem?.priority>=3&&!this.queue.some(item=>item.id===this.currentItem.id))this.queue.unshift(this.currentItem);
        this.cancel(true);post('/api/playback',{id:null,playerId:this.id}).catch(()=>{});this.onStatus(true,'正在播放跳舞原声，礼物感谢已排队');
      }
      return;
    }
    this.danceAction=null;
    if(state.config?.sceneTheme==='program'&&state.state.broadcastMode!=='lounge'&&this.queue.length){const next=this.queue.find(x=>x.kind==='superchat'||x.priority>=3)||this.queue.find(x=>x.kind==='comment')||this.queue[0];if(!this.prepared.size)this.prepareSpeech(next);}
    if(this.busy&&!this.audio.paused&&this.queue[0])this.prepareSpeech(this.queue[0]);
    this.pump();
  }
  async enable() {
    // 自动开启可能先被浏览器挂起；用户再次点击时必须在点击调用栈内解锁。
    if(this.context?.state==='suspended')this.context.resume().catch(()=>{});
    if(this.enablePromise)return this.enablePromise;
    this.enabling=true;const job=this.enableAudio();this.enablePromise=job;
    try{return await job;}finally{this.enabling=false;this.enablePromise=null;}
  }
  async enableAudio() {
    const generation=this.enableGeneration||0;
    this.onStatus(false,'正在准备声音，请稍候…');
    if(!this.context){
      this.context=new AudioContext();this.context.onstatechange=()=>{if(this.context.state!=='running'&&this.enabled&&this.latest?.state.running)this.ensureContext();};this.dancePlayer=new DanceSound(this.context,error=>this.onStatus(true,'跳舞原声：'+error.message));this.analyser=this.context.createAnalyser();this.analyser.fftSize=512;this.samples=new Float32Array(512);
      this.context.resume().catch(()=>{});
      this.context.createMediaElementSource(this.audio).connect(this.analyser);this.analyser.connect(this.context.destination);
      this.keyboard=new KeyboardSound(this.context);
      this.impact=new ImpactSound(this.context);
      this.headHit=new HeadHitSound(this.context);
      this.effects=new ActionEffects({head:this.headHit,smash:this.impact,onEffect:kind=>{dispatchEvent(new CustomEvent('fish-audio-effect',{detail:kind}));this.onStatus(true,kind==='head'?'咚！正在播放眩晕音效':'砰！正在播放电脑碎裂音效');}});
      this.keyboard.load().then(()=>this.syncMix()).catch(error=>this.onStatus(this.enabled,'键盘音效未加载，角色语音仍可使用：'+error.message));
    }
    this.onStatus(false,'正在开启音频设备；若浏览器阻止播放，请再点一次开启声音');
    await this.context.resume();
    this.onStatus(false,'正在准备舞蹈原声…');
    this.dancePlayer.load().catch(error=>this.onStatus(this.enabled,'舞蹈音效未加载，角色语音仍可使用：'+error.message));this.dancePlayer.failed=false;
    if(generation!==(this.enableGeneration||0))return;
    await post('/api/player', { id: this.id });
    if(generation!==(this.enableGeneration||0)){post('/api/player',{id:this.id,action:'release'}).catch(()=>{});return;}
    this.enabled = true;this.needsGesture=false;
    // 当前点击中解锁浏览器音频。真实台词生成后继续使用同一个音频元素。
    this.audio.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==';
    await this.audio.play().catch(() => {});
    this.onStatus(true, '声音已开启 · 键盘与角色语音');
    if(this.latest){this.syncMix();this.dancePlayer.update(this.latest,true);this.update(this.latest);}
  }
  connection(connected){if(connected){clearTimeout(this.connectionTimer);this.connectionTimer=null;return;}if(!this.connectionTimer)this.connectionTimer=setTimeout(()=>{this.connectionTimer=null;if(this.enabled)this.disable('本机连接中断超过20秒，声音已停止');},20000); }
  cancel(preserveQueue=false) {
    this.generation++;
    if(!preserveQueue)this.queue = [];
    this.speechAbort?.abort();
    for(const job of this.prepared.values())job.controller.abort();this.prepared.clear();
    this.audio.pause();this.syncMix();
    this.finish?.();
    this.finish = null;this.speechAbort=null;this.currentItem=null;this.busy=false;
  }
  disable(message = '语音已关闭') {
    this.enableGeneration=(this.enableGeneration||0)+1;
    this.enabled = false;
    this.cancel();
    this.keyboard?.stop();
    this.music.stop();this.programPlayer?.stop();
    this.effects?.stop();
    if(this.dancePlayer){this.dancePlayer.enabled=false;this.dancePlayer.stop();}
    post('/api/player', { id: this.id, action: 'release' }).catch(() => {});
    this.onStatus(false, message);
  }
  syncMix(){
    if(this.latest)this.music.update(this.latest,this.enabled,Boolean(this.enabled&&!this.audio.paused&&!this.audio.ended&&this.audio.readyState>=2));
    if(!this.latest||!this.keyboard)return;
    const speaking=Boolean(this.enabled&&!this.audio.paused&&!this.audio.ended&&this.audio.readyState>=2);
    this.keyboard.update(this.latest,this.enabled,speaking);
    this.keyboard.duck=speaking;
    this.danceAudio.dataset.keyboardLevel=String((this.latest.config.keyboardVolume??.25)*(speaking?(this.latest.config.keyboardSpeechLevel??1):1));
    this.danceAudio.dataset.keyboardPlaying=String(this.keyboard.active);
    this.danceAudio.dataset.context=this.context?.state||'off';
  }
  ensureContext(){
    const c=this.context;if(!this.enabled||!c||c.state==='running'||this.resumePending)return this.resumePending||Promise.resolve();
    if(c.state==='closed'){this.onStatus(true,'音频设备已关闭，请关闭声音后重新开启');return Promise.resolve();}
    if(Date.now()-this.lastResumeAt<750)return Promise.resolve();this.lastResumeAt=Date.now();
    this.resumePending=Promise.resolve(c.resume()).then(()=>{if(!this.enabled)return;this.syncMix();if(this.latest)this.dancePlayer?.update(this.latest,true);}).catch(()=>this.onStatus(true,'音频被浏览器暂停，请点击恢复声音')).finally(()=>{this.resumePending=null;});return this.resumePending;
  }
  async recover(){
    this.needsGesture=false;
    if(!this.enabled)return this.enable();
    await this.context.resume();this.dancePlayer.failed=false;this.dancePlayer.load().catch(()=>{});
    await post('/api/player',{id:this.id},{signal:AbortSignal.timeout(5000)});
    this.leaseFailures=0;this.syncMix();if(this.latest)this.dancePlayer.update(this.latest,true);
    this.music.recover();if(!this.busy)this.pump();
    this.onStatus(true,'声音已恢复 · 键盘与舞蹈独立播放');
  }
  waitAudio(event,timeout,ready=()=>false){
    if(ready())return Promise.resolve(true);
    return new Promise((resolve,reject)=>{
      let done=false;
      const cleanup=()=>{clearTimeout(timer);this.audio.removeEventListener(event,success);this.audio.removeEventListener('error',failed);if(this.finish===cancel)this.finish=null;};
      const settle=(value,error)=>{if(done)return;done=true;cleanup();error?reject(error):resolve(value);};
      const success=()=>settle(true),failed=()=>settle(false,new Error('语音素材加载或播放失败')),cancel=()=>settle(false);
      const timer=setTimeout(()=>settle(false,new Error('语音播放等待超时')),timeout);
      this.audio.addEventListener(event,success);this.audio.addEventListener('error',failed);this.finish=cancel;
    });
  }
  async pump() {
    if (this.needsGesture || this.busy || this.previewing || !this.enabled || !this.queue.length || !this.latest?.state.running || this.latest.state.mode==='dancing'||this.latest.config?.sceneTheme==='program'&&this.latest.state.broadcastMode!=='lounge'&&this.latest.program?.current) return;
    this.busy = true;
    // 连续两句礼物播报后让一条观众回复先说，避免礼物刷屏长期饿死普通弹幕。
    let index=this.queue.findIndex(item=>item.kind==='gift'||item.priority>=3);if(index<0||this.urgentStreak>=2){const comment=this.queue.findIndex(item=>item.kind==='comment');if(comment>=0)index=comment;}
    const item = index>=0?this.queue.splice(index,1)[0]:this.queue.shift();this.currentItem=item;this.urgentStreak=item.priority>=3?this.urgentStreak+1:0;
    const generation = this.generation;
    this.speechAbort=new AbortController();
    try {
      this.onStatus(true, '正在生成神经网络语音…');
      let prepared=this.prepared.get(item.id);if(!prepared){this.prepareSpeech(item,true);prepared=this.prepared.get(item.id);}
      this.speechAbort=prepared.controller;const outcome=await prepared.promise;this.prepared.delete(item.id);if(outcome.error)throw outcome.error;const result=outcome.result;
      if (!this.enabled || generation !== this.generation) return;
      const metadata = this.waitAudio('loadedmetadata',12000);metadata.catch(()=>{});
      this.audio.src = result.url;
      if(!await metadata)return;
      if (!this.enabled || generation !== this.generation) return;
      if(this.latest?.config?.sceneTheme==='program'&&this.latest.state.broadcastMode!=='lounge'&&this.latest.program?.current){if(!this.queue.some(x=>x.id===item.id))this.queue.unshift(item);return;}
      await this.ensureContext();await this.audio.play();this.syncMix();
      if (!this.enabled || generation !== this.generation) { this.audio.pause(); return; }
      // Listen before posting subtitles, so short audio cannot finish in that gap.
      const completed=this.waitAudio('ended',Math.max(5000,(this.audio.duration+4)*1000),()=>this.audio.ended).then(value=>({value}),error=>({error}));
      globalThis.__fishSpeechClock={id:item.id,audio:this.audio};
      await post('/api/playback', { id: item.id, playerId: this.id, duration: this.audio.duration,offset:this.audio.currentTime||0,timeline:result.timeline||[] });
      if(!this.enabled||generation!==this.generation){this.finish?.();return;}
      this.onStatus(true, (result.warning?result.warning+' · ':'正在播放 · ') + item.text);
      // 上一句播放期间准备下一句，把语音生成等待与播放重叠；最多预取一句。
      if(this.queue[0])this.prepareSpeech(this.queue[0]);
      const playbackOutcome=await completed;if(playbackOutcome.error)throw playbackOutcome.error;
      if(playbackOutcome.value){await post('/api/speech/ack',{id:item.id,playerId:this.id}).catch(()=>{});this.speechPlayed++;this.danceAudio.dataset.speechPlayed=String(this.speechPlayed);}
      this.finish = null;
      if (this.enabled && generation === this.generation) await post('/api/playback', { id: null, playerId: this.id }).catch(() => {});
      if (this.enabled) this.onStatus(true, '语音已开启 · 等待新的互动');
    } catch (error) {
      if(this.enabled&&generation===this.generation){
        this.lastSpeechError=error.message;this.danceAudio.dataset.speechFailed=String(this.speechFailed);this.danceAudio.dataset.lastSpeechError=error.message;
        if(error.name==='NotAllowedError'){this.needsGesture=true;this.onStatus(true,'浏览器暂停了声音，请点击恢复声音');}
        else {await post('/api/playback',{id:null,playerId:this.id}).catch(()=>{});this.onStatus(true,'本句语音未播出：'+error.message);}
        if(error.name==='NotAllowedError'&&!this.queue.some(x=>x.id===item.id)){this.queue.unshift(item);}else if(canRetrySpeech(item,error)){item.speechRetries=(item.speechRetries||0)+1;this.queue.push(item);this.retrySpeechAfter=1500;this.onStatus(true,'语音暂未成功，保留所选音色重试 '+item.speechRetries+'/2：'+item.text);}else if(error.name!=='NotAllowedError'){this.speechFailed++;this.danceAudio.dataset.speechFailed=String(this.speechFailed);await post('/api/speech/ack',{id:item.id,playerId:this.id,failed:true}).catch(()=>{});}
      }
    }
    finally { if(generation===this.generation&&this.currentItem?.id===item.id){this.audio.pause();this.finish?.();this.syncMix();this.speechAbort=null;this.currentItem=null;this.busy=false;if(this.enabled&&!this.needsGesture){const delay=this.retrySpeechAfter||0;this.retrySpeechAfter=0;if(delay)setTimeout(()=>this.pump(),delay);else this.pump();}} }
  }
  prepareSpeech(item,required=false){
    if(this.prepared.has(item.id))return;
    if(this.prepared.size>=2){if(!required)return;const [oldId,oldJob]=this.prepared.entries().next().value;oldJob.controller.abort();this.prepared.delete(oldId);}
    const controller=new AbortController();const job={controller,promise:post('/api/speech',{id:item.id},{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(135000)])}).then(result=>({result}),error=>({error}))};
    this.prepared.set(item.id,job);
  }
  async preview(voiceName,cloudTest){
    if(this.latest?.state.mode==='dancing')throw new Error('请等舞蹈结束后再试听');
    if(this.busy||this.previewing)throw new Error('请等当前一句播放结束后再试听');
    if(!cloudTest&&!this.latest?.system.voice.available)throw new Error(this.latest?.system.voice.message||'语音尚未准备好');
    if(!this.enabled)await this.enable();
    this.previewing=true;const generation=this.generation;
    this.onStatus(true,'正在准备音色试听…');
    try{
      const result=cloudTest?await post('/api/cloud-voice/test',cloudTest,{signal:AbortSignal.timeout(135000)}):await post('/api/voice-preview',voiceName?{voiceName}:{},{signal:AbortSignal.timeout(135000)});
      if(!this.enabled||this.generation!==generation)return;
      this.audio.src=result.url;
      await this.ensureContext();await this.audio.play();this.syncMix();
      this.onStatus(true,'正在试听所选音色');
      await this.waitAudio('ended',120000,()=>this.audio.ended);
      this.finish=null;
      return result;
    }finally{this.previewing=false;this.audio.pause();this.syncMix();if(this.enabled)this.onStatus(true,'声音已开启 · 等待新的互动');this.pump();}
  }
}
