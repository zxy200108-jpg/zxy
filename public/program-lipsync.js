import {programActive} from './program-policy.js';
export function programSpeechLevel(data,now=Date.now()){
 const p=data?.playback;if(!programActive(data)||!data?.state?.running||data.program?.current||!p?.text||!p.until||p.until<=now)return 0;
 if(p.sampledAt&&now-p.sampledAt>250)return 0;
 return Math.max(0,Math.min(1,Number(p.level)||0));
}
export function programSpeaking(data,now=Date.now()){return Boolean(programActive(data)&&data.state.running&&!data.program?.current&&data.playback?.text&&data.playback.until>now);}

// The reference recording has no editable face rig. Chat uses its front-facing
// still, with a small matched skin patch and audio-driven mouth composite.
export class ProgramLipSync{
 constructor(canvas){this.canvas=canvas;this.ctx=canvas.getContext('2d');this.images={};this.level=0;this.latest=null;this.started=false;this.source=new Image();this.source.onload=()=>this.draw();this.source.src='/media/program/talk-front.jpg';for(const key of ['N','half','A','O']){const image=new Image();image.src='/media/program/mouth-'+key+'.png';image.onload=()=>this.draw();this.images[key]=image;}}
 update(data){this.latest=data;const speaking=programSpeaking(data);this.canvas.hidden=!speaking;if(!speaking){this.level=0;this.canvas.dataset.mouth='N';}if(speaking&&!this.started){this.started=true;let previous=performance.now();const frame=now=>{const dt=Math.min(.1,(now-previous)/1000);previous=now;const active=programSpeaking(this.latest),target=programSpeechLevel(this.latest);this.level=active?this.level+(target-this.level)*(1-Math.exp(-dt/(target>this.level ? .025 : .045))):0;this.canvas.hidden=!active;this.draw();if(active)requestAnimationFrame(frame);else this.started=false;};requestAnimationFrame(frame);}return speaking;}
 draw(){const c=this.ctx;if(!c||!this.source.complete||!this.source.naturalWidth)return;c.clearRect(0,0,540,590);c.drawImage(this.source,0,0,540,590);const key=this.level<.025?'N':this.level<.12?'half':this.level<.42?'O':'A',mouth=this.images[key];this.canvas.dataset.mouth=key;this.canvas.dataset.level=this.level.toFixed(3);if(mouth?.complete&&mouth.naturalWidth)c.drawImage(mouth,235,342,26,19);}
}
