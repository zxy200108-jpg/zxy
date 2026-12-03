import {programActive,programMedia} from './program-policy.js?v=20261111-programfix1';
export class ProgramPlayer{
 constructor({report,onStatus,now=()=>Date.now()}={}){
  this.report=report;this.onStatus=onStatus;this.now=now;this.video=document.getElementById('program-performance-player');if(!this.video){this.video=document.createElement('video');this.video.id='program-workbench-player';this.video.hidden=true;document.body.append(this.video);}
  this.video.playsInline=true;this.video.preload='auto';this.video.muted=true;this.id=null;this.enabled=false;this.source='';this.retryAt=0;this.endedId=null;this.generation=0;this.reportAt=-Infinity;this.lastSeekAt=-Infinity;this.recovery=0;this.playPending=null;this.reporting=false;
  this.video.addEventListener('loadedmetadata',()=>{if(this.terminal)return;this.seek(this.resumeOffset??this.current?.offset??0);this.resumeOffset=null;this.sync();});
  for(const event of ['playing','canplay'])this.video.addEventListener(event,()=>{if(!this.current)return;this.lastMoved=this.now();this.sync();this.send();});
  for(const event of ['waiting','stalled','seeking'])this.video.addEventListener(event,()=>{this.buffering=true;this.send({playing:false});});
  this.video.addEventListener('seeked',()=>{this.buffering=false;this.lastMoved=this.now();this.sync();});
  this.video.addEventListener('timeupdate',()=>{if(!this.current)return;if(Math.abs(this.video.currentTime-this.lastTime)>.02){this.lastMoved=this.now();this.lastTime=this.video.currentTime;this.buffering=false;}this.send();});
  this.video.addEventListener('ended',()=>{if(!this.current)return;const duration=this.video.duration;if(Number.isFinite(duration)&&this.video.currentTime<duration-.2)return;this.endedId=this.current.id;this.video.pause();this.terminal={ended:true};this.send(this.terminal);});
  this.video.addEventListener('error',()=>this.recover('视频加载中断'));
 }
 update(data,enabled){
  this.latest=data;const beforeEnabled=this.enabled;this.enabled=Boolean(enabled);const c=programActive(data)?data.program?.current:null,changed=(c?.id??null)!==this.id;this.current=c;const media=programMedia(c);
  if(changed){this.generation++;this.id=c?.id??null;this.video.dataset.programId=String(this.id??'');this.video.pause();this.video.playbackRate=1;this.playPending=null;this.endedId=null;this.terminal=null;this.pendingTerminal=null;this.recovery=0;this.retryAt=0;this.buffering=false;this.lastMoved=this.now();this.lastTime=0;this.reportAt=-Infinity;this.resumeOffset=null;
   this.video.dataset.full=String(Boolean(media&&!media.crop));this.video.dataset.transparent=String(Boolean(media?.transparent));this.video.loop=Boolean(media?.loop);
   if(media){if(media.url!==this.source){this.source=media.url;this.video.src=media.url;this.video.load?.();}this.seek(c.offset||0);}
  }
  if(this.video.id==='program-performance-player')this.video.hidden=!c;
  this.video.muted=!this.enabled||!media?.audio;this.video.volume=Math.max(0,Math.min(1,data.program?.volume??.8));
  if(c&&!changed&&this.enabled&&!beforeEnabled)this.seek(c.offset||0);
  // The sound owner reports its actual media clock. It must never seek itself
  // to the server timer on each event packet; previews only correct large drift.
  if(c&&!this.enabled&&!changed&&this.video.readyState>=2&&!this.video.seeking&&this.now()-this.lastSeekAt>3000&&Math.abs(this.video.currentTime-(c.offset||0))>1.5)this.seek(c.offset||0);
  this.preload(data.program?.queue?.[0]);this.sync();
  if(c){if(this.terminal)this.send(this.terminal);else if(data.state.running&&!this.video.paused&&!this.video.ended&&this.now()-this.lastMoved>4000)this.recover('视频缓冲停滞');else this.send();}
 }
 preload(next){const media=programMedia(next);if(!media||this.preloadSource===media.url)return;if(!this.preloader){this.preloader=document.createElement('video');this.preloader.muted=true;this.preloader.preload='auto';this.preloader.hidden=true;}this.preloadSource=media.url;this.preloader.src=media.url;this.preloader.load?.();}
 seek(offset=0){const duration=this.video.duration;if(!this.current||!Number.isFinite(duration)||duration<=0)return;const media=programMedia(this.current);try{this.video.currentTime=media.loop?offset%duration:Math.min(offset,Math.max(0,duration-.05));this.lastTime=this.video.currentTime;this.lastSeekAt=this.now();this.lastMoved=this.now();}catch{}}
 sync(){const running=Boolean(this.latest?.state.running&&this.current&&programActive(this.latest));if(!running||this.terminal||this.endedId===this.current?.id){this.video.pause();return;}if(this.video.paused&&!this.playPending&&this.now()>=this.retryAt){const generation=this.generation;this.playPending=Promise.resolve(this.video.play()).catch(error=>{if(generation!==this.generation)return;this.retryAt=this.now()+1500;if(error.name!=='AbortError')this.onStatus?.('请点击恢复声音播放节目：'+error.message);}).finally(()=>{if(generation===this.generation)this.playPending=null;});}}
 send(extra={}){if(!this.enabled||!this.report||!this.current)return;if(this.reporting){if(extra.ended||extra.error)this.pendingTerminal={id:this.current.id,...extra};return;}if(!extra.ended&&!extra.error&&this.now()-this.reportAt<300)return;const generation=this.generation,offset=Number.isFinite(this.video.currentTime)?this.video.currentTime:0;this.reportAt=this.now();this.reporting=true;const playing=Boolean(this.latest?.state.running&&!this.video.paused&&!this.video.ended&&this.video.readyState>=3&&!this.video.seeking&&!this.buffering);Promise.resolve(this.report({id:this.current.id,offset,playing,...extra})).catch(()=>{if(generation===this.generation)this.reportAt=-Infinity;}).finally(()=>{this.reporting=false;const pending=this.pendingTerminal;this.pendingTerminal=null;if(pending?.id===this.current?.id)this.send(pending);});}
 recover(reason){if(!this.current||this.terminal)return;if(this.recovery++>=2){this.terminal={error:reason+'，已结束本次节目，可重新触发'};this.onStatus?.(this.terminal.error);this.video.pause();this.send(this.terminal);return;}this.resumeOffset=Math.max(0,this.video.currentTime||0);this.video.pause();this.buffering=true;this.lastMoved=this.now();this.retryAt=0;this.send({playing:false});this.video.load?.();this.onStatus?.(reason+'，正在从原进度恢复');}
 stop(){this.enabled=false;this.video.muted=true;this.sync();}
}
