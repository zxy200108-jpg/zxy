// 卡通砸电脑：低频撞击、短金属共振、延迟玻璃碎屑，统一走声音播放页。
export class ImpactSound {
  constructor(context){this.context=context;this.plays=0;}
  play(at=this.context.currentTime,volume=.55){
    const c=this.context,bus=c.createGain();bus.gain.value=volume;bus.connect(c.destination);this.plays++;
    const tone=c.createOscillator(),gain=c.createGain();tone.type='sine';tone.frequency.setValueAtTime(145,at);tone.frequency.exponentialRampToValueAtTime(39,at+.19);
    gain.gain.setValueAtTime(.65,at);gain.gain.exponentialRampToValueAtTime(.001,at+.25);tone.connect(gain);gain.connect(bus);tone.start(at);tone.stop(at+.28);
    for(let i=0;i<10;i++){
      const start=at+(i===0?0:.03+i*.024),duration=i===0?.12:.055+Math.random()*.08;
      const buffer=c.createBuffer(1,Math.ceil(c.sampleRate*duration),c.sampleRate),values=buffer.getChannelData(0);
      for(let j=0;j<values.length;j++)values[j]=(Math.random()*2-1)*Math.exp(-j/values.length*5);
      const source=c.createBufferSource(),filter=c.createBiquadFilter(),part=c.createGain();source.buffer=buffer;
      filter.type=i===0?'lowpass':'bandpass';filter.frequency.value=i===0?650:1700+i*260;filter.Q.value=i===0?.5:2.5;
      part.gain.value=i===0?.6:.11;source.connect(filter);filter.connect(part);part.connect(bus);source.start(start);
      source.onended=()=>{source.disconnect();filter.disconnect();part.disconnect();};
    }
    tone.onended=()=>{tone.disconnect();gain.disconnect();};setTimeout(()=>bus.disconnect(),1500);
  }
}
