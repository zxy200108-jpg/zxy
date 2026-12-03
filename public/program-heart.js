import {programHeart} from './program-heart-policy.js?v=20261111-programfix1';
let layer,lastId=null;
export function renderProgramHeart(box,data){
 if(!layer){layer=document.createElement('div');layer.id='program-heart-effect';layer.hidden=true;layer.setAttribute('aria-label','爱心礼物比心特效');layer.innerHTML='<div class="program-heart-aura"></div><div class="program-heart-center">♥</div><span class="program-heart-caption">给你比心</span>';for(let i=0;i<9;i++){const heart=document.createElement('i');heart.textContent='♥';heart.style.left=(16+(i*17)%70)+'%';heart.style.top=(48+(i*13)%27)+'%';heart.style.animationDelay=(i*.13)+'s';layer.append(heart);}box.append(layer);const css=document.createElement('link');css.rel='stylesheet';css.href='/program-heart.css?v=20261111-programfix1';document.head.append(css);}
 const effect=programHeart(data),active=Boolean(effect);
 layer.style.animationPlayState=data.state?.running?'running':'paused';
 layer.hidden=!active;if(!active){lastId=null;return;}layer.dataset.running=String(data.state.running);layer.dataset.eventId=String(effect.id);
 if(lastId!==effect.key){lastId=effect.key;for(const animation of layer.getAnimations({subtree:true})){animation.cancel();animation.play();}}
}
