// O(sampleRate * 2.8), generated once per audio context and reused for each gift.
export function headHitSamples(rate=44100){
 const samples=new Float32Array(Math.ceil(rate*2.8));let seed=3719;
 for(let i=0;i<samples.length;i++){
  const t=i/rate;seed=(Math.imul(seed,1664525)+1013904223)|0;
  const noise=seed/2147483648;
  const thud=t<.3?Math.min(1,t/.002)*Math.exp(-t*19)*(.68*Math.sin(2*Math.PI*(148*t-140*t*t))+.16*noise*Math.exp(-t*35)):0;
  const d=t-.16,fade=d>0?Math.min(1,d/.025)*Math.max(0,1-d/2.64)**1.6:0;
  // A springy descending warble follows the soft thud, without a glass sound.
  const dizzy=d>0?.18*fade*Math.sin(2*Math.PI*(690*d-66*d*d)+2.7*Math.sin(2*Math.PI*7*d)):0;
  samples[i]=thud+dizzy;
 }
 return samples;
}
export class HeadHitSound{
 constructor(context){this.context=context;this.plays=0;this.sources=new Set();this.buffer=context.createBuffer(1,Math.ceil(context.sampleRate*2.8),context.sampleRate);this.buffer.copyToChannel(headHitSamples(context.sampleRate),0);}
 play(at=this.context.currentTime,volume=.6){
  const source=this.context.createBufferSource(),gain=this.context.createGain();source.buffer=this.buffer;gain.gain.value=volume;source.connect(gain);gain.connect(this.context.destination);this.sources.add(source);this.plays++;
  source.onended=()=>{this.sources.delete(source);source.disconnect();gain.disconnect();};source.start(at);
 }
 stop(){for(const source of this.sources){try{source.stop();}catch{}}this.sources.clear();}
}
