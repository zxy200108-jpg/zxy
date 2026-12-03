import {HEAD_HIT,SMASH_HIT} from './action-timeline.js';
// Run independently of TTS. Pausing before impact cancels the scheduled cue.
export class ActionEffects{
 constructor({head,smash,setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id),onEffect=()=>{}}){this.head=head;this.smash=smash;this.setTimer=setTimer;this.clearTimer=clearTimer;this.onEffect=onEffect;this.pending=new Map();this.seen=new Set();}
 update(data,enabled){
  const s=data.state,live=enabled&&s.running;
  const cues=[['head',s.mode==='stunned'?s.hammer:null,HEAD_HIT],['smash',s.mode==='repairing'?s.smash:null,SMASH_HIT]];
  const valid=new Set(cues.filter(x=>x[1]).map(([kind,a])=>kind+':'+a.id));
  for(const [key,timer] of this.pending)if(!live||!valid.has(key)){this.clearTimer(timer);this.pending.delete(key);}
  if(!live||s.mode!=='stunned')this.head.stop();
  for(const [kind,action,hit] of cues){
   if(!action)continue;const key=kind+':'+action.id,elapsed=action.duration-action.remaining;
   if(!enabled){this.seen.add(key);continue;}
   if(!live||this.seen.has(key)||this.pending.has(key))continue;
   if(elapsed>hit+.4){this.seen.add(key);continue;}
   const volume=data.config.volume;
   this.pending.set(key,this.setTimer(()=>{this.pending.delete(key);this.seen.add(key);if(volume>0){this[kind].play(undefined,volume*.8);this.onEffect(kind);}},Math.max(0,(hit-elapsed)*1000)));
  }
  if(this.seen.size>200)this.seen=new Set([...this.seen].slice(-100));
 }
 stop(){for(const timer of this.pending.values())this.clearTimer(timer);this.pending.clear();this.head.stop();}
}
