// Follow server action time. The muted picture and the single leased soundtrack
// use the same offset, including pause, reconnect and late-opened OBS scenes.
export class TimelineMedia {
 constructor(element,onError=()=>{}){this.element=element;this.onError=onError;this.latest=null;this.received=0;this.id=null;this.playPending=false;element.preload='auto';element.addEventListener('loadedmetadata',()=>this.sync());element.addEventListener('canplay',()=>this.sync());element.addEventListener('error',()=>onError(new Error('跳舞素材加载失败')));}
 update(data,enabled=true){this.latest=data;this.received=performance.now();this.enabled=enabled;this.sync();}
 sync(){
  if(!this.latest)return;const s=this.latest.state,a=s.mode==='dancing'?s.dance:null,e=this.element;
  if(!a||!this.enabled){this.stop();return;}
  const fresh=this.id!==a.id;this.id=a.id;
  const elapsed=a.duration-a.remaining+(s.running?(performance.now()-this.received)/1000:0);
  const target=Math.max(0,Math.min(elapsed,Number.isFinite(e.duration)?Math.max(0,e.duration-.03):a.duration));
  e.volume=this.latest.config.volume;
  if(e.readyState>=1&&(fresh||!s.running||Math.abs(e.currentTime-target)>.3)){try{e.currentTime=target;}catch(error){this.onError(error);}}
  if(!s.running){e.pause();return;}
  if(e.paused&&!this.playPending&&(!e.ended||fresh)){this.playPending=true;Promise.resolve(e.play()).catch(error=>this.onError(error)).finally(()=>{this.playPending=false;});}
 }
 stop(){this.element.pause();if(this.id!==null){try{this.element.currentTime=0;}catch{}this.id=null;}}
}
