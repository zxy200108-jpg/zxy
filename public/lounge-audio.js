import {programMedia} from './program-policy.js?v=20261111-programfix1';
// 与角色语音共享播放权；预览页永远不播放。歌曲使用媒体元素流式解码，避免整首占用 Web Audio 缓冲。
export class LoungeAudio {
 constructor({report,onStatus}){
  this.report=report;this.onStatus=onStatus;this.song=new Audio();this.song.preload='metadata';this.bgm=new Audio('/media/lounge-idle-bgm.mp3');this.bgm.loop=true;this.bgm.preload='metadata';this.bgmTrack='';
  this.song.id='lounge-song-audio';this.bgm.id='lounge-bgm-audio';this.song.hidden=this.bgm.hidden=true;document.body.append(this.song,this.bgm);
  this.id=null;this.latest=null;this.enabled=false;this.speaking=false;this.started=false;this.retryAt=0;this.progressAt=0;this.lastTime=0;this.lastMoved=0;this.reporting=false;this.pendingTerminal=null;this.finishedId=null;this.recoveryCount=0;this.blocked=false;this.bgmMode='ambient';this.bgmSrc='';this.bgmIndex=0;this.bgmSignature='';
  this.song.addEventListener('loadedmetadata',()=>{const c=this.latest?.lounge?.current;if(c?.id!==this.id)return;this.song.currentTime=Math.min(this.resumeOffset??c.offset??0,Math.max(0,this.song.duration-.05));this.resumeOffset=null;this.started=true;this.lastMoved=Date.now();this.sync();});
  this.song.addEventListener('ended',()=>{this.finishedId=this.id;this.send({ended:true});});this.song.addEventListener('error',()=>{if(this.id!==null)this.recoverCurrent('音频格式不支持或文件加载失败');});
  this.bgm.addEventListener('ended',()=>{if(this.bgmMode==='local'){this.bgmIndex++;this.sync();}});
  this.health=setInterval(()=>this.sync(),1000);
 }
 update(data,enabled,speaking=false){this.latest=data;this.enabled=enabled;this.speaking=speaking;this.sync();}
 async play(element,label){if(!element.paused||Date.now()<this.retryAt)return;try{await element.play();}catch(error){this.retryAt=Date.now()+5000;this.onStatus?.('点击“恢复声音”以播放'+label+'：'+error.message);}}
 sync(){
  const data=this.latest,loungeMode=data?.state.broadcastMode==='lounge',snackMode=['snack','program'].includes(data?.config?.sceneTheme)&&!loungeMode,c=loungeMode?data?.lounge?.current:null,active=this.enabled&&data?.state.running&&(loungeMode||snackMode);
  if(!active){this.song.pause();this.bgm.pause();this.lastMoved=Date.now();return;}
  if((c?.id??null)!==this.id){this.song.pause();this.id=c?.id??null;this.started=false;this.lastTime=0;this.lastMoved=Date.now();this.progressAt=0;this.retryAt=0;this.pendingTerminal=null;this.finishedId=null;this.recoveryCount=0;this.blocked=false;this.resumeOffset=null;if(c)this.song.src=c.url;else this.song.removeAttribute('src');}
  const bgmTrack=['room','local'].includes(data.config.bgmTrack)?data.config.bgmTrack:'ambient',localTracks=bgmTrack==='local'?(data.lounge?.library||[]).filter(x=>x.approved&&x.id&&x.title):[],signature=JSON.stringify(localTracks.map(x=>x.id));
  if(bgmTrack==='local'&&signature!==this.bgmSignature){this.bgmSignature=signature;this.bgmIndex=0;}
  if(bgmTrack!=='local')this.bgmSignature='';
  if(bgmTrack==='local'&&localTracks.length)this.bgmIndex%=localTracks.length;
  const chosen=bgmTrack==='local'?localTracks[this.bgmIndex]:null,bgmMode=chosen?'local':bgmTrack,bgmSrc=chosen?'/api/lounge/audio/'+encodeURIComponent(chosen.id):bgmTrack==='room'?'/media/lounge-bgm.wav':'/media/lounge-idle-bgm.mp3';
  if(this.bgmTrack!==bgmMode||this.bgmSrc!==bgmSrc){this.bgm.pause();this.bgm.src=bgmSrc;this.bgmTrack=bgmMode;this.bgmMode=bgmMode;this.bgmSrc=bgmSrc;this.bgm.loop=!chosen;if(typeof this.bgm.load==='function')this.bgm.load();}
  const dancing=data.state.mode==='dancing'||data.config.sceneTheme==='program'&&Boolean(data.program?.current&&programMedia(data.program.current)?.audio);
  if(dancing)this.lastMoved=Date.now();
  if(this.pendingTerminal&&!this.reporting){const terminal=this.pendingTerminal;this.pendingTerminal=null;if(terminal.id===this.id)this.deliver(terminal);}
  this.song.volume=Math.max(0,Math.min(1,(data.config.loungeVolume??.65)*(this.speaking?.18:1)));
  this.bgm.volume=Math.max(0,Math.min(1,(data.config.bgmVolume??.18)*(this.speaking?.12:1)));
  if(c){this.bgm.pause();if(dancing||!this.started||this.blocked||this.finishedId===this.id)this.song.pause();else this.play(this.song,'歌曲');if(!dancing&&!this.blocked&&!this.started&&Date.now()-this.lastMoved>20000)this.recoverCurrent('音频加载超时');}
  else{this.song.pause();if(dancing||data.config.bgmEnabled===false||bgmTrack==='local'&&!chosen)this.bgm.pause();else this.play(this.bgm,chosen?'本地背景音乐':'背景音乐');}
  if(c&&this.started&&!this.song.paused&&!dancing){
   if(Math.abs(this.song.currentTime-this.lastTime)>.05){this.lastTime=this.song.currentTime;this.lastMoved=Date.now();}
   if(Date.now()-this.lastMoved>15000)this.recoverCurrent('音频15秒未推进');
   else if(Date.now()-this.progressAt>=900)this.send();
  }
 }
 async send(extra={}){
  if(!this.enabled||this.id===null)return;const payload={id:this.id,offset:Number.isFinite(this.song.currentTime)?this.song.currentTime:0,duration:Number.isFinite(this.song.duration)?this.song.duration:0,...extra};
  if(this.reporting){if(extra.ended||extra.error)this.pendingTerminal=payload;return;}return this.deliver(payload);
 }
 async deliver(payload){
  this.reporting=true;this.progressAt=Date.now();
  try{await this.report(payload);}
  catch(error){if(payload.ended&&payload.id===this.id&&this.enabled)this.pendingTerminal=payload;this.onStatus?.('点歌进度同步：'+error.message);}
  finally{this.reporting=false;const terminal=this.pendingTerminal;this.pendingTerminal=null;if(terminal&&terminal.id===this.id&&this.enabled){if(payload.ended&&terminal===payload){this.pendingTerminal=terminal;}else this.deliver(terminal);}}
 }
 recoverCurrent(message){
  const c=this.latest?.lounge?.current;if(!c||c.id!==this.id||this.finishedId===this.id)return;
  this.song.pause();this.lastMoved=Date.now();this.send({error:message});
  if(this.recoveryCount++>=2){this.blocked=true;this.onStatus?.(message+'；已保留当前歌曲，请点恢复声音');return;}
  this.resumeOffset=Math.max(0,this.song.currentTime||c.offset||0);this.started=false;this.retryAt=Date.now()+1000;this.song.load?.();this.onStatus?.(message+'；正在从原进度恢复，不切换歌曲');
 }
 recover(){this.retryAt=0;this.blocked=false;this.recoveryCount=0;if(this.latest?.lounge?.current&&!this.started){this.resumeOffset=this.song.currentTime||this.latest.lounge.current.offset||0;this.song.load?.();}this.sync();}
 stop(){this.enabled=false;this.pendingTerminal=null;this.song.pause();this.bgm.pause();}
}
