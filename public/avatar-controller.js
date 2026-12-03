import {snackMotion} from './snack-motion.js';
function mappedEmotion(emotion,data,context='replies'){const m=data?.system?.avatarExpressions?.mapping||{},value=m[context]?.[emotion]??m.replies?.[emotion]??emotion;return value==='none'?'neutral':(data?.system?.avatarExpressions?.emotions||[]).includes(value)?value:emotion;}
function merge(base, over) {
  if(!over || typeof over!=='object'||Array.isArray(over))return over===undefined?base:over;
  const out={...base};for(const [key,value] of Object.entries(over))out[key]=base&&typeof base[key]==='object'&&!Array.isArray(base[key])?merge(base[key],value):value;
  return out;
}
export class AvatarController {
  constructor(host) {this.host=host;this.renderer=null;this.currentEmotion='';this.speaking=false;this.level=0;this.lastUpdate=0;this.lastData=null;this.frozenTime=0;this.running=false;this.loopStarted=false;this.loading=false;this.retryTimer=null;this.retryCount=0;this.drawing=false;}
  async load(){
    if(this.loading)return;this.loading=true;
    try{
    const config={pack:'/avatar/packs/whale-maid/rig.json',display:{charHeight:335,anchorX:363,anchorY:752,flip:false,credit:false},motion:{breath:1,sway:.6,talkBounce:.5},mouthGain:1};
    this.renderer=await window.AvatarRenderers.rig(this.host,config,{merge,fetchJson:async(url,options)=>{const response=await fetch(url,options);if(!response.ok)throw new Error('角色素材加载失败 '+response.status);return response.json();}});
    this.renderer.start();this.host.dataset.ready='true';this.retryCount=0;this.currentEmotion='';this.speaking=false;
    const box=document.getElementById('avatar-error');if(box)box.hidden=true;
    if(this.lastData)this.update(this.lastData);
    }finally{this.loading=false;}
    if(this.loopStarted)return;this.loopStarted=true;
    let last=performance.now()/1000;
    let lastDraw=-Infinity;
    const frame=now=>{
      const t=now/1000;const dt=Math.min(t-last,.1);last=t;
      // 暂停时冻结动作；动画仍保持绘制，尺寸变化和 OBS 捕获不会丢失画面。
      if(this.running||this.speaking||this.frozenTime===0)this.frozenTime+=dt;
      // OBS 输出 30fps。舞蹈替代角色时停止隐藏 WebGL 的无效绘制。
      try{if(this.renderer&&this.lastData?.state.mode!=='dancing'&&this.lastData?.state.broadcastMode!=='lounge'&&this.lastData?.config?.sceneTheme!=='program'&&now-lastDraw>=1000/30-.5){const motion=this.applySnackMotion();this.renderer.frame(this.frozenTime,this.level,{currentTime:0,mouthKey:motion?.mouthKey});const pose=this.renderer.getPose();this.host.dataset.frames=String(Number(this.host.dataset.frames||0)+1);this.host.dataset.pose=JSON.stringify(pose);if(this.renderer.frameState)this.host.dataset.face=JSON.stringify(this.renderer.frameState());lastDraw=now;this.host.dataset.renderState='running';const badge=document.getElementById('snack-head-pin');if(badge&&this.lastData?.config?.sceneTheme==='snack'){const a=this.renderer.attachment('head',520,440);badge.style.left=a.x+'px';badge.style.top=a.y+'px';badge.style.transform='translate(-50%,-100%) rotate('+a.angle+'deg)';badge.dataset.headX=a.x.toFixed(2);badge.dataset.headY=a.y.toFixed(2);}}}
      catch(error){this.fail(error);}
      finally{requestAnimationFrame(frame);}
    };requestAnimationFrame(frame);
  }
  update(data){
    this.lastData=data;this.running=data.state.running;if(!this.renderer)return;
    const state=data.state,playing=data.playback;
    const snack=data.config?.sceneTheme==='snack'&&state.broadcastMode!=='lounge';this.renderer.setDisplay?.(snack?{charHeight:520,anchorX:270,anchorY:716}:{charHeight:335,anchorX:363,anchorY:752});
    const heart=Boolean(state.gesture?.type==='heart'&&!['stunned','caught','repairing'].includes(state.mode));
    const sourceEmotion=state.mode==='repairing'?'angry':state.mode==='stunned'?'dizzy':state.mode==='caught'?'surprised':heart?'shy':state.mode==='slacking'?'smug':state.mode==='celebrating'?'excited':(playing.text?playing.emotion:state.emotion)||'neutral';
    let eventType=null;const event=state.lastEvent;if(event&&event.id!==this.lastExpressionEventId){this.lastExpressionEventId=event.id;if(event.type==='gift')eventType=event.gift==='thanks'?'flower':event.gift;else if(['follow','enter','member','superchat'].includes(event.type))eventType=event.type;}if(!eventType&&this.lastExpressionMode!==state.mode){eventType=({slacking:'slack',caught:'caught'})[state.mode]||null;}this.lastExpressionMode=state.mode;if(state.patrolVisit?.id!==this.lastPatrolExpressionId){if(state.patrolVisit)eventType=state.patrolVisit.caught?'caught':'patrol';this.lastPatrolExpressionId=state.patrolVisit?.id;}if(eventType){this.eventEmotion={value:mappedEmotion(eventType,data,'events'),until:performance.now()+4000};}
    const emotion=this.eventEmotion&&performance.now()<this.eventEmotion.until?this.eventEmotion.value:mappedEmotion(sourceEmotion,data,'replies');
    const speaking=Boolean(playing.text)&&state.running;
    if(speaking&&!this.speaking)this.renderer.speechStart(snack?(this.currentEmotion||emotion):emotion);
    else if(!speaking&&this.speaking)this.renderer.speechEnd();
    if(!snack&&emotion!==this.currentEmotion){this.renderer.playEmotion(emotion);this.currentEmotion=emotion;}
    this.speaking=speaking;this.level=speaking?(playing.level||0):0;
    this.host.dataset.emotion=emotion;
    // 工作看左侧显示器；礼物动作时才回头面向观众。
    const working=data.config?.workGameEnabled!==false&&data.config?.sceneTheme!=='snack'&&state.broadcastMode!=='lounge'&&state.mode==='working'&&!heart&&!state.patrolVisit;
    this.renderer.setPose(working?{yaw:-.95,pitch:.18,gazeX:-.95,gazeY:.38,roll:-.08}:{});
    this.host.dataset.facing=working?'monitor':'audience';
    this.host.dataset.yaw=String(this.renderer.getPose().yaw);
    if(snack){const e=state.lastEvent,cue=data.snack?.cue,key=String(e?.id||'')+':'+String(cue?.id||'');if(this.snackEventKey!==undefined&&key!==this.snackEventKey){const changedCue=cue?.id!==this.snackCueId;this.snackReaction={at:this.frozenTime,type:changedCue&&cue?.type==='card'?'card':changedCue&&cue?.type==='persona'?'persona':e?.gift==='heart'?'heart':e?.gift==='beer'?'beer':e?.type||'gift'};}this.snackEventKey=key;this.snackCueId=cue?.id;}else{this.snackEventKey=undefined;this.snackReaction=null;}
  }
  applySnackMotion(){
    const d=this.lastData;if(!d||d.config?.sceneTheme!=='snack'||d.state.broadcastMode==='lounge')return;
    const m=snackMotion(this.frozenTime,{persona:d.snack?.persona,mode:d.state.mode,speaking:this.speaking,level:this.level,reaction:this.snackReaction});
    m.emotion=this.eventEmotion&&performance.now()<this.eventEmotion.until?this.eventEmotion.value:mappedEmotion(this.speaking?(d.playback.emotion||m.emotion):m.emotion,d,'replies');
    this.renderer.setPose(m.pose);if(m.emotion!==this.currentEmotion){this.renderer.playEmotion(m.emotion);this.currentEmotion=m.emotion;}
    this.host.dataset.emotion=m.emotion;this.host.dataset.chewing=String(m.chewing);return m;
  }
  fail(error){
    const box=document.getElementById('avatar-error');if(box){box.hidden=false;box.textContent='角色画面恢复中：'+error.message;}
    this.host.dataset.ready='false';this.host.dataset.renderState='recovering';
    if(this.renderer){this.renderer.dispose?.();this.renderer=null;}
    // 重建丢失的 GPU 资源，保持唯一 RAF；连续失败时退避，避免循环耗尽显存。
    if(this.retryTimer===null){const delay=Math.min(30000,1000*2**Math.min(this.retryCount++,5));this.retryTimer=setTimeout(async()=>{this.retryTimer=null;try{await this.load();}catch(next){this.fail(next);}},delay);}
  }
}
