// MechVibes Cherry MX Red / PBT 实录，截取字母键，不再使用噪声合成。
export class KeyboardSound {
  constructor(context) {
    Object.assign(this,{context,active:false,level:.25,duck:false,speed:1,timer:null,keysPlayed:0,buffer:null,segments:[],loading:null});
    this.sources=new Set();
    this.filter=context.createBiquadFilter();this.filter.type='lowpass';this.filter.frequency.value=6500;this.filter.Q.value=.45;
    this.filter.connect(context.destination);
  }
  load(){
    if(this.loading)return this.loading;
    this.loading=Promise.all([fetch('/sounds/red-pbt/sound.ogg'),fetch('/sounds/red-pbt/config.json')]).then(async([audio,config])=>{
      if(!audio.ok||!config.ok)throw new Error('键盘采样加载失败，请刷新后重试');
      const [bytes,pack]=await Promise.all([audio.arrayBuffer(),config.json()]);
      this.buffer=await this.context.decodeAudioData(bytes);
      this.segments=[...Array.from({length:10},(_,i)=>i+16),...Array.from({length:9},(_,i)=>i+30),...Array.from({length:7},(_,i)=>i+44)]
        .map(code=>pack.defines[String(code)]).filter(value=>Array.isArray(value)&&value.length===2).map(([offset,duration])=>[offset/1000,Math.min(duration/1000,.19)])
        .filter(([offset,duration])=>offset>=0&&duration>0&&offset+duration<=this.buffer.duration);
      if(!this.segments.length)throw new Error('键盘采样索引无效');
    }).catch(error=>{this.loading=null;throw error;});
    return this.loading;
  }
  update(data,enabled,speaking=false){
    this.level=data.config.keyboardVolume??.25;this.speed=data.state.speed||1;this.duck=Boolean(speaking);this.speechLevel=data.config.keyboardSpeechLevel??1;
    const active=Boolean(enabled&&data.config.workGameEnabled!==false&&!['snack','program'].includes(data.config.sceneTheme)&&data.state.broadcastMode!=='lounge'&&data.config.keyboardEnabled&&data.state.running&&data.state.mode==='working'&&!data.state.gesture&&this.level>0&&this.buffer);
    if(active===this.active)return;
    this.active=active;if(active)this.schedule();else this.stop();
  }
  key(at=this.context.currentTime){
    if(!this.buffer||!this.segments.length)return;
    if(this.context.state!=='running'&&!(typeof OfflineAudioContext!=='undefined'&&this.context instanceof OfflineAudioContext))return;
    const [offset,duration]=this.segments[Math.floor(Math.random()*this.segments.length)];
    const source=this.context.createBufferSource(),gain=this.context.createGain();
    source.buffer=this.buffer;source.playbackRate.value=.92+Math.random()*.08;
    const volume=this.level*(this.duck?(this.speechLevel??1):1)*(.52+Math.random()*.23);
    gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(volume,at+.002);
    gain.gain.setValueAtTime(volume,at+duration*.7);gain.gain.linearRampToValueAtTime(0,at+duration);
    source.connect(gain);gain.connect(this.filter);this.sources.add(source);
    source.onended=()=>{this.sources.delete(source);source.disconnect();gain.disconnect();};
    source.start(at,offset,duration);this.keysPlayed++;
  }
  schedule(){
    if(!this.active)return;this.key();
    const delay=(Math.random()<.12?340+Math.random()*380:100+Math.random()*95)/this.speed;
    this.timer=setTimeout(()=>this.schedule(),delay);
  }
  stop(){
    this.active=false;clearTimeout(this.timer);this.timer=null;
    for(const source of this.sources){try{source.stop();}catch{}}
    this.sources.clear();
  }
}
