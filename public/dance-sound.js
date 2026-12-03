// Decode the entire soundtrack once. Playback no longer depends on an HTML
// media element seeking every state broadcast or streaming AAC support.
export class DanceSound {
 constructor(context,onError=()=>{}){this.context=context;this.onError=onError;this.buffer=null;this.source=null;this.latest=null;this.enabled=false;this.id=null;this.offset=0;this.started=0;this.loading=null;this.failed=false;}
 async load(){
  if(this.buffer)return;
  if(!this.loading)this.loading=fetch("/media/sunglasses-dance.wav").then(r=>{if(!r.ok)throw new Error("舞蹈原声加载失败");return r.arrayBuffer();}).then(b=>this.context.decodeAudioData(b)).then(buffer=>{this.buffer=buffer;}).finally(()=>{this.loading=null;});
  return this.loading;
 }
 update(data,enabled=true){
  this.latest=data;this.enabled=enabled;
  const s=data.state,a=s.mode==="dancing"?s.dance:null;
  if(!a||!enabled){this.stop();this.id=null;return;}
  if(!this.buffer){if(!this.loading&&!this.failed)this.load().then(()=>this.update(this.latest,this.enabled)).catch(error=>{this.failed=true;this.onError(error);});return;}
  const offset=Math.max(0,a.duration-a.remaining);
  if(!s.running){this.stop();this.id=a.id;return;}
  const fresh=this.id!==a.id;
  if(this.gain)this.gain.gain.value=(data.config.musicVolume??.8);
  // State packets fluctuate slightly; do not restart a healthy source on each packet.
  const drift=this.source?Math.abs(this.offset+this.context.currentTime-this.started-offset):0;
  if(!this.source||fresh||drift>1){
   this.stop();this.id=a.id;this.source=this.context.createBufferSource();this.source.buffer=this.buffer;this.source.loop=true;
   this.gain=this.context.createGain();this.gain.gain.value=(data.config.musicVolume??.8);this.source.connect(this.gain);this.gain.connect(this.context.destination);
   const source=this.source;source.onended=()=>{if(this.source===source){source.disconnect();this.source=null;if(this.gain){this.gain.disconnect();this.gain=null;}}};this.offset=offset;this.started=this.context.currentTime;source.start(0,offset%this.buffer.duration);
  }
 }
 stop(){if(this.source){try{this.source.stop();}catch{}this.source.disconnect();this.source=null;}if(this.gain){this.gain.disconnect();this.gain=null;}}
}
