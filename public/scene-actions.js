import {smashPose,headPose,SMASH_HIT,HEAD_HIT} from './action-timeline.js';
import {DanceFrames} from './dance-frames.js';
const $=id=>document.getElementById(id);
const ease=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
export class SceneActions{
 constructor(){
  this.latest=null;this.received=0;this.ruleOffset=0;this.lastRule=-1;
  this.host=$('avatar-host');this.monitor=document.querySelector('.monitor');
  this.dance=new DanceFrames($('dance-video'),error=>{$('dance-error').textContent=error.message;$('dance-error').hidden=false;});
  this.footTrack=null;fetch('/media/dance-feet.json').then(r=>{if(!r.ok)throw new Error('舞蹈接地点加载失败');return r.json();}).then(track=>this.footTrack=track).catch(error=>console.error(error));
  this.code=document.querySelector('.code-body');this.numbers=document.querySelector('.line-numbers');
  this.codeHeight=this.code.scrollHeight;this.code.insertAdjacentHTML('beforeend',this.code.innerHTML);this.numbers.insertAdjacentHTML('beforeend','<br>'+this.numbers.innerHTML);
  requestAnimationFrame(now=>this.frame(now));
 }
 update(data){this.latest=data;this.received=performance.now();}
 elapsed(a){return Math.max(0,Math.min(a.duration,a.duration-a.remaining+(this.latest.state.running?(performance.now()-this.received)/1000:0)));}
 nextRule(){this.ruleOffset++;this.lastRule=-1;this.render();}
 frame(now=performance.now()){
  try{if(this.lastFrame===undefined||now-this.lastFrame>=1000/30-.5){this.lastFrame=now;this.render();}}
  catch(error){const box=$('dance-error');if(box){box.textContent='场景正在恢复：'+error.message;box.hidden=false;}}
  finally{requestAnimationFrame(next=>this.frame(next));}
 }
 render(){
  if(!this.latest)return;
  const s=this.latest.state,stage=$('stage'),delta=s.running?Math.min(.4,(performance.now()-this.received)/1000):0;
  const index=(Math.floor((s.elapsed+delta)/4.8)+this.ruleOffset)%5;
  if(index!==this.lastRule){$('ticker-track').style.transition=index===0?'none':'transform .65s cubic-bezier(.2,.7,.2,1)';$('ticker-track').style.transform='translateY('+(-index*58)+'px)';$('rule-number').textContent='0'+(index+1)+' / 05';this.lastRule=index;}
  const offset=-((s.focusSeconds+(s.mode==='working'?delta:0))*8%this.codeHeight);
  this.code.style.transform=this.numbers.style.transform='translateY('+offset+'px)';this.host.style.transform='';
  const heart=s.gesture?.type==='heart'&&!['stunned','caught','repairing','dancing'].includes(s.mode)?s.gesture:null;
  $('heart-gesture').hidden=!heart;stage.dataset.gesture=heart?'heart':'';
  if(heart){const t=this.elapsed(heart),v=ease(t/.6)*ease((heart.duration-t)/.5);$('heart-gesture').style.transform='translateY('+((1-v)*85)+'px) scale('+(.6+.4*v)+')';$('heart-gesture').style.opacity=v;this.host.style.transform='translateY('+(-3*v)+'px) rotate('+(Math.sin(t*2)*1.2)+'deg)';}
  const visit=this.latest.config?.sceneTheme==='snack'&&s.broadcastMode!=='lounge'?null:s.patrolVisit;$('boss-visit').hidden=!visit;stage.dataset.patrol=visit?'true':'false';
  if(visit){const t=this.elapsed(visit),v=ease(t/.8)*ease((visit.duration-t)/.8);$('boss-visit').style.transform='translateX('+(-220*(1-v))+'px)';$('boss-visit').style.opacity=v;$('boss-visit').dataset.result=visit.caught?'caught':'passed';$('boss-line').textContent=visit.caught?'摸鱼被我发现了！':'我来看看，工作怎么样？';}
  const hit=s.mode==='stunned'?s.hammer:null;stage.dataset.headPhase=hit?(this.elapsed(hit)<HEAD_HIT?'swing':'impact'):'';
  $('hammer-action').hidden=true;$('dizzy-orbit').hidden=true;$('hammer-impact').hidden=true;
  if(hit){const t=this.elapsed(hit),p=headPose(t),snack=this.latest.config?.sceneTheme==='snack'&&s.broadcastMode!=='lounge';if(snack){p.x-=93;p.y-=145;}$('hammer-action').hidden=!p.visible;$('hammer-action').style.transform='translate('+(p.x-75)+'px,'+(p.y-47.5)+'px) rotate('+p.angle+'deg)';$('hammer-impact').hidden=!p.impact;$('dizzy-orbit').hidden=t<HEAD_HIT;$('dizzy-orbit').style.transform='rotate('+(t*65)+'deg)';this.host.style.transform=t<HEAD_HIT?'':'translateY('+(5+Math.max(0,1-(t-HEAD_HIT)/.25)*10)+'px) rotate('+(Math.sin(t*5)*3)+'deg)';}
  const smash=s.mode==='repairing'?s.smash:null;stage.dataset.smash=String(Boolean(smash));stage.dataset.broken='false';
  $('smash-rig').setAttribute('hidden','');$('computer-smash').hidden=true;$('smash-impact').hidden=true;$('glass-shards').hidden=true;this.monitor.style.transform='';
  if(smash){
   const t=this.elapsed(smash),p=smashPose(t),g=p.grip;stage.dataset.smashPhase=t<SMASH_HIT?'swing':'impact';$('smash-rig').toggleAttribute('hidden',!p.visible);
   $('held-hammer').setAttribute('transform','translate('+g.x+' '+g.y+') rotate('+p.angle+')');
   $('smash-arm-back').setAttribute('d','M420 690 Q389 724 '+(g.x+8)+' '+(g.y+12));$('smash-arm-front').setAttribute('d','M316 692 Q284 690 '+(g.x-10)+' '+(g.y+3));
   $('support-hand').setAttribute('cx',g.x-8);$('support-hand').setAttribute('cy',g.y+10);
   this.host.style.transform='translateX('+(p.lean*1.8)+'px) rotate('+p.lean+'deg)';stage.dataset.broken=String(p.broken);
   $('smash-impact').hidden=t<SMASH_HIT||t>1.25;$('computer-smash').hidden=t<SMASH_HIT||t>2.4;
   if(p.broken){const shake=Math.max(0,1-(t-SMASH_HIT)/.45)*Math.sin(t*75)*5;this.monitor.style.transform='perspective(700px) rotateY(9deg) rotateZ('+(-15+shake)+'deg) translate(5px,10px)';}
   const d=t-SMASH_HIT;$('glass-shards').hidden=d<0||d>1.1;if(d>=0&&d<1.1)[...$('glass-shards').children].forEach((e,i)=>{e.style.transform='translate('+((i-2.5)*57*d)+'px,'+(-100*d+170*d*d)+'px) rotate('+(i*35+d*240)+'deg)';e.style.opacity=1-d/1.1;});
  }
  const dancing=s.mode==='dancing'&&s.dance;
  const ready=this.dance.render(dancing?this.elapsed(s.dance):0,Boolean(dancing));const poster=$('dance-poster'),visible=Boolean(dancing&&(ready||poster.naturalWidth));stage.dataset.danceReady=String(visible);$('dance-video').hidden=!dancing||!ready;poster.hidden=!dancing||ready;$('dance-feet').hidden=!visible;$('dance-shadow').hidden=!visible;$('dance-label').hidden=!dancing;if(!dancing||ready)$('dance-error').hidden=true;
  if(dancing&&this.footTrack){const track=this.footTrack,frame=Math.min(track.centers.length-1,Math.floor($('dance-video').currentTime*track.fps)),center=123+track.centers[frame]*373.333/480;$('dance-feet').style.left=(center-24)+'px';$('dance-shadow').style.left=(center-65)+'px';}
  if(dancing){stage.dataset.broken='true';this.monitor.style.transform='perspective(700px) rotateY(9deg) rotateZ(-15deg) translate(5px,10px)';$('dance-remaining').textContent=Math.ceil(s.dance.remaining)+'s';}
 }
}
